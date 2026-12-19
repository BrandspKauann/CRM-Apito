import {generateAuthenticationOptions,generateRegistrationOptions,verifyAuthenticationResponse,verifyRegistrationResponse} from '@simplewebauthn/server';
import {accountStore} from './account-store.mjs';
const origin=new URL(process.env.CRM_PASSKEY_ORIGIN||'https://crm-apito.vercel.app');
const rpID=origin.hostname;
async function options(user,credential){
 const options=credential?await generateAuthenticationOptions({rpID,userVerification:'required',allowCredentials:[{id:credential.id}]}):
 await generateRegistrationOptions({rpID,rpName:'Apito de Mestre',userID:Buffer.from(hash(user,'passkey'),'hex'),userName:user,authenticatorSelection:{userVerification:'required'}});
 await query("UPDATE crm_auth.protection SET challenge=$2,deadline=now()+interval '2 min' WHERE username=$1",[user,(credential?'login:':'enroll:')+options.challenge]);
 return options;
}
async function verifyKey(user,response,register){
 return transaction(async db=>{
 const {rows:[p]}=await db.query('SELECT passkey,challenge FROM crm_auth.protection WHERE username=$1 AND deadline>now() FOR UPDATE',[user]);
 if(!p?.challenge?.startsWith(register?'enroll:':'login:'))return false;
 const params={response,expectedOrigin:origin.origin,expectedRPID:rpID,expectedChallenge:p.challenge.split(':')[1],requireUserVerification:true};
 let credential;
 try{
 if(register){
 const result=await verifyRegistrationResponse(params);
 if(!result.verified)return false;
 const {id,publicKey,counter}=result.registrationInfo.credential;
 credential={id,publicKey:Buffer.from(publicKey).toString('base64url'),counter};
 }else{
 if(response.id!==p.passkey.id)return false;
 const result=await verifyAuthenticationResponse({...params,credential:{...p.passkey,publicKey:Buffer.from(p.passkey.publicKey,'base64url')}});
 if(!result.verified)return false;
 credential={...p.passkey,counter:result.authenticationInfo.newCounter};
 }
 }catch{return false}
 await db.query('UPDATE crm_auth.protection SET passkey=$2,challenge=NULL WHERE username=$1',[user,credential]);
 return true;
 });
}
export async function loginFactor(user,body){
 if(body.passkey)return await verifyKey(user,body.passkey,false)?'ok':'bad';
 const result=await factor(user,body.otp);
 if(result==='ask'&&body.supportsKey){
 const {rows:[p]}=await query('SELECT passkey FROM crm_auth.protection WHERE username=$1',[user]);
 if(p?.passkey)return {options:await options(user,p.passkey)};
 }
 return result;
}
import {createHmac,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {query,transaction} from './db.mjs';
import {Secret,TOTP} from 'otpauth';
import QR from 'qrcode';

const key=()=>createHmac('sha256',process.env.CRM_SESSION_SECRET).update('apito/otp/v1').digest();
const hash=(user,code)=>createHmac('sha256',key()).update(JSON.stringify([user,code])).digest('hex');
function seal(user,value){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
 cipher.setAAD(Buffer.from(user));
 return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function otp(user,value){
 const raw=Buffer.from(value,'base64'),dec=createDecipheriv('aes-256-gcm',key(),raw.subarray(0,12));
 dec.setAAD(Buffer.from(user));dec.setAuthTag(raw.subarray(-16));
 return new TOTP({issuer:'Apito de Mestre',label:user,secret:Buffer.concat([dec.update(raw.subarray(12,-16)),dec.final()]).toString()});
}
function step(user,value,code){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return -1;
 const timestamp=Date.now(),delta=otp(user,value).validate({token:code,window:1,timestamp});
 return delta===null?-1:Math.floor(timestamp/30000)+delta;
}
export async function factor(user,code){
 return transaction(async db=>{
 const {rows:[a]}=await db.query('SELECT * FROM crm_auth.protection WHERE username=$1 FOR UPDATE',[user]);
 if(!a?.secret)return 'none';
 if(!code)return 'ask';
 const n=step(user,a.secret,code);
 if(n>Number(a.used_step)){
 await db.query('UPDATE crm_auth.protection SET used_step=$2 WHERE username=$1',[user,n]);
 return 'ok';
 }
 const h=hash(user,code);
 if(typeof code==='string'&&a.recovery.some(x=>timingSafeEqual(Buffer.from(h),Buffer.from(x)))){
 await db.query('UPDATE crm_auth.protection SET recovery=array_remove(recovery,$2) WHERE username=$1',[user,h]);
 return 'ok';
 }
 return 'bad';
 });
}

export async function audit(actor,action,status){
 await query('INSERT INTO crm_auth.security_log(actor,action,status) VALUES($1,$2,$3)',[actor,action.slice(0,150),status]);
}
export async function secureApi(req,res,{user,digest,readJson,json,sameOrigin,checkUser}){
 const path=req.url.split('?')[0],write=req.method!=='GET';
 const fail=(status,error)=>{json(res,status,{error});return true};
 if(!digest)return fail(401,'Entre novamente.');
 if(write&&(!sameOrigin(req)||req.headers['sec-fetch-site']==='cross-site'))return fail(403,'Origem inválida');
 const {rows:[state]}=await query(`SELECT p.secret IS NOT NULL AS active,p.role_name,p.passkey IS NOT NULL AS has_key,
 s.verified_at>now()-interval '10 min' AS recent, s.last_seen<now()-interval '5 min' AS refresh
 FROM crm_auth.sessions s LEFT JOIN crm_auth.protection p ON s.username=p.username
 WHERE s.digest=$1 AND s.username=$2 AND s.expires_at>now()`,[digest,user]);
 if(!state)return fail(401,'Sessão encerrada');
 const admin=user===process.env.CRM_ADMIN_USER||state.role_name==='admin';
 if(state.refresh)await query('UPDATE crm_auth.sessions SET last_seen=now() WHERE digest=$1',[digest]);
 if(write && !await accountStore.allowAttempt('write-user',hash(user,'write'),120,60))return fail(429,'Limite de alterações atingido.');
 if(req.method==='DELETE'&&!await accountStore.allowAttempt('delete-user',hash(user,'deletes'),10,60)){
   await audit(user,'Bloqueio de exclusões em série',429);return fail(429,'Limite de exclusões por minuto atingido.');
 }
 if(!write&&path==='/api/crm'&&!await accountStore.allowAttempt('full-read',hash(user,'bulk-read'),12,60)){
   await audit(user,'Consulta excessiva da base',429);return fail(429,'Muitas leituras da base. Aguarde um minuto.');
 }
 if(write||/export|download/.test(path)){
   const action=req.method+' '+path.replace(/[A-Za-z0-9_-]{28,}/g,'[id]');
   res.once('finish',()=>audit(user,action,res.statusCode).catch(()=>console.error('Falha de auditoria')));
 }
 if(path==='/api/security'){
   const ok=value=>{json(res,200,value);return true};
   if(!write){
    const devices=(await query(`SELECT device_id,agent,last_seen,expires_at,digest=$2 AS current FROM crm_auth.sessions WHERE username=$1 AND expires_at>now() ORDER BY last_seen DESC`,[user,digest])).rows;
    const logs=(await query('SELECT happened_at,actor,action,status FROM crm_auth.security_log WHERE actor=$1 OR $2 ORDER BY happened_at DESC LIMIT 50',[user,admin])).rows;
    const users=admin?(await query(`SELECT u.username,p.role_name FROM
      (SELECT email AS username FROM crm_auth.accounts UNION SELECT username FROM crm_auth.sessions UNION SELECT username FROM crm_auth.protection) u
      LEFT JOIN crm_auth.protection p USING(username) WHERE u.username NOT IN ($1,$2) ORDER BY u.username`,[user,process.env.CRM_ADMIN_USER])).rows:[];
    const trash=admin?(await query('SELECT a.deal_id,d.name,a.archived_at FROM crm.deal_archives a JOIN crm.deals d ON d.id=a.deal_id ORDER BY archived_at DESC LIMIT 50')).rows:[];
    return ok({active:state.active,hasKey:state.has_key,admin,devices,logs,users,trash});
   }
   if(req.method!=='POST')return fail(405,'Método inválido');
   const body=await readJson(req,res,12000);
   if(!body)return true;
   if(body.action==='revoke'){
     if(body.id==='all'&&body.includeCurrent){
       await query('DELETE FROM crm_auth.sessions WHERE username=$1',[user]);return ok({ok:true});
     }
     await query('DELETE FROM crm_auth.sessions WHERE username=$1 AND digest<>$2 AND ($3=\'all\' OR device_id::text=$3)',[user,digest,String(body.id)]);
     return ok({ok:true});
   }
   if(!await accountStore.allowAttempt('security-action',hash(user,'attempts'),10,900))return fail(429,'Aguarde 15 minutos.');
   if(body.action==='restore'){
     if(!admin||!state.recent||!state.active)return fail(403,'Faça login como administrador com o segundo fator.');
     if(!Number.isSafeInteger(body.id))return fail(400,'Número inválido.');
     const result=await transaction(async db=>{
       const restored=await db.query('DELETE FROM crm.deal_archives WHERE deal_id=$1 RETURNING deal_id',[body.id]);
       if(restored.rows.length)await db.query('INSERT INTO crm_auth.security_log(actor,action,status) VALUES($1,$2,200)',[user,'Restauração da oportunidade #'+body.id]);
       return restored.rows.length;
     });
     return result?ok({ok:true}):fail(404,'Registro não encontrado.');
   }
   if(body.action==='export'){
     if(!admin||!state.active||!state.recent)return fail(403,'Exportação restrita a administradores com segundo fator recente.');
     await audit(user,'Exportação · tráfego pago',200);
     return ok({ok:true});
   }
   if(body.action==='role'){
     if(!admin||!state.active||!state.recent)return fail(403,'Confirme seu segundo fator em um novo login.');
     if(typeof body.username!=='string'||[user,process.env.CRM_ADMIN_USER].includes(body.username)||
       !['comercial','producao','financeiro','admin'].includes(body.role))return fail(400,'Perfil inválido.');
     await transaction(async db=>{
       await db.query('INSERT INTO crm_auth.protection(username,role_name) VALUES($1,$2) ON CONFLICT(username) DO UPDATE SET role_name=$2',[body.username,body.role]);
       await db.query('DELETE FROM crm_auth.sessions WHERE username=$1',[body.username]);
       await db.query('INSERT INTO crm_auth.security_log(actor,action,status) VALUES($1,$2,200)',[user,'Perfil de '+body.username+' → '+body.role]);
     });
     return ok({ok:true});
   }
   if(body.action==='recover'&&state.active&&state.recent){
     const codes=Array.from({length:8},()=>randomBytes(8).toString('hex'));
     await query('UPDATE crm_auth.protection SET recovery=$2 WHERE username=$1',[user,codes.map(x=>hash(user,x))]);
     return ok({codes});
   }
   if(['key','recover'].includes(body.action)&&!state.recent)return fail(403,'Faça um novo login com seu segundo fator.');
   if(body.action==='key'&&state.active&&state.recent){
     if(!body.response)return ok(await options(user,null));
     return await verifyKey(user,body.response,true)?ok({ok:true}):fail(400,'Chave não validada.');
   }
   if(body.action==='start'&&!state.active){
     if(!await checkUser(user,body.password))return fail(403,'Confira a senha ou aguarde antes de tentar novamente.');
     const secret=new Secret({size:20}).base32,wrapped=seal(user,secret);
     await query(`INSERT INTO crm_auth.protection(username,pending,pending_session,expires) VALUES($1,$2,$3,now()+interval '10 min')
      ON CONFLICT(username) DO UPDATE SET pending=$2,pending_session=$3,expires=now()+interval '10 min' WHERE crm_auth.protection.secret IS NULL`,[user,wrapped,digest]);
     return ok({qr:await QR.toDataURL(otp(user,wrapped).toString()),secret});
   }
   if(body.action==='activate'&&!state.active){
     const codes=Array.from({length:8},()=>randomBytes(8).toString('hex'));
     const activated=await transaction(async db=>{
       const {rows:[p]}=await db.query('SELECT pending FROM crm_auth.protection WHERE username=$1 AND secret IS NULL AND expires>now() AND pending_session=$2 FOR UPDATE',[user,digest]);
       if(!p?.pending)return false;
       const n=step(user,p.pending,body.code);
       if(n<0)return false;
       await db.query('UPDATE crm_auth.protection SET secret=pending,pending=NULL,used_step=$2,recovery=$3 WHERE username=$1',[user,n,codes.map(x=>hash(user,x))]);
       await db.query('DELETE FROM crm_auth.sessions WHERE username=$1 AND digest<>$2',[user,digest]);
       await db.query('UPDATE crm_auth.sessions SET verified_at=now() WHERE digest=$1',[digest]);
       return true;
     });
     return activated?ok({codes}):fail(400,'Código inválido ou configuração expirada.');
   }
   return fail(400,'Operação inválida');
 }
 if(admin&&!state.active&&process.env.CRM_REQUIRE_ADMIN_MFA==='true')return fail(403,'Ative o autenticador em Segurança.');
 if(!admin&&/^\/api\/(developer|integrations|automations|automation-flows|nfse|finance-dashboard)(\/|$)/.test(path)&&
   !(state.role_name==='financeiro'&&/^\/api\/(finance-dashboard|nfse)(\/|$)/.test(path)))return fail(403,'Acesso restrito ao perfil responsável.');
 if(!admin&&!state.role_name&&process.env.CRM_REQUIRE_ROLES==='true')return fail(403,'Seu perfil precisa ser definido pelo administrador.');
 if(!admin && state.role_name){
   const allowed={comercial:/^\/api\/(crm|commercial|commercial-history|portfolio-history|commercial-workspace|deal-proposals|deals|contacts|companies|whatsapp|tasks|lead-origins|task-reminders)(\/|$)/,
   financeiro:/^\/api\/(finance|finance-dashboard|nfse)(\/|$)/,
   producao:/^\/api\/(operations|staffing|service-orders|event-workflow|event-team|task-reminders)(\/|$)/};
   if(!allowed[state.role_name]?.test(path)&&!(state.role_name==='producao'&&!write&&path==='/api/crm/events'))return fail(403,'Seu perfil não permite esta ação.');
 }
 if(state.active&&!state.recent&&/\/(export|exports|integrations|developer)(\/|$)/.test(path)&&write)return fail(403,'Entre novamente com o autenticador para confirmar esta ação.');
 return false;
}
