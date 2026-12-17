import {AutomationSmtpError,createSmtpTransport,isAutomationEmail,proposalMailColumns,
  readProposalMailbox,sealProposalPassword,proposalPassword} from './automation-smtp.mjs';

const commercial='contato@apitodemestre.com.br';
const conflict='A conta mudou enquanto você configurava. Recarregue antes de tentar novamente.';
function reject(message,status=400){throw new AutomationSmtpError(message,status);}
function allowed(actor) {
  return Boolean(actor && (actor===process.env.CRM_ADMIN_USER || actor.toLowerCase()===commercial));
}

export async function getProposalSettings(query,actor){
  const canConfigure=allowed(actor);
  if(!canConfigure){
    const {rows:[status]}=await query('SELECT EXISTS(SELECT FROM crm.proposal_mail_settings WHERE id=1) AS configured');
    return {configured:!!status?.configured,canConfigure:false};
  }
  const {rows:[row]}=await query('SELECT '+proposalMailColumns+' FROM crm.proposal_mail_settings WHERE id=1');
  const senderLocked=actor!==process.env.CRM_ADMIN_USER;
  if(senderLocked && row && (row.username!==commercial || row.host!=='smtp.gmail.com'))
    return {configured:true,canConfigure:false};
  return {configured:!!row,canConfigure,senderLocked,revision:0,...(senderLocked?{username:commercial}:{}),...row};
}

export async function verifyProposalSettings(query,body,{actor,save=false,createTransport}={}){
  if(!allowed(actor))reject('Esta conta não pode configurar o e-mail da Apito.',403);
  const host=typeof body?.host==='string'?body.host.trim().toLowerCase():'';
  const username=typeof body?.username==='string'?body.username.trim().toLowerCase():'';
  const {port,revision}=body||{};
  let password=body?.password??'';
  if(!['smtp.gmail.com','smtp.hostinger.com'].includes(host))reject('Escolha o Google ou a Hostinger.');
  if(!isAutomationEmail(username)||![465,587].includes(port)||!Number.isSafeInteger(revision)||revision<0)
    reject('Confira o e-mail, o servidor e a porta.');
  if(typeof password!=='string'||password.length>1024||/[\r\n\u0000]/.test(password))reject('Confira a senha da caixa de e-mail.');
  const current=await readProposalMailbox(query);
  if((current?.revision??0)!==revision)reject(conflict,409);
  const senderLocked=actor!==process.env.CRM_ADMIN_USER;
  if(senderLocked && (username!==commercial || host!=='smtp.gmail.com' ||
    (current && (current.username!==username || current.host!==host))))
    reject('Somente o administrador pode trocar o remetente.',403);
  const google=host==='smtp.gmail.com';
  if(google)password=password.replace(/ +/g,'');
  if(!password && current?.username===username && current.host===host)password=proposalPassword(current);
  if(!password)reject('Informe a senha do remetente selecionado.');
  const settings={host,port,username};
  // Preflight da chave antes de abrir qualquer conexão. Nenhuma credencial é enviada ao navegador.
  const encrypted=sealProposalPassword(password,settings);
  const transport=createSmtpTransport({...settings,password},createTransport);
  try{
    if(!await transport.verify())reject('O servidor não confirmou o acesso à conta.',502);
  }catch(error){
    if(error?.code==='EAUTH')reject(google?
      'O Google recusou o acesso. Confira o e-mail e a senha de app desta conta.':
      'A Hostinger recusou o acesso. Confira o endereço e a senha da caixa de e-mail.',422);
    reject('Não foi possível validar a conexão segura com o servidor SMTP. Confira a porta e tente novamente.',502);
  }finally{
    transport.close();
  }
  if(!save)return {verified:true};
  // A condição de revisão cobre inclusive outra gravação durante a validação pela rede.
  const saved=await query(`INSERT INTO crm.proposal_mail_settings
    (id,host,port,username,password_encrypted,updated_by)
    VALUES(1,$1,$2,$3,$4,$5)
    ON CONFLICT(id) DO UPDATE SET host=EXCLUDED.host,port=EXCLUDED.port,username=EXCLUDED.username,
      password_encrypted=EXCLUDED.password_encrypted,
      updated_by=EXCLUDED.updated_by,updated_at=now(),revision=crm.proposal_mail_settings.revision+1
    WHERE crm.proposal_mail_settings.revision=$6
    RETURNING ${proposalMailColumns}`,[host,port,username,encrypted,actor,revision]);
  if(!saved.rows.length)reject(conflict,409);
  return {configured:true,canConfigure:true,verified:true,senderLocked,...saved.rows[0]};
}

export async function handleSmtpIntegration(req,res,deps) {
  const path=req.url.split('?',1)[0];
  const test=path==='/api/integrations/smtp/test';
  if(path!=='/api/integrations/smtp'&&!test)return false;
  const {query,json,sameOrigin,readJson,authenticatedUsername}=deps;
  const actor=authenticatedUsername(req);
  try{
    if(!actor)reject('Entre no CRM para continuar.',401);
    if(!test&&req.method==='GET')json(res,200,await getProposalSettings(query,actor));
    else {
      if(req.method!==(test?'POST':'PUT'))reject('Método inválido.',405);
      if(!allowed(actor)||!sameOrigin(req)||req.headers['content-type']?.split(';')[0].trim()!=='application/json')
        reject('A conta ou a origem da solicitação não está autorizada.',403);
      const body=await readJson(req,res,5000);
      if(body!==undefined)json(res,200,await verifyProposalSettings(query,body,{actor,save:!test}));
    }
  }catch(error){
    if(error instanceof AutomationSmtpError)json(res,error.status,{error:error.message});
    else json(res,503,{error:'Não foi possível acessar a configuração segura do e-mail. Tente novamente.'});
  }
  return true;
}
