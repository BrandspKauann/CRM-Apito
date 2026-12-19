import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {TOTP} from 'otpauth';

test('Controle de acesso, autenticador e recuperação em PostgreSQL isolado',{skip:!process.env.CRM_TEST_PGLITE_MODULE},async t=>{
 const {PGlite}=await import(pathToFileURL(process.env.CRM_TEST_PGLITE_MODULE));
 const db=await PGlite.create();
 t.after(()=>db.close());
 for(const name of ['019_crm_accounts','069_security']){
  await db.exec(await readFile(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
 }
 globalThis.testSecurityDb=db;
 const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==='./db.mjs')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(`
   const db=globalThis.testSecurityDb;
   export const transaction=fn=>db.transaction(fn);
   export async function query(...args){const result=await db.query(...args);result.rowCount=result.rows.length;return result;}`)};
  return next(specifier,context);
 }});
 t.after(()=>{hook.deregister();delete globalThis.testSecurityDb});
 process.env.CRM_SESSION_SECRET=randomBytes(32).toString('hex');
 process.env.CRM_ADMIN_USER='admin';
 const {secureApi,factor}=await import('../security.mjs');
 await db.exec("CREATE SCHEMA crm; CREATE TABLE crm.deals(id int,name text);CREATE TABLE crm.deal_archives(deal_id int,archived_at timestamptz);INSERT INTO crm.deals VALUES(1,'Teste');INSERT INTO crm.deal_archives VALUES(1,now());");
 const digest='a'.repeat(64);
 await db.query("INSERT INTO crm_auth.sessions(digest,username,expires_at) VALUES($1,'admin',now()+interval '1 day'),($2,'admin',now()+interval '1 day')",[digest,'b'.repeat(64)]);
 const api=async(body,url='/api/security')=>{
  let value;
  await secureApi({url,method:body?'POST':'GET',headers:{}},{once(){}},{user:'admin',digest,
  readJson:async()=>body,json:(_,status,result)=>{value={status,...result}},sameOrigin:()=>true,checkUser:async()=>true});
  return value;
 };
 assert.equal((await api()).devices.length,2);
 const config=await api({action:'start',password:'synthetic'});
 assert.match(config.qr,/^data:image/);
 const code=new TOTP({secret:config.secret}).generate();
 const {codes}=await api({action:'activate',code});
 assert.equal(codes.length,8);
 assert.equal((await api()).devices.length,1);
 assert.equal((await api({action:'restore',id:1})).status,200);
 assert.equal((await api()).trash.length,0);
 assert.equal(await factor('admin',code),'bad');
 assert.equal(await factor('admin',codes[0]),'ok');
 assert.equal(await factor('admin',codes[0]),'bad');
 assert.equal(await factor('admin','invalid'),'bad');
 assert.equal(await factor('admin'),'ask');
 assert.equal((await api({action:'key'})).rp.id,'crm-apito.vercel.app');
 assert.equal((await api({action:'role',username:'representante',role:'comercial'})).status,200);
 assert.equal((await api({action:'role',username:'admin',role:'producao'})).status,400);
});
