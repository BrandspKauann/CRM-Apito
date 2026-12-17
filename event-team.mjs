import {findConnectedWhatsAppAccount} from './whatsapp-outbox.mjs';

const money=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const id=v=>Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
const fold=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const roleKey=v=>fold(v).replace(/\b(ritmistas?|percussionistas?|batuqueiros?)\b/g,'percussao')
 .replace(/\b(cavaquinho|cavaquinista)\b/g,'cavaco').replace(/\b(violonista)\b/g,'violao')
 .replace(/\b(cantor|cantora|interprete)\b/g,'voz').replace(/\b(baixista|contrabaixo)\b/g,'baixo')
 .replace(/\bauxiliar\b/g,'aux').replace(/\bfotografo\b/g,'foto')
 .replace(/\bsaxofonista\b/g,'saxofone').replace(/\btrompetista\b/g,'trompete')
 .replace(/\bdancarinos\b/g,'dancarino').replace(/^bateria$/,'baterista')
 .replace(/\b(passistas|motoristas|produtores|facilitadores)\b/g,x=>x==='produtores'?'produtor':x.slice(0,-1))
 .replace(/\b(feminina|mulher)\b/g,'feminino').replace(/\b(masculina|homem)\b/g,'masculino');
const alternatives={
 'musico cavaco violao':['cavaco','violao'],'foto video':['foto','video'],
 'foto social media':['foto','social media'],'foto social':['foto','social media'],
 'roadie staff':['roadie','staff'],'produtor coordenador':['produtor','coordenador'],
 'passista destaques':['passista'],'instrutores passista coreografia':['passista'],
 'instrutores percussao':['percussao'],'surdo tanta':['surdo','tantan'],
 'metais trio':['saxofone','trompete','trombone'],
 'ms e pb':['mestre sala','porta bandeira'],'instrutores ms e pb':['mestre sala','porta bandeira'],
 'casal de mestre sala e porta bandeira':['mestre sala','porta bandeira'],
 'tecnico de som e luz':['tecnico de som','tecnico de luz']
};
export function roleMatch(role,required){
 const a=roleKey(role),b=roleKey(required);
 if(!a||!b)return false;
 if(Object.hasOwn(alternatives,b))return alternatives[b].some(option=>roleMatch(role,option));
 if(a.startsWith('aux ')&&!b.startsWith('aux '))return false;
 if(a.includes('passista')&&b.includes('passista')&&
  ((a.includes('masculino')&&b.includes('feminino'))||(a.includes('feminino')&&b.includes('masculino'))))return false;
 const tokens=new Set(a.split(' '));
 return b.split(' ').filter(x=>!['de','do','da','e','em','para'].includes(x)).every(x=>tokens.has(x));
}
class TeamError extends Error { constructor(status,message){super(message);this.status=status;} }
const reject=(message,status=400)=>{throw new TeamError(status,message);};

