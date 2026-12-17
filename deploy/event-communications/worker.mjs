import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import nodemailer from 'nodemailer';
import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {handleJob,eventMessageId,emailReply,validMailbox} from './core.mjs';
import {createClient} from '../evolution-commercial/client.mjs';

if(process.env.EVENT_COMM_ENABLED!=='1'){
 console.log('Comunicações de eventos desativadas.');
 process.exit(0);
}
const secret=name=>readFileSync('/run/secrets/'+name,'utf8').trim();
const optional=name=>{try{return JSON.parse(secret(name));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const db=new Pool({connectionString:secret('database_url'),max:3,connectionTimeoutMillis:8000,statement_timeout:20000});
const config=optional('evolution'), mail=optional('email');
let stopped=false;process.on('SIGTERM',()=>stopped=true);process.on('SIGINT',()=>stopped=true);
function smtp(){
 if(!mail)return null;
 const s=mail.smtp, inbox=mail.imap;
 if(!s||![465,587].includes(s.port)||!s.host||!s.user||!s.password||
   !validMailbox(mail.from)||!validMailbox('event@'+mail.messageIdDomain)||
   !inbox?.host||!inbox.user||!inbox.password||inbox.port!==993)throw Error('Configuração de e-mail inválida');
 return nodemailer.createTransport({
  host:s.host,port:s.port,secure:s.port===465,requireTLS:s.port===587,auth:{user:s.user,pass:s.password},
  disableFileAccess:true,disableUrlAccess:true,tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
  connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000
 });
}
const transport=smtp();
const api=config?createClient({token:config.token,instanceId:config.instanceId,accountId:config.accountId}):null;
const request=(...args)=>api.request(...args);
const group=config?{
 async create(subject,people){if(!(await api.inspect()).ready)throw Error('WhatsApp indisponível');const r=await request('/group/create/{instance}',{subject,participants:people});return r.id||r.groupJid;},
 async link(jid){const r=await request('/group/inviteCode/{instance}?groupJid='+encodeURIComponent(jid));return r.inviteUrl||r.inviteURL||(r.inviteCode?'https://chat.whatsapp.com/'+r.inviteCode:'');}
}:null;
async function claim(groupReady,smtpReady){return (await db.query(`WITH j AS (SELECT id FROM crm.event_comm_jobs WHERE (status='pending' OR (status='link_pending' AND updated_at<now()-interval '1 minute')) AND ((kind='group' AND $1 AND (group_jid IS NOT NULL OR EXISTS(SELECT FROM crm.event_group_participant p WHERE p.job_id=crm.event_comm_jobs.id))) OR (kind='email' AND $2)) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE crm.event_comm_jobs x SET status='processing',updated_at=now() FROM j WHERE x.id=j.id RETURNING x.*`,[groupReady,smtpReady])).rows[0];}
async function setState(id,state,jid){await db.query('UPDATE crm.event_comm_jobs SET status=$2,group_jid=coalesce($3,group_jid),updated_at=now(),sent_at=CASE WHEN $2=\'sent\' THEN now() ELSE sent_at END WHERE id=$1',[id,state,jid||null]);}
async function recordGroup(eventId,url,jobId,jid){const client=await db.connect();try{await client.query('BEGIN');const r=await client.query("UPDATE crm.staffing_events SET group_url=$2 WHERE id=$1 AND (group_url='' OR group_url=$2)",[eventId,url]);if(r.rowCount!==1)throw Error('Local já possui grupo');await client.query("UPDATE crm.event_comm_jobs SET status='sent',group_jid=$2,sent_at=now(),updated_at=now() WHERE id=$1",[jobId,jid]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
async function work(groupReady,smtpReady){
 const job=await claim(groupReady,smtpReady);if(!job)return;
 const {rows:[validation]}=await db.query('SELECT crm.event_comm_validate($1) AS ok',[job.id]);
 if(!validation?.ok){await setState(job.id,'failed');return;}
 if(job.kind==='group' && !job.group_jid){
  const {rows:[event]}=await db.query('SELECT group_url FROM crm.staffing_events WHERE id=$1',[job.payload.staffingEventId]);
  if(event?.group_url){await setState(job.id,'sent');return;}
 }
 const messageId=job.kind==='email'?eventMessageId(job.payload.replyKey,mail?.messageIdDomain):null;
 if(job.kind==='email'&&!messageId){await setState(job.id,'failed');return;}
 const {rows:selection}=job.kind==='group'&&!job.group_jid ? await db.query('SELECT phone FROM crm.event_group_participant WHERE job_id=$1',[job.id]) : {rows:[]};
 if(job.kind==='group'&&!job.group_jid&&selection.length!==1){await setState(job.id,'pending');return;}
 const participants=selection.map(row=>row.phone);
 await handleJob(job,{group,participants,setState,recordGroup,emailSend:transport?async(p)=>{
  const r=await transport.sendMail({from:mail.from,to:p.to,subject:p.subject,text:p.text,messageId});
  return r.accepted?.length===1&&r.accepted[0]?.toLowerCase()===p.to.toLowerCase();
 }:null});
}
const replySql='SELECT crm.event_reply($1,$2,$3,$4,$5,$6::integer) AS result';
async function whatsapp(){
 if(!config?.accountId)return;
 const client=await db.connect();try{
  await client.query('BEGIN');
  const {rows:[cursor]}=await client.query("SELECT value FROM crm.event_comm_cursors WHERE name='whatsapp' FOR UPDATE");
  if(!cursor){await client.query("INSERT INTO crm.event_comm_cursors SELECT 'whatsapp',coalesce(max(id),0)::text FROM crm.whatsapp_messages");await client.query('COMMIT');return;}
  const {rows}=await client.query(`WITH firsts AS (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id,m.id,m.sent_at,w.phone,w.chat_id
    FROM crm.whatsapp_messages m JOIN crm.whatsapp_conversations w ON w.id=m.conversation_id
    JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=w.account_id
    WHERE m.id>$1::bigint AND w.account_id=$2 AND c.state='connected' AND c.updated_at>now()-interval '90 seconds'
      AND m.direction='inbound' AND m.kind='text' AND (w.chat_id=w.phone||'@s.whatsapp.net' OR w.chat_id ~ '^[0-9]+@lid$')
      AND NOT EXISTS(SELECT FROM crm.event_reply_scanned done WHERE done.message_id=m.id)
      AND NOT EXISTS(SELECT FROM crm.whatsapp_messages recent WHERE recent.conversation_id=m.conversation_id
        AND recent.direction='inbound' AND recent.sent_at>now()-interval '45 seconds')
    ORDER BY m.conversation_id,m.id
   ) SELECT f.phone,f.chat_id,grouped.ids,grouped.id,grouped.sent_at,grouped.body
   FROM firsts f CROSS JOIN LATERAL (
    SELECT array_agg(n.id ORDER BY n.id) ids,max(n.id) id,max(n.sent_at) sent_at,
      string_agg(n.text,E'\n' ORDER BY n.id) body
    FROM crm.whatsapp_messages n WHERE n.conversation_id=f.conversation_id AND n.id>=f.id
      AND n.direction='inbound' AND n.kind='text' AND n.sent_at<=f.sent_at+interval '45 seconds'
      AND NOT EXISTS(SELECT FROM crm.event_reply_scanned done WHERE done.message_id=n.id)
   ) grouped ORDER BY f.id LIMIT 100`,[cursor.value,config.accountId]);
  for(const x of rows){
   if(x.chat_id.endsWith('@lid')){
    await client.query("INSERT INTO crm.event_reply_review(message_id,reason) VALUES($1,'unresolved_identity') ON CONFLICT DO NOTHING",[x.id]);
   }else if(x.body&&x.phone){
    const action=await client.query(replySql,['whatsapp',x.phone,x.body,'wa:'+x.id,x.sent_at,null]);
    if(action.rows[0]?.result==='retry')continue;
   }
   await client.query('INSERT INTO crm.event_reply_scanned(message_id) SELECT unnest($1::bigint[]) ON CONFLICT DO NOTHING',[x.ids]);
  }
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
// Check both the sender and a unique random Message-ID in the current invitation thread.
// A reply to an old invitation, a group-link email, or two different assignments is ignored.
const matchInviteSql=`
 SELECT DISTINCT i.assignment_id
 FROM crm.event_invitations i
 JOIN crm.event_comm_jobs original ON original.id=i.mail_invite
 JOIN crm.event_comm_jobs ref ON ref.payload->>'assignmentId'=i.assignment_id::text
 WHERE original.kind='email' AND original.status='sent' AND original.payload->>'kind'='invite'
   AND lower(btrim(original.payload->>'to'))=$1 AND original.sent_at <= $3
   AND ref.kind='email' AND ref.status='sent' AND lower(btrim(ref.payload->>'to'))=$1
   AND ref.payload->>'replyKey'=ANY($2::text[]) AND ref.sent_at <= $3
   AND (ref.id=i.mail_invite OR (ref.payload->>'kind'='notice' AND ref.created_at>=original.sent_at))
 LIMIT 2`;
const maxBytes=1000000;
async function readImapReply(c,id,ref){
 // Avoid downloading attachments and never parse a truncated body as an acceptance.
 const meta=await c.fetchOne(id,{size:true,internalDate:true},{uid:true});
 if(!meta||!Number.isSafeInteger(meta.size)||meta.size<1||meta.size>maxBytes||
    !Number.isFinite(meta.internalDate?.valueOf()))return;
 const msg=await c.fetchOne(id,{source:{start:0,maxLength:maxBytes+1}},{uid:true});
 if(!msg||!Buffer.isBuffer(msg.source)||msg.source.length!==meta.size)return;
 let reply;
 try{
  const parsed=await simpleParser(msg.source,{skipTextToHtml:true,skipImageLinks:true});
  reply=emailReply(parsed,mail);
 }catch{return;} // Malformed MIME must not block the mailbox.
 if(!reply)return;
 const {rows}=await db.query(matchInviteSql,[reply.address,reply.keys,meta.internalDate]);
 if(rows.length===1){
  await db.query(replySql,['email',reply.address,reply.text,ref,meta.internalDate,rows[0].assignment_id]);
 }
}
async function imap(){
 if(!mail?.imap)return false;
 const s=mail.imap;
 const c=new ImapFlow({
  host:s.host,port:993,secure:true,auth:{user:s.user,pass:s.password},logger:false,
  tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000
 });
 c.on('error',()=>{}); // The awaited operation handles network failures, without logging mailbox contents.
 try{
  await c.connect();
  const lock=await c.getMailboxLock('INBOX',{readOnly:true});
  try{
   const validity=String(c.mailbox.uidValidity),key='imap:'+s.user.toLowerCase();
   const account=createHash('sha256').update(s.host+'|'+key).digest('hex').slice(0,24);
   const next=Number(c.mailbox.uidNext);
   if(!Number.isSafeInteger(next)||next<1||!/^\d+$/.test(validity))throw Error('Cursor IMAP indisponível');
   const {rows:[row]}=await db.query('SELECT value FROM crm.event_comm_cursors WHERE name=$1',[key]);
   if(!row){
    await db.query('INSERT INTO crm.event_comm_cursors(name,value) VALUES($1,$2) ON CONFLICT DO NOTHING',[key,validity+':'+(next-1)]);
    return true;
   }
   const [old,uid]=row.value.split(':');
   if(old!==validity||!/^\d+$/.test(uid)||!Number.isSafeInteger(Number(uid)))throw Error('Caixa alterada');
   const low=Number(uid)+1;
   if(low>=next)return true;
   const high=Math.min(next-1,low+1999);
   const ids=await c.search({uid:low+':'+high},{uid:true});
   if(!Array.isArray(ids))throw Error('Não foi possível consultar o IMAP');
   const batch=ids.filter(id=>id>=low&&id<=high).sort((a,b)=>a-b);
   let last=low-1;
   for(const id of batch.slice(0,50)){
    if(stopped)break;
    await readImapReply(c,id,'imap:'+account+':'+validity+':'+id);
    last=id;
    await db.query('UPDATE crm.event_comm_cursors SET value=$2 WHERE name=$1',[key,validity+':'+last]);
   }
   if(!stopped&&batch.length<=50&&last<high)
    await db.query('UPDATE crm.event_comm_cursors SET value=$2 WHERE name=$1',[key,validity+':'+high]);
   return true;
  }finally{lock.release();}
 }finally{await c.logout().catch(()=>{});}
}
async function main(){
 const owner=await db.connect();
 let poll;
 try{
  const {rows:[lock]}=await owner.query("SELECT pg_try_advisory_lock(hashtext('event-communications')) ok");
  if(!lock.ok)throw Error('Serviço já ativo');
  owner.on('error',()=>{stopped=true;process.exitCode=1;});
  await db.query("UPDATE crm.event_comm_jobs SET status=CASE WHEN group_jid IS NULL THEN 'unknown' ELSE 'link_pending' END,updated_at=now() WHERE status='processing'");
  let health=0,scan=0,imapUntil=0,smtpReady=false,groupReady=false;
  await whatsapp();
  while(!stopped){
   const now=Date.now();
   if(mail&&!poll&&now>=scan){
    scan=now+30000;
    poll=imap().then(ready=>{imapUntil=ready?Date.now()+60000:0;})
     .catch(()=>{imapUntil=0;console.error('IMAP indisponível');})
     .finally(()=>{poll=null;});
   }
   if(now>=health){
    health=now+15000;smtpReady=false;groupReady=false;
    await Promise.all([
     transport?.verify().then(ok=>{smtpReady=!!ok;}).catch(()=>{}),
     api?.inspect().then(info=>{groupReady=info.ready;}).catch(()=>{})
    ]);
    if(stopped)break;
    await db.query('SELECT crm.event_comm_tick($1,$2)',[smtpReady&&imapUntil>Date.now(),groupReady]);
   }
   if(!stopped){
    try{await whatsapp();}catch{console.error('Leitura de respostas indisponível');}
    try{await work(groupReady,smtpReady&&imapUntil>Date.now());}catch{console.error('Fila de comunicações indisponível');}
   }
   await delay(2500);
  }
 }finally{
  if(poll)await poll;
  owner.release(true); // Closing the owning connection also releases its advisory lock.
 }
}
db.on('error',()=>{stopped=true;process.exitCode=1;});
main().catch(()=>{console.error('Serviço indisponível');process.exitCode=1;}).finally(()=>db.end());
