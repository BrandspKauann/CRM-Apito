import {randomBytes,createHash} from 'node:crypto';
import {eventReadSql} from './operations.mjs';
import {proposalPdf,money,formatDay} from './event-proposal-pdf.mjs';
import {openProposalSmtp} from './automation-smtp.mjs';
import {openWhatsAppConversation,queueWhatsAppText,WhatsAppOutboxError} from './whatsapp-outbox.mjs';

const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const tokenDigest=s=>createHash('sha256').update(s).digest('hex');
const todaySql="(now() AT TIME ZONE 'America/Sao_Paulo')::date";
const decisions=new Map([['approved','Aprovada'],['changes','Ajustes solicitados'],['declined','Recusada']]);
const limits={scope:3200,conditions:1500,message:2000};
const publicBase='https://crm-apito.vercel.app/api/public/event-proposals/';
function problem(status,message){throw Object.assign(new Error(message),{status,expected:true});}
function shortText(body,key){
  if(body[key]!=null && typeof body[key]!=='string')problem(400,'Texto inválido.');
  const value=(body[key]??'').trim();
  if(value.length>limits[key]||value.includes('\0'))problem(400,'Texto muito longo ou inválido.');
  return value;
}
function requestKey(value){if(!uuid.test(String(value)))problem(400,'Identificação da ação inválida.');return value;}
const listSql=`SELECT p.id,p.version,p.code,p.valid_until::text AS valid_until,p.created_at,p.created_by,
 p.snapshot->>'client' AS client,p.snapshot->>'total' AS total,p.contact_id,p.decision,p.decided_at,p.decided_by,
 p.valid_until<${todaySql} AS expired,c.email,c.phone,
 coalesce((SELECT jsonb_agg(jsonb_build_object('channel',d.channel,'destination',d.destination,
    'status',coalesce(w.status,CASE WHEN d.status='processing' AND d.created_at<now()-interval '5 minutes' THEN 'unknown' ELSE d.status END),'detail',d.detail,'created_at',d.created_at) ORDER BY d.created_at DESC)
    FROM crm.event_proposal_deliveries d LEFT JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id
    WHERE d.proposal_id=p.id),'[]'::jsonb) AS deliveries
 FROM crm.event_proposals p JOIN brain.contacts c ON c.id=p.contact_id WHERE p.event_id=$1 ORDER BY p.version DESC`;