export async function eventTeam(query,eid){
 const {rows:[event]}=await query(`SELECT e.id,e.name,e.status,e.starts_at AS "startsAt",e.ends_at AS "endsAt",
  coalesce(nullif(concat_ws(' · ',v.name,nullif(v.address,''),nullif(v.city,''),nullif(v.state,'')),''),nullif(s.location,''),p.snapshot->>'venue','') AS location,
  e.staffing_event_id AS sid, s.group_url, g.status AS group_state,
  st.ready_at>now()-interval '90 seconds' AND st.email AS mail,
  st.ready_at>now()-interval '90 seconds' AND st.evolution AND NOT EXISTS(
   SELECT FROM pg_trigger WHERE tgrelid='crm.whatsapp_outbox'::regclass
    AND tgname IN ('hold_commercial_enqueue','hold_commercial_dispatch') AND tgenabled<>'D') AS wa
 FROM crm.operation_events e LEFT JOIN crm.operation_venues v ON v.id=e.venue_id
 LEFT JOIN crm.staffing_events s ON s.id=e.staffing_event_id
 LEFT JOIN crm.deal_event_links l ON l.event_id=e.id LEFT JOIN crm.deal_proposals p ON p.id=l.proposal_id
 LEFT JOIN crm.event_group_status g ON g.staffing_id=s.id LEFT JOIN crm.event_comm_state st ON st.id=1
 WHERE e.id=$1`,[eid]);
 if(!event)reject('Evento não encontrado.',404);
 const {sid,group_url,group_state,mail,wa,...publicEvent}=event;
 const groupStatus=group_url?'ready':['failed','unknown'].includes(group_state)?group_state:group_state?'pending':'none';
 const roles=new Map();
 if(sid){
  const {rows}=await query(`SELECT r.id,r.name,r.capacity,f.fee::float AS fee,
   a.id AS aid,a.contact_id AS cid,c.name AS person,
   CASE WHEN a.status='invited' AND d.assignment_id IS NULL AND a.shared_at IS NULL THEN 'draft' ELSE a.status END AS status,
   presence.attended,d.fee::float AS individual,d.via_wa,d.via_email,d.delivery
   FROM crm.staffing_roles r LEFT JOIN crm.event_role_fees f ON f.role_id=r.id
   LEFT JOIN crm.staffing_assignments a ON a.role_id=r.id LEFT JOIN brain.contacts c ON c.id=a.contact_id
   LEFT JOIN crm.event_presence presence ON presence.assignment_id=a.id
   LEFT JOIN crm.event_team_delivery d ON d.assignment_id=a.id WHERE r.event_id=$1 ORDER BY r.id,a.id`,[sid]);
  for(const row of rows){
   if(!roles.has(row.id))roles.set(row.id,{id:row.id,name:row.name,capacity:row.capacity,fee:row.fee,assignments:[]});
   if(row.aid)roles.get(row.id).assignments.push({id:row.aid,contactId:row.cid,name:row.person,status:row.status,
     fee:row.individual??row.fee,attended:!!row.attended,
     channels:[row.via_wa&&'whatsapp',row.via_email&&'email'].filter(Boolean),delivery:row.delivery});
  }
 }
 // Antes da confirmação dos horários ainda não há vagas persistidas.
 const preview=!sid && event.status==='confirmed' && (!event.startsAt||!event.endsAt);
 if(preview){
   const {rows}=await query(`SELECT p.snapshot->>'date' AS schedule,p.production->'lines' AS lines
     FROM crm.deal_event_links l JOIN crm.deal_proposals p ON p.id=l.proposal_id
     WHERE l.event_id=$1 AND p.decision='approved'`,[eid]);
   publicEvent.proposalSchedule=rows[0]?.schedule||'';
   const lines=rows[0]?.lines;
   for(const line of Array.isArray(lines)?lines:[]){
     if(!['staff','cast'].includes(line?.category))continue;
     const name=String(line.name||'').replace(/^.* — /,'').trim().slice(0,120);
     const qty=Number(line.quantity);
     if(!name||!Number.isInteger(qty)||qty<1||qty>999)continue;
     const fee=line.unitCost!=null&&Number.isFinite(Number(line.unitCost))?Number(line.unitCost):null;
     const role=roles.get(name)||{id:null,name,capacity:0,fee,assignments:[]};
     role.capacity+=qty;
     if(role.fee!==fee)role.fee=null;
     roles.set(name,role);
   }
 }
 return {preview,event:publicEvent,staffingId:sid,groupUrl:group_url||'',groupStatus,
   emailReady:!!mail,whatsappReady:!!wa&&!!(await findConnectedWhatsAppAccount(query)),roles:[...roles.values()]};
}

export async function candidates(query,eid,rid,search){
 if(!id(rid)||search.length>100)reject('Confira a função e a busca.');
 const {rows}=await query(`WITH assignments AS (
   SELECT a.contact_id,a.status,s.id,s.starts_at,s.ends_at,i.attended
   FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
   JOIN crm.staffing_events s ON s.id=r.event_id
   LEFT JOIN crm.event_presence i ON i.assignment_id=a.id
   LEFT JOIN crm.operation_events linked ON linked.staffing_event_id=s.id
   WHERE a.status='confirmed' AND linked.status IS DISTINCT FROM 'cancelled'
 )
 SELECT c.id AS "contactId",c.name,m.role,crm.event_phone(c.phone) AS phone,c.email,r.name AS required,
  count(DISTINCT a.id) FILTER (WHERE a.attended AND a.starts_at<=now())::int AS score,
  coalesce(bool_or(a.starts_at<e.ends_at AND a.ends_at>e.starts_at),false) AS conflict
 FROM crm.operation_events e JOIN crm.staffing_roles r ON r.event_id=e.staffing_event_id
 CROSS JOIN crm.staffing_cast m JOIN brain.contacts c ON c.id=m.contact_id
 LEFT JOIN assignments a ON a.contact_id=c.id
 WHERE e.id=$1 AND r.id=$2 AND m.active AND c.merged_into IS NULL
 GROUP BY c.id,c.name,m.role,c.phone,c.email,r.name`,[eid,rid]);
 const term=fold(search);
 return {candidates:rows.map(({required,...row})=>({...row,matched:roleMatch(row.role,required)}))
   .filter(row=>term?fold(row.name).includes(term):row.matched)
   .sort((a,b)=>Number(b.matched)-Number(a.matched)||b.score-a.score||a.name.localeCompare(b.name,'pt-BR')).slice(0,60)};
}

