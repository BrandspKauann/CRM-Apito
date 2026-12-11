import {parseVoiceTaskIntent} from './voice-task-intent.mjs';
import {resolveTaskAssignee} from './task-reminders.mjs';

const details = `id::text,transcript,reason,requester_name AS "requesterName",sent_at AS "sentAt",
 state,(audio IS NOT NULL) AS "mediaAvailable"`;
const reasons={
  unknown_assignee:'Não encontrei uma conta com esse nome.', ambiguous_assignee:'Mais de uma pessoa corresponde ao nome citado.',
  missing_request:'O áudio não contém o pedido após o nome.', unclear_name_boundary:'O nome do responsável precisa de confirmação.',
  multiple_instructions:'O áudio parece conter mais de uma instrução.', speaker_correction:'O solicitante corrigiu o próprio pedido.',
  unclear_request:'O pedido precisa de esclarecimento.', unclear_deadline:'O prazo precisa de confirmação.',
  explicit_assignment:'Instrução explícita identificada.'
};
class VoiceError extends Error {
 constructor(status,message) { super(message); this.status=status; }
}
function notesFor(description) {
 const text=String(description??'').trim();
 return text.length<=2000 ? text : text.slice(0,1940)+'… (veja a transcrição integral)';
}
function validDate(day) {
 if(day===null || day===undefined || day==='')return null;
 if(typeof day!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(day))throw new VoiceError(400,'Informe um prazo válido.');
 const parsed=new Date(day+'T12:00:00Z');
 if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==day)throw new VoiceError(400,'Informe um prazo válido.');
 return day;
}
async function createTask(query,row,intent,author) {
 const title=String(intent.title??'').trim();
 if(!title || title.length>200) throw new VoiceError(400,'O título deve ter entre 1 e 200 caracteres.');
 const {rows:[task]}=await query(`INSERT INTO crm.commercial_tasks
   (title,kind,responsible,due_on,notes,created_by,assignee_username,requester_name,voice_request_id)
   VALUES($1,'task',$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
  [title,intent.assigneeName.slice(0,140),validDate(intent.dueOn),notesFor(intent.description),
   author,intent.assigneeUsername,row.requesterName,row.id]);
 return task.id;
}

export async function processVoiceRequest(query,{legacyAccounts=[],accountAliases={}}={}) {
 const {rows:[row]}=await query(`SELECT r.id,r.requester_name AS "requesterName",r.transcript,r.sent_at AS "sentAt",
    EXISTS(SELECT FROM crm.support_voice_sources s WHERE s.account_id=r.account_id AND s.group_jid=r.group_jid
       AND s.sender_jid=r.sender_jid AND s.active AND r.sent_at>=s.enabled_from) AS authorized
   FROM crm.support_voice_requests r WHERE r.state='pending' ORDER BY r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1`);
 if(!row)return null;
 let intent={status:'ignore',reason:'Fonte desativada.'};
 if(row.authorized) {
  const {rows}=await query('SELECT email AS username,name FROM crm_auth.accounts ORDER BY email');
  const users=new Map();
  for(const a of [...legacyAccounts,...rows]) {
   if(typeof a.username!=='string'||!a.username.trim())continue;
   const key=a.username.toLowerCase();
   users.set(key,{username:a.username,name:a.name||a.username,aliases:[...(Array.isArray(accountAliases[key])?accountAliases[key]:[]),...(a.aliases??[])]});
  }
  intent=parseVoiceTaskIntent({transcript:row.transcript,accounts:[...users.values()],sentAt:new Date(row.sentAt).toISOString()});
 }
 let state='review',taskId=null;
 if(intent.status==='create') {
  taskId=await createTask(query,row,intent,'Integração WhatsApp');
  state='created';
 } else if(intent.status==='ignore')state='ignored';
 const clearIgnored=state==='ignored' ? ", transcript='', audio=NULL" : '';
 await query(`UPDATE crm.support_voice_requests SET state=$2,reason=$3,processed_at=now()${clearIgnored} WHERE id=$1`,[row.id,state,reasons[intent.reason] ?? (state==='review'?'Confira a transcrição.':'')]);
 return {id:row.id,state,taskId};
}

async function review(query,id,body,user,legacyUsers) {
 const {rows:[row]}=await query(`SELECT ${details} FROM crm.support_voice_requests WHERE id=$1 FOR UPDATE`,[id]);
 if(!row)throw new VoiceError(404,'Áudio não encontrado.');
 if(!['create','dismiss'].includes(body?.action))throw new VoiceError(400,'Escolha uma ação de revisão.');
 if(row.state!=='review'){
  if(row.state==='dismissed'&&body.action==='dismiss')return {state:'dismissed'};
  if(row.state==='created'&&body.action==='create'){
   const task=await query('SELECT id FROM crm.commercial_tasks WHERE voice_request_id=$1',[id]);
   return {state:'created',taskId:task.rows[0]?.id};
  }
  throw new VoiceError(409,'Esta solicitação já foi processada.');
 }
 let taskId=null;
 if(body.action==='create'){
  const account=await resolveTaskAssignee(query,legacyUsers,body.assigneeUsername);
  if(!account)throw new VoiceError(400,'Selecione uma conta cadastrada como responsável.');
  taskId=await createTask(query,row,{title:body.title,description:row.transcript,assigneeUsername:account.username,
   assigneeName:account.name,dueOn:body.dueOn},user);
 }
 const state=taskId?'created':'dismissed';
 await query(`UPDATE crm.support_voice_requests SET state=$2,reviewed_by=$3,processed_at=now(),
   transcript=CASE WHEN $2='dismissed' THEN '' ELSE transcript END,
   audio=CASE WHEN $2='dismissed' THEN NULL ELSE audio END WHERE id=$1`,[id,state,user]);
 return {state,taskId};
}
async function audio(req,res,query,id) {
 const {rows:[meta]}=await query("SELECT octet_length(audio) AS size,mime FROM crm.support_voice_requests WHERE id=$1 AND state IN ('review','created') AND audio IS NOT NULL",[id]);
 if(!meta)throw new VoiceError(404,'Áudio não disponível.');
 const range=req.headers.range;
 let start=0,end=meta.size-1;
 if(range){
  const match=/^bytes=(\d*)-(\d*)$/.exec(range);
  if(!match||(!match[1]&&!match[2])){res.writeHead(416,{'Content-Range':'bytes */'+meta.size}).end();return;}
  if(match[1]){start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),end);}
  else start=Math.max(0,meta.size-Number(match[2]));
  if(!Number.isSafeInteger(start)||start>end||start<0){res.writeHead(416,{'Content-Range':'bytes */'+meta.size}).end();return;}
 }
 // Respostas parciais mantêm a reprodução de gravações grandes dentro dos limites da função HTTP.
 end=Math.min(end,start+1024*1024-1);
 const partial=!!range||end<meta.size-1;
 const result=await query('SELECT substring(audio FROM $2::integer FOR $3::integer) AS part FROM crm.support_voice_requests WHERE id=$1 AND audio IS NOT NULL',[id,start+1,end-start+1]);
 if(!result.rows[0]?.part)throw new VoiceError(404,'Áudio não disponível.');
 const headers={'Content-Type':meta.mime,'Accept-Ranges':'bytes','Content-Length':end-start+1,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
 if(partial)headers['Content-Range']='bytes '+start+'-'+end+'/'+meta.size;
 res.writeHead(partial?206:200,headers).end(Buffer.from(result.rows[0].part));
}
export async function handleVoiceTasks(req,res,{query,transaction,json,sameOrigin,readJson,username,legacyUsers=[]}) {
 const url=new URL(req.url,'https://crm.local');
 const route=/^\/api\/voice-tasks\/(review|[1-9]\d{0,15})(?:\/(audio|review))?$/.exec(url.pathname);
 if(!route)return false;
 const send=(status,data)=>{json(res,status,data);return true;};
 const user=username(req);
 if(!user)return send(401,{error:'Entre no CRM para acessar esta solicitação.'});
 const [,id,op]=route;
 try {
  if(id==='review'&&!op&&req.method==='GET'){
   const before=url.searchParams.get('before');
   if(before&&!/^[1-9]\d{0,15}$/.test(before))throw new VoiceError(400,'Página inválida.');
   const {rows}=await query(`SELECT ${details} FROM crm.support_voice_requests WHERE state='review' AND ($1::bigint IS NULL OR id<$1) ORDER BY id DESC LIMIT 51`,[before||null]);
   return send(200,{items:rows.slice(0,50),next:rows.length>50?rows[49].id:null});
  }
  if(id!=='review'&&req.method==='GET'&&!op){
   const result=await query(`SELECT ${details} FROM crm.support_voice_requests WHERE id=$1 AND state IN ('review','created')`,[id]);
   return result.rowCount||result.rows.length?send(200,result.rows[0]):send(404,{error:'Solicitação não encontrada.'});
  }
  if(id!=='review'&&req.method==='GET'&&op==='audio'){await audio(req,res,query,id);return true;}
  if(id!=='review'&&req.method==='POST'&&op==='review'){
   if(!sameOrigin(req)||!req.headers['content-type']?.startsWith('application/json'))return send(403,{error:'Origem ou formato inválido.'});
   const body=await readJson(req,res);
   if(body===undefined)return true;
   return send(200,await transaction(c=>review(c.query.bind(c),id,body,user,legacyUsers)));
  }
  return send(405,{error:'Método não permitido.'});
 } catch(error){if(error instanceof VoiceError)return send(error.status,{error:error.message});throw error;}
}