async function generate(transaction,eventId,body,actor){
  const followUpDays=body.followUpDays??2;
  if(!Number.isInteger(followUpDays)||followUpDays<1||followUpDays>30)problem(400,'Escolha de 1 a 30 dias para o retorno.');
  const key=requestKey(body.requestId),scope=shortText(body,'scope'),conditions=shortText(body,'conditions');
  if(!scope)problem(400,'Descreva os serviços oferecidos ao cliente.');
  if(!Number.isSafeInteger(body.contactId)||body.contactId<1)problem(400,'Selecione o contato que receberá a proposta.');
  if(!/^\d{4}-\d\d-\d\d$/.test(body.validUntil??'')||Number.isNaN(Date.parse(body.validUntil+'T00:00Z'))||
    new Date(body.validUntil+'T00:00Z').toISOString().slice(0,10)!==body.validUntil)problem(400,'Informe uma data de validade válida.');
  return transaction(async client=>{
    const q=client.query.bind(client);
    const {rows:[lock]}=await q('SELECT status FROM crm.operation_events WHERE id=$1 FOR UPDATE',[eventId]);
    if(!lock)problem(404,'Evento não encontrado.');
    const {rows:[prior]}=await q('SELECT id,event_id FROM crm.event_proposals WHERE request_id=$1',[key]);
    if(prior){if(String(prior.event_id)!==String(eventId))problem(409,'Identificação já utilizada.');return {id:prior.id};}
    if(!['draft','quoted'].includes(lock.status))problem(409,'Só é possível gerar uma proposta durante o orçamento.');
    const {rows:[date]}=await q('SELECT $1::date >= '+todaySql+' AS ok',[body.validUntil]);
    if(!date.ok)problem(400,'A validade precisa ser hoje ou uma data futura.');
    const {rows:[event]}=await q('SELECT * FROM ('+eventReadSql+') priced WHERE id=$1',[eventId]);
    const {rows:[contact]}=await q('SELECT c.name,co.name AS company FROM brain.contacts c LEFT JOIN brain.companies co ON co.id=c.company WHERE c.id=$1',[body.contactId]);
    if(!contact)problem(404,'Contato não encontrado.');
    if(Number(event.effective_price)<=0)problem(400,'Defina um preço de venda maior que zero na precificação.');
    const {rows:[last]}=await q('SELECT version,decision FROM crm.event_proposals WHERE event_id=$1 ORDER BY version DESC LIMIT 1',[eventId]);
    if(last?.decision==='approved')problem(409,'Este evento já tem uma proposta aprovada.');
    const version=(last?.version??0)+1;
    const snapshot={code:'AP-'+String(eventId).padStart(5,'0')+'-V'+version,title:event.name,client:contact.name,
      company:contact.company||'',total:String(event.effective_price),scope,conditions,venue:event.venue_name||'',
      date:event.starts_at?new Date(event.starts_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'long',timeStyle:'short'}):'',
      validUntil:body.validUntil,commercialTracking:body.commercialTracking!==false,followUpDays};
    const token=randomBytes(32).toString('hex'),doc=await proposalPdf(snapshot,publicBase+token);
    const {rows:[saved]}=await q('INSERT INTO crm.event_proposals(event_id,version,code,request_id,contact_id,valid_until,snapshot,document,token_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [eventId,version,snapshot.code,key,body.contactId,body.validUntil,snapshot,doc,tokenDigest(token),actor]);
    return saved;
  });
}
async function currentProposal(q,eventId,id){
  const {rows:[lock]}=await q('SELECT id,status FROM crm.operation_events WHERE id=$1 FOR UPDATE',[eventId]);
  if(!lock)problem(404,'Evento não encontrado.');
  const {rows:[proposal]}=await q('SELECT p.*,p.valid_until<'+todaySql+' AS expired,c.phone,c.email FROM crm.event_proposals p JOIN brain.contacts c ON c.id=p.contact_id WHERE p.event_id=$1 ORDER BY p.version DESC LIMIT 1',[eventId]);
  if(!proposal || String(proposal.id)!==String(id))problem(409,'Uma versão mais recente está disponível.');
  if(proposal.decision)problem(409,'Esta proposta já recebeu uma resposta.');
  if(proposal.expired)problem(410,'Esta proposta venceu.');
  if(!['draft','quoted'].includes(lock.status))problem(409,'O orçamento deste evento já foi encerrado.');
  return proposal;
}
async function decide(transaction,eventId,id,decision,actor){
  if(!decisions.has(decision))problem(400,'Selecione uma resposta.');
  return transaction(async client=>{
    const q=client.query.bind(client);
    await currentProposal(q,eventId,id);
    await q('UPDATE crm.event_proposals SET decision=$2,decided_by=$3,decided_at=now() WHERE id=$1',[id,decision,actor]);
    return {decision};
  });
}
async function send(transaction,query,eventId,id,body,actor){
  const key=requestKey(body.requestId),channel=body.channel,message=shortText(body,'message');
  if(!['email','whatsapp'].includes(channel))problem(400,'Selecione um canal de envio.');
  const prepared=await transaction(async client=>{
    const q=client.query.bind(client);
    const p=await currentProposal(q,eventId,id);
    const recipientId=body.contactId??p.contact_id;
    if(!Number.isInteger(recipientId)||recipientId<1)problem(400,'Selecione o destinatário.');
    const {rows:[recipient]}=await q('SELECT email,phone FROM brain.contacts WHERE id=$1',[recipientId]);
    if(!recipient)problem(404,'Destinatário indisponível.');
    const destination=String((channel==='email'?recipient.email:recipient.phone)??'').trim();
    if(channel==='email'&&!/^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(destination))problem(400,'O contato precisa de um e-mail válido.');
    if(channel==='whatsapp'&&(!/^[+\d(). -]+$/.test(destination)||destination.replace(/\D/g,'').length<10))problem(400,'Confira o telefone do contato com DDD.');
    const {rows:[newDelivery]}=await q("INSERT INTO crm.event_proposal_deliveries(request_id,proposal_id,channel,destination,author,status) VALUES($1,$2,$3,$4,$5,'processing') ON CONFLICT(request_id) DO NOTHING RETURNING request_id",[key,id,channel,destination,actor]);
    if(!newDelivery){
      const {rows:[previous]}=await q('SELECT status FROM crm.event_proposal_deliveries WHERE request_id=$1 AND proposal_id=$2 AND channel=$3 AND author=$4',[key,id,channel,actor]);
      if(!previous)problem(409,'Esta ação já foi usada em outro envio.');
      return {previous:previous.status};
    }
    const text=message||'Olá! Segue a proposta comercial da Apito de Mestre.';
    const attachment={name:p.code+'.pdf',mimeType:'application/pdf',data:p.document.toString('base64')};
    if(channel==='whatsapp'){
      const nested=fn=>fn(client);
      let phone=destination.replace(/\D/g,'');
      if(!destination.startsWith('+')&&[10,11].includes(phone.length))phone='55'+phone;
      await q('SAVEPOINT queue_document');
      try{
        const thread=await openWhatsAppConversation(nested,{phone});
        const queued=await queueWhatsAppText(nested,thread.id,{text,requestId:key,author:actor,attachment});
        await q("UPDATE crm.event_proposal_deliveries SET status='queued',outbox_id=$2 WHERE request_id=$1",[key,queued.id]);
        return {previous:'queued'};
      }catch(error){
        if(!(error instanceof WhatsAppOutboxError || error instanceof RangeError))throw error;
        await q('ROLLBACK TO SAVEPOINT queue_document');
        await q("UPDATE crm.event_proposal_deliveries SET status='failed',detail=$2 WHERE request_id=$1",[key,error.message]);
        return {previous:'failed',detail:error.message};
      }
    }
    return {destination,code:p.code,pdf:p.document,text};
  });
  if(prepared.previous)return {status:prepared.previous,detail:prepared.detail};
  let sender,started=false,status='failed',detail='';
  try{
    sender=await openProposalSmtp(query);
    if(!sender)problem(503,'Configure o SMTP empresarial nas integrações.');
    started=true;
    const sent=await sender.transport.sendMail({from:sender.username,to:prepared.destination,subject:'Proposta comercial '+prepared.code+' | Apito de Mestre',text:prepared.text,attachments:[{filename:prepared.code+'.pdf',content:prepared.pdf,contentType:'application/pdf'}]});
    status=sent.accepted?.length?'sent':'failed';detail=status==='failed'?'O destinatário foi recusado.':'';
  }catch(e){
    status=started&&!e.responseCode?'unknown':'failed';
    detail=e.expected?e.message:status==='unknown'?'O servidor não confirmou a entrega. Confira os enviados antes de reenviar.':'O SMTP não aceitou o envio. Confira as integrações e o destinatário.';
  }finally{sender?.transport.close();}
  await query('UPDATE crm.event_proposal_deliveries SET status=$2,detail=$3 WHERE request_id=$1',[key,status,detail]);
  return {status,detail};
}