export async function changeTeam(query,eid,action,body,actor){
 if(action==='prepare'){
   const {rows:[result]}=await query('SELECT crm.prepare_won_team($1) AS id',[eid]);
   if(!result?.id)reject('Registre o ganho e confira a data e os horários do evento.',409);
   return {ok:true};
 }
 if(action==='attendance'){
   if(!id(body?.assignmentId)||typeof body.attended!=='boolean')reject('Confira a presença selecionada.');
   const {rowCount}=await query(`INSERT INTO crm.event_presence(assignment_id,attended,attended_at,attended_by)
     SELECT a.id,$3,now(),$4
     FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
     JOIN crm.operation_events e ON e.staffing_event_id=r.event_id
     WHERE e.id=$1 AND a.id=$2 AND a.status='confirmed'
      AND e.starts_at<=now() AND e.status IN ('confirmed','completed')
     ON CONFLICT(assignment_id) DO UPDATE SET attended=excluded.attended,attended_at=now(),attended_by=excluded.attended_by`,[eid,body.assignmentId,body.attended,actor]);
   if(!rowCount)reject('A presença exige convite confirmado e evento já iniciado.',409);
   return {ok:true};
 }
 const {roleId,contactId,fee,channels,message}=body||{};
 if(!id(roleId)||!id(contactId)||!Array.isArray(channels)||channels.length<1||channels.length>2||
    !channels.every(x=>['whatsapp','email'].includes(x)))reject('Selecione a função, o profissional e o canal.');
 if(!Number.isFinite(fee)||fee<0||fee>99999999.99||Number(fee.toFixed(2))!==fee||
    typeof message!=='string'||message.length>3800||message.includes('\0')||
    !(message.match(/\b\d{1,3}(?:\.\d{3})*,\d{2}\b/g)||[]).includes(money.format(fee)))
    reject('Confira se o convite contém o cachê combinado.');
 const {rows:[saved]}=await query('SELECT crm.event_invite($1,$2,$3,$4,$5,$6,$7,$8) AS id',
   [eid,roleId,contactId,fee,channels.includes('whatsapp'),channels.includes('email'),message,actor]);
 return {ok:true,assignmentId:saved.id};
}

export async function handleEventTeam(req,res,{query,transaction,readJson,json,sameOrigin,authenticatedUsername}){
 if(!req.url.startsWith('/api/event-team/'))return false;
 const url=new URL(req.url,'http://localhost'),route=/^\/api\/event-team\/([0-9]+)(?:\/(candidates|prepare|invite|attendance))?$/.exec(url.pathname);
 try{
   const eid=Number(route?.[1]),action=route?.[2],actor=authenticatedUsername(req);
   if(!actor)reject('Entre no CRM para continuar.',401);
   if(!id(eid))reject('Evento não encontrado.',404);
   res.setHeader('Cache-Control','private, no-store');
   if(req.method==='GET'&&!action)json(res,200,await eventTeam(query,eid));
   else if(req.method==='GET'&&action==='candidates')json(res,200,await candidates(query,eid,Number(url.searchParams.get('roleId')),url.searchParams.get('q')||''));
   else if(req.method==='POST'&&['prepare','invite','attendance'].includes(action)){
     if(!sameOrigin(req)||req.headers['content-type']?.split(';')[0]!=='application/json')reject('Origem ou formato inválido.',403);
     const body=await readJson(req,res,24000);
     if(body===undefined)return true;
     json(res,200,await transaction(c=>changeTeam(c.query.bind(c),eid,action,body,actor)));
   }else reject('Método inválido.',405);
 }catch(err){
   if(err instanceof TeamError)json(res,err.status,{error:err.message});
   else if(err.code==='P0001')json(res,409,{error:err.message});
   else if(err.code==='23505')json(res,409,{error:'Este convite já foi registrado. Atualize a equipe.'});
   else throw err;
 }
 return true;
}