export async function handleEventProposals(req,res,{query,transaction,authenticatedUsername,readJson,json,sameOrigin}){
  const url=new URL(req.url,'https://crm.invalid');
  const match=/^\/api\/event-proposals\/([1-9]\d{0,8})(?:\/(contacts|channels|[1-9]\d{0,9})(?:\/(pdf|send|decision))?)?$/.exec(url.pathname);
  if(!match)return false;
  const [,eventId,id,action]=match;
  try{
    if(req.method==='GET'&&id==='channels'){
      const {rows:[state]}=await query("SELECT (EXISTS(SELECT 1 FROM crm.proposal_mail_settings WHERE id=1) OR EXISTS(SELECT 1 FROM crm.automation_smtp_settings WHERE id=1)) AS email, EXISTS(SELECT 1 FROM crm.whatsapp_connection WHERE id=1 AND state='connected' AND connected_account_id IS NOT NULL AND updated_at>=now()-interval '90 seconds') AS whatsapp");
      json(res,200,state);
    }else if(req.method==='GET'&&id==='contacts'){
      const term=(url.searchParams.get('q')||'').trim().slice(0,100);
      const cid=url.searchParams.get('id');
      const {rows}=await query("SELECT id,name,email,phone FROM brain.contacts WHERE merged_into IS NULL AND (id=$1 OR ($2<>'' AND position(lower($2) in lower(name))>0)) ORDER BY lower(name),id LIMIT 25",[/^[1-9]\d{0,8}$/.test(cid??'')?Number(cid):null,term]);
      json(res,200,rows);
    }else if(req.method==='GET'&&!id){
      json(res,200,(await query(listSql,[eventId])).rows);
    }else if(req.method==='GET'&&action==='pdf'){
      const {rows:[file]}=await query('SELECT document,code FROM crm.event_proposals WHERE event_id=$1 AND id=$2',[eventId,id]);
      if(!file)problem(404,'Proposta não encontrada.');
      res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+file.code+'.pdf"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).end(file.document);
    }else if(req.method==='POST'&&(!id||['decision','send'].includes(action))){
      if(!sameOrigin(req)||!req.headers['content-type']?.startsWith('application/json'))problem(403,'Origem inválida.');
      const body=await readJson(req,res);
      if(!body){if(!res.writableEnded)problem(400,'Dados inválidos.');return true;}
      const actor=authenticatedUsername(req);
      if(!actor)problem(401,'Entre novamente.');
      if(!id)json(res,201,await generate(transaction,eventId,body,actor));
      else if(action==='send')json(res,200,await send(transaction,query,eventId,id,body,actor));
      else json(res,200,await decide(transaction,eventId,id,body.decision,actor));
    }else problem(405,'Método não permitido.');
  }catch(err){
    const safe=err.expected||err.name==='WhatsAppOutboxError'||(Number.isInteger(err.status)&&err.status>=400&&err.status<=499);
    json(res,safe?err.status:500,{error:safe?err.message:'Não foi possível concluir a operação da proposta.'});
  }
  return true;
}

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function publicPage(res,status,title,content){
  const css='*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;color:#261c20;background:#f7f4f3;margin:0;padding:5vh 18px}main{max-width:620px;margin:auto;background:white;padding:clamp(22px,5vw,54px);border-radius:20px;border-top:5px solid #852342;box-shadow:0 8px 30px #32152312}small{color:#7a354c;font-weight:650}h1{font-size:clamp(25px,5vw,36px);line-height:1.15}section{white-space:pre-wrap}button{background:white;border:1px solid #dbc9cf;color:#6d1232;padding:12px 16px;border-radius:9px;font-weight:650;margin:5px 4px 0 0;cursor:pointer}button:first-child{background:#811c40;color:white}';
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"})
    .end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proposta | Apito de Mestre</title><style>'+css+'</style><main><small>APITO DE MESTRE</small><h1>'+esc(title)+'</h1>'+content+'</main></html>');
}
export async function handlePublicEventProposal(req,res,{query,transaction,sameOrigin}){
  const path=req.url.split('?')[0];
  if(!path.startsWith('/api/public/event-proposals/'))return false;
  try{
    const token=path.split('/').at(-1);
    if(!/^\/api\/public\/event-proposals\/[a-f0-9]{64}$/.test(path))problem(404,'Proposta não encontrada.');
    if(!['GET','POST'].includes(req.method))problem(405,'Método não permitido.');
    const {rows:[p]}=await query('SELECT p.id,p.event_id,p.snapshot,p.decision,p.valid_until<'+todaySql+' AS expired,EXISTS(SELECT 1 FROM crm.event_proposals n WHERE n.event_id=p.event_id AND n.version>p.version) AS replaced FROM crm.event_proposals p WHERE token_hash=$1',[tokenDigest(token)]);
    if(!p)problem(404,'Proposta não encontrada.');
    if(p.replaced||p.expired)problem(410,p.replaced?'Esta versão foi substituída.':'A validade desta proposta terminou.');
    if(req.method==='POST'){
      if(!sameOrigin(req)||!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))problem(403,'Origem inválida.');
      let input='';for await(const chunk of req){input+=chunk;if(input.length>128)problem(413,'Dados inválidos.');}
      const decision=new URLSearchParams(input).get('decision');
      await decide(transaction,p.event_id,p.id,decision,'Link do cliente');
      publicPage(res,200,'Resposta registrada','<p>'+esc(decisions.get(decision))+'. A equipe da Apito já pode consultar sua resposta.</p>');
    }else{
      const d=p.snapshot;
      const actions=p.decision?'<p>Resposta registrada: '+esc(decisions.get(p.decision))+'</p>':
        '<form method="post"><button name="decision" value="approved">Aprovar proposta</button><button name="decision" value="changes">Solicitar ajustes</button><button name="decision" value="declined">Recusar</button></form>';
      publicPage(res,200,d.title,'<p>'+esc(d.code)+' · '+esc(d.client)+'</p><section>'+esc(d.scope)+'</section><h2>'+esc(money(d.total))+'</h2><section>'+esc(d.conditions)+'</section><p>Válida até '+esc(formatDay(d.validUntil))+'</p>'+actions);
    }
  }catch(err){publicPage(res,err.expected?err.status:500,err.expected?err.message:'Ocorreu um erro ao consultar a proposta.','');}
  return true;
}
