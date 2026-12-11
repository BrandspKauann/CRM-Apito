import {authenticatedUsername, legacyAccountUsernames} from './auth.mjs';
import {writeDeal} from './automations.mjs';
import {query, transaction} from './db.mjs';
import {followUpError} from './follow-up.mjs';
import {resolveTaskAssignee} from './task-reminders.mjs';

const base = '/api/commercial-workspace';
const taskKinds = ['followup', 'meeting', 'task'];
export const opportunityLinkRequired = 'Vincule a oportunidade a um contato ou a uma empresa.';
import {websiteAttribution} from './lead-origins.mjs';

const leadSources = ['manual', 'form', 'email', 'chat'];
const inboxStates = ['new', 'converted', 'archived'];
const importOrigin = `WITH active_account AS (
  SELECT s.account_id FROM kommo_import.sync_state s
  JOIN crm.integration_configs i ON i.provider='kommo' AND rtrim(i.base_url,'/')=rtrim(s.cursor->>'origin','/')
  WHERE s.stream='@source'
)`;

function send(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'}).end(JSON.stringify(value));
}
function fail(message, status=400) {
  throw Object.assign(new Error(message), {status});
}
function text(value, {name='texto', max=200, required=false}={}) {
  if (value == null) value = '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    fail('Confira o campo ' + name + '.');
  }
  return value.trim();
}
function id(value, required=false) {
  if (value == null || value === '') {
    if (!required) return null;
    fail('Informe um vínculo válido.');
  }
  if ((!Number.isInteger(value) && !/^\d+$/.test(String(value))) || !(Number(value) > 0 && Number(value) <= 2147483647)) {
    fail('Informe um vínculo válido.');
  }
  return Number(value);
}
function originValid(req) {
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}
async function readBody(req) {
  if (!originValid(req) || !req.headers['content-type']?.startsWith('application/json')) fail('Origem ou formato inválido.',403);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16000) fail('Dados muito longos.',413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('Dados inválidos.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object') fail('Dados inválidos.');
  return value;
}
const record = result => result.rows[0] || fail('Registro não encontrado.',404);
const taskStatus = `CASE WHEN t.completed_at IS NULL THEN 'pending'
  WHEN t.not_done_reason IS NOT NULL THEN 'not_done' ELSE 'completed' END`;
const publicTask = `t.id,t.title,t.kind,t.responsible,t.requester_name,t.voice_request_id,t.due_on::text AS due_on,t.notes,
  t.deal_id,t.contact_id,t.company_id,t.completed_at,t.created_at,t.created_by,t.assignee_username,
  left(t.reminder_time::text,5) AS reminder_time,t.remind_at,t.not_done_reason,${taskStatus} AS status,
  d.name AS deal_name,p.name AS contact_name,c.name AS company_name`;
const taskJoins = `FROM crm.commercial_tasks t
  LEFT JOIN crm.deals d ON d.id=t.deal_id LEFT JOIN brain.contacts p ON p.id=t.contact_id
  LEFT JOIN brain.companies c ON c.id=t.company_id`;

async function imported(sql, values=[]) {
  const {rows:[{ready}]} = await query("SELECT to_regclass('kommo_import.records') IS NOT NULL AND to_regclass('kommo_import.sync_state') IS NOT NULL AS ready");
  return ready ? (await query(importOrigin + sql,values)).rows : [];
}
async function pipelines() {
  const [groups, assignments, kommo] = await Promise.all([
    query('SELECT * FROM crm.commercial_pipelines ORDER BY is_main DESC, lower(name), id'),
    query('SELECT deal_id,pipeline_id FROM crm.commercial_deal_pipelines'),
    imported(`SELECT source_id,payload->>'name' AS name,payload->>'is_archive'='true' AS archived,
      payload#>'{_embedded,statuses}' AS stages FROM kommo_import.records JOIN active_account USING(account_id)
      WHERE kind='pipelines' ORDER BY name LIMIT 50`),
  ]);
  return {pipelines:groups.rows, assignments:assignments.rows, kommo};
}
async function savePipeline(body, pipelineId, stages) {
  const name = text(body.name,{name:'nome do funil',max:100,required:true});
  if (!Array.isArray(body.stages) || body.stages.length !== stages.length ||
      new Set(body.stages.map(row => row?.key)).size !== stages.length ||
      !body.stages.every(row => stages.includes(row?.key))) fail('Mantenha uma definição para cada etapa.');
  const labels = body.stages.map(row => ({key:row.key,label:text(row.label,{name:'nome da etapa',max:100,required:true})}));
  if (new Set(labels.map(row => row.label.toLocaleLowerCase('pt-BR'))).size !== labels.length) fail('Use um nome diferente para cada etapa.');
  return record(pipelineId
    ? await query('UPDATE crm.commercial_pipelines SET name=$1,stages=$2::jsonb WHERE id=$3 RETURNING *',[name,JSON.stringify(labels),pipelineId])
    : await query('INSERT INTO crm.commercial_pipelines(name,stages) VALUES($1,$2::jsonb) RETURNING *',[name,JSON.stringify(labels)]));
}
async function assignPipeline(body, dealId) {
  const pipelineId = id(body.pipeline_id,true);
  return withLinkedDeal(dealId, async run => record(await run(`
    INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id) VALUES($1,$2)
    ON CONFLICT (deal_id) DO UPDATE SET pipeline_id=excluded.pipeline_id RETURNING *
  `,[dealId,pipelineId])));
}
async function withLinkedDeal(dealId, operation) {
  if (dealId === null) return operation(query);
  return transaction(async client => {
    const run = client.query.bind(client);
    const deal = record(await run('SELECT contact,company FROM crm.deals WHERE id=$1 FOR SHARE',[dealId]));
    if (deal.contact === null && deal.company === null) fail(opportunityLinkRequired,409);
    return operation(run);
  });
}
async function listTasks(url) {
  const status = url.searchParams.get('status') || 'pending';
  if (!['pending','completed','not_done'].includes(status)) fail('Selecione uma situação válida.');
  const before = id(url.searchParams.get('before'));
  const {rows} = await query(`SELECT ${publicTask} ${taskJoins} WHERE (${taskStatus})=$1
    AND ($2::int IS NULL OR t.id<$2) ORDER BY t.id DESC LIMIT 101`,[status,before]);
  return {items:rows.slice(0,100), next:rows.length>100 ? rows[99].id : null};
}
const taskColumns = ['overdue','today','scheduled','undated','completed','not_done'];
const taskColumnPageSize = 24;
const taskCalendarDay = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',
});

async function taskBoard(url) {
  const date = url.searchParams.get('date') ?? taskCalendarDay.format(new Date());
  if (!date || followUpError({follow_up_on:date})) fail('Informe uma data de referência válida.');
  const column = url.searchParams.get('column');
  const offsetInput = url.searchParams.get('offset') ?? '0';
  if ((column !== null && !taskColumns.includes(column)) ||
      !/^(0|[1-9][0-9]{0,8})$/.test(offsetInput) || (!column && offsetInput !== '0')) {
    fail('Confira a coluna e a página.');
  }
  const offset = Number(offsetInput);
  const {rows} = await query(`
    WITH classified AS (
      SELECT t.id, t.due_on, t.reminder_time, t.completed_at,
        CASE WHEN t.completed_at IS NOT NULL THEN
          CASE WHEN t.not_done_reason IS NOT NULL THEN 'not_done' ELSE 'completed' END
        WHEN t.due_on IS NULL THEN 'undated'
        WHEN t.due_on<$1::date THEN 'overdue'
        WHEN t.due_on=$1::date THEN 'today' ELSE 'scheduled' END AS bucket
      FROM crm.commercial_tasks t
    ), ranked AS (
      SELECT id,bucket,row_number() OVER (PARTITION BY bucket ORDER BY
        CASE WHEN completed_at IS NULL THEN due_on END,
        CASE WHEN completed_at IS NULL THEN reminder_time END NULLS LAST,
        completed_at DESC NULLS LAST,id DESC) AS position
      FROM classified WHERE $2::text IS NULL OR bucket=$2
    ), totals AS (
      SELECT bucket,count(*)::int AS total FROM ranked GROUP BY bucket
    ), page AS (
      SELECT ${publicTask}, r.bucket, r.position ${taskJoins}
      JOIN ranked r ON r.id=t.id
      WHERE r.position>$3::int AND r.position<=$3::int+$4::int
    )
    SELECT totals.bucket,totals.total,
      coalesce(jsonb_agg(to_jsonb(page)-'bucket'-'position' ORDER BY page.position)
        FILTER (WHERE page.id IS NOT NULL),'[]'::jsonb) AS items
    FROM totals LEFT JOIN page USING (bucket) GROUP BY totals.bucket,totals.total
  `,[date,column,offset,taskColumnPageSize]);
  const columns = Object.fromEntries((column ? [column] : taskColumns)
    .map(key => [key,{items:[],total:0,next:null}]));
  for (const {bucket,items,total} of rows) {
    columns[bucket] = {items,total,next:offset+items.length<total ? offset+items.length : null};
  }
  return {date,columns};
}
async function setTaskStatus(taskId, body) {
  const status = Object.hasOwn(body,'status') ? body.status : body.completed ? 'completed' : 'pending';
  if (!['pending','completed','not_done'].includes(status)) fail('Selecione uma situação válida.');
  const reason = status === 'not_done' ? text(body.reason,{name:'motivo',max:500}) : null;
  const task = record(await query(`UPDATE crm.commercial_tasks t
    SET completed_at=CASE WHEN $1='pending' THEN NULL
      WHEN (t.not_done_reason IS NOT NULL)=($1='not_done') THEN coalesce(t.completed_at,now())
      ELSE now() END,
      not_done_reason=$2
    WHERE t.id=$3 RETURNING t.id,t.completed_at,t.not_done_reason,${taskStatus} AS status`, [status,reason,taskId]));
  return Object.hasOwn(body,'status') ? task : {id:task.id,completed_at:task.completed_at};
}
async function saveTask(body, taskId, author) {
  if (taskId && (Object.hasOwn(body,'status') || typeof body.completed === 'boolean')) {
    return setTaskStatus(taskId,body);
  }
  const title = text(body.title,{name:'título',required:true});
  const explicitAssignee = Object.hasOwn(body,'assignee_username');
  const explicitTime = Object.hasOwn(body,'reminder_time');
  const assigneeValue = text(body.assignee_username,{name:'conta do responsável',max:254});
  const label = text(body.responsible,{name:'responsável',max:140,required:!assigneeValue});
  const time = text(body.reminder_time,{name:'horário do lembrete',max:5});
  if (time && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) fail('Informe um horário válido para o lembrete.');
  const notes = text(body.notes,{name:'observações',max:2000});
  if (!taskKinds.includes(body.kind)) fail('Selecione um tipo de tarefa.');
  if (time && !body.due_on) fail('Informe o prazo para agendar um lembrete.');
  if (body.due_on && followUpError({follow_up_on:body.due_on})) fail('Informe um prazo válido.');
  const dealId = id(body.deal_id);
  return withLinkedDeal(dealId, async run => {
    const assignee = await resolveTaskAssignee(run,legacyAccountUsernames(),explicitAssignee ? assigneeValue : label);
    if (assigneeValue && !assignee) fail('Selecione uma conta de responsável válida.');
    if (time && !assignee) fail('Selecione um usuário do CRM para ativar o lembrete.');
    const values = [title,body.kind,assignee?.name.slice(0,140) || label,body.due_on || null,notes,
      dealId,id(body.contact_id),id(body.company_id),assignee?.username ?? null,time || null];
    return record(taskId
      ? await run(`UPDATE crm.commercial_tasks SET title=$1,kind=$2,responsible=$3,due_on=$4,notes=$5,
        deal_id=$6,contact_id=$7,company_id=$8,
        assignee_username=CASE WHEN NOT $11::boolean AND responsible=$3
          THEN coalesce(assignee_username,$9) ELSE $9 END,
        reminder_time=CASE WHEN $12::boolean THEN $10::time
          WHEN responsible=$3 AND (NOT $11 OR assignee_username IS NOT DISTINCT FROM $9::text)
          THEN reminder_time ELSE NULL END
        WHERE id=$13 RETURNING id`,[...values,explicitAssignee,explicitTime,taskId])
      : await run(`INSERT INTO crm.commercial_tasks
        (title,kind,responsible,due_on,notes,deal_id,contact_id,company_id,assignee_username,reminder_time,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[...values,author]));
  });
}
const importedLead = `SELECT concat(r.account_id,':',r.source_id) AS reference,
  coalesce(nullif(r.payload#>>'{_embedded,leads,0,name}',''),nullif(r.payload#>>'{_embedded,0,leads,0,name}',''),nullif(r.payload->>'source_name',''),'Entrada da Kommo') AS title,
  coalesce(r.payload#>>'{_embedded,contacts,0,name}',r.payload#>>'{_embedded,0,contacts,0,name}') AS contact_name,
  r.payload->>'source_name' AS source_name,r.payload->>'category' AS category,
  CASE WHEN r.payload->>'created_at' ~ '^[0-9]{1,10}$' THEN to_timestamp((r.payload->>'created_at')::bigint) END AS received_at
  FROM kommo_import.records r JOIN active_account a USING(account_id)
  WHERE r.kind='unsorted'`;
async function listInbox(url) {
  const state = url.searchParams.get('status') || 'new';
  if (!inboxStates.includes(state)) fail('Selecione uma situação válida.');
  const before = id(url.searchParams.get('before'));
  const [native,kommo] = await Promise.all([
    query(`SELECT * FROM crm.commercial_inbox WHERE status=$1 AND ($2::int IS NULL OR id<$2)
      ORDER BY id DESC LIMIT 51`,[state,before]),
    state === 'new' && !before ? imported(importedLead + ` AND NOT EXISTS(
      SELECT FROM crm.commercial_inbox i WHERE i.source='kommo' AND i.source_ref=concat(r.account_id,':',r.source_id))
      ORDER BY received_at DESC NULLS LAST, reference LIMIT 30`) : [],
  ]);
  return {items:native.rows.slice(0,50), next:native.rows.length>50 ? native.rows[49].id : null, kommo};
}
async function saveInbox(body, author) {
  if (body.source === 'kommo') {
    const reference = text(body.source_ref,{name:'referência da Kommo',max:240,required:true});
    const source = (await imported(importedLead + ` AND concat(r.account_id,':',r.source_id)=$1 LIMIT 1`,[reference]))[0];
    if (!source) fail('Entrada da Kommo não encontrada.',404);
    body = {title:source.title.slice(0,200),source:'kommo',source_ref:source.reference,
      contact_name:source.contact_name?.slice(0,200),notes:[source.source_name,source.category].filter(Boolean).join(' · ').slice(0,3000)};
  } else if (!leadSources.includes(body.source)) fail('Selecione a origem da entrada.');
  const title = text(body.title,{name:'título',required:true});
  const reference = text(body.source_ref,{name:'referência',max:240}) || null;
  const contact = text(body.contact_name,{name:'contato'});
  const email = text(body.email,{name:'e-mail',max:254});
  const phone = text(body.phone,{name:'telefone',max:60});
  const notes = text(body.notes,{name:'observações',max:3000});
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Informe um e-mail válido.');
  const attribution = body.source === 'form' ? websiteAttribution(body.attribution) : {};
  const created = await query(`INSERT INTO crm.commercial_inbox(title,source,source_ref,contact_name,email,phone,notes,created_by,attribution)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(source,source_ref) DO NOTHING RETURNING id`,
    [title,body.source,reference,contact,email,phone,notes,author,attribution]);
  return created.rows[0] || record(await query('SELECT id FROM crm.commercial_inbox WHERE source=$1 AND source_ref=$2',[body.source,reference]));
}
const leadChannels = {sip:'Telefone',mail:'E-mail',chats:'Chat',forms:'Formulário'};
const importedText = (value,max) => typeof value === 'string'
  ? value.replace(/\u0000/g,'').trim().slice(0,max) : '';

async function syncIncoming(readKommoIncoming, author) {
  if (typeof readKommoIncoming !== 'function') fail('Consulta da Kommo indisponível.',503);
  let raw;
  try { raw = await readKommoIncoming(); }
  catch { fail('Não foi possível consultar os leads recebidos. Confira a conexão em Integrações.',502); }
  const leads = raw?._embedded?.unsorted ?? [];
  if (!Array.isArray(leads)) fail('A Kommo retornou um formato inesperado.',502);
  const rows = [];
  for (const lead of leads.slice(0,30)) {
    const uid = importedText(lead?.uid,200);
    const account = String(lead?.account_id ?? '');
    if (!uid || !/^[1-9][0-9]{0,18}$/.test(account)) continue;
    const linked = Array.isArray(lead._embedded) ? lead._embedded[0] : lead._embedded;
    const person = linked?.contacts?.[0];
    const origin = importedText(lead.source_name,200);
    const fields = Array.isArray(person?.custom_fields_values) ? person.custom_fields_values : [];
    const fieldValue = (key,max) => importedText(fields.find(field=>field?.field_code===key)?.values?.[0]?.value,max);
    rows.push({
      source_ref:account+':'+uid,
      title:importedText(linked?.leads?.[0]?.name,200) || origin || 'Entrada da Kommo',
      contact_name:importedText(person?.name,200),
      email:fieldValue('EMAIL',254),
      phone:fieldValue('PHONE',60),
      notes:[origin,leadChannels[lead.category]].filter(Boolean).join(' · '),
    });
  }
  if (leads.length && !rows.length) fail('A Kommo não informou os identificadores das entradas.',502);
  const added = rows.length ? (await query(`INSERT INTO crm.commercial_inbox
    (title,source,source_ref,contact_name,email,phone,notes,created_by)
    SELECT title,'kommo',source_ref,contact_name,email,phone,notes,$2 FROM jsonb_to_recordset($1::jsonb)
      AS lead(title text,source_ref text,contact_name text,email text,phone text,notes text)
    ON CONFLICT(source,source_ref) DO NOTHING`,[JSON.stringify(rows),author])).rowCount : 0;
  return {scanned:rows.length,added};
}

async function convertLead(leadId, body, stages) {
  const contactId = id(body.contact_id);
  const companyId = id(body.company_id);
  const pipelineId = id(body.pipeline_id,true);
  if (!contactId && !companyId) fail('Vincule um contato ou uma empresa antes de converter.');
  const stage = body.stage || stages[0];
  if (!stages.includes(stage)) fail('Selecione uma etapa válida.');
  const amount = Number(body.amount ?? 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 999999999.99) fail('Confira o valor da oportunidade.');
  // The row lock serializes retries. Both writes and the current creation automations share writeDeal's transaction.
  const result = await writeDeal(`WITH lead AS MATERIALIZED (
      SELECT id,title,notes FROM crm.commercial_inbox WHERE id=$1 AND status='new' FOR UPDATE
    ), opportunity AS (
      INSERT INTO crm.deals (name,contact,company,amount,stage,notes)
      SELECT title,$2,coalesce($3,(SELECT company FROM brain.contacts WHERE id=$2)),$4,$5,notes FROM lead
      RETURNING id
    ), assigned AS (
      INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id) SELECT id,$6 FROM opportunity RETURNING deal_id
    ) UPDATE crm.commercial_inbox SET status='converted',converted_deal_id=assigned.deal_id
      FROM assigned WHERE crm.commercial_inbox.id=$1 RETURNING assigned.deal_id AS id`,
    [leadId,contactId,companyId,amount,stage,pipelineId]);
  if (result.rows[0]) return {id:result.rows[0].id,alreadyConverted:false};
  const existing = record(await query('SELECT status,converted_deal_id FROM crm.commercial_inbox WHERE id=$1',[leadId]));
  if (existing.converted_deal_id) return {id:existing.converted_deal_id,alreadyConverted:true};
  fail('A entrada já foi encerrada.',409);
}
async function archiveLead(leadId) {
  const updated = await query("UPDATE crm.commercial_inbox SET status='archived' WHERE id=$1 AND status IN ('new','archived') RETURNING id",[leadId]);
  if (updated.rows[0]) return updated.rows[0];
  record(await query('SELECT id FROM crm.commercial_inbox WHERE id=$1',[leadId]));
  fail('A entrada já foi convertida.',409);
}

async function profile(column, entityId) {
  const [profileResult,notes,tasks] = await Promise.all([
    query('SELECT tags,fields FROM crm.commercial_profiles WHERE '+column+'=$1',[entityId]),
    query('SELECT id,note,created_at,created_by FROM crm.commercial_profile_notes WHERE '+column+'=$1 ORDER BY id DESC LIMIT 30',[entityId]),
    query(`SELECT t.id,t.title,t.kind,t.due_on,t.responsible,t.completed_at,
      t.not_done_reason,${taskStatus} AS status ${taskJoins}
      WHERE t.${column}=$1 OR d.${column === 'contact_id' ? 'contact' : 'company'}=$1
      ORDER BY t.completed_at IS NOT NULL,t.due_on,t.id DESC LIMIT 20`,[entityId]),
  ]);
  return {tags:[], fields:[], ...profileResult.rows[0], notes:notes.rows, tasks:tasks.rows};
}
async function saveProfile(column, entityId, body, author) {
  if (!Array.isArray(body.tags) || body.tags.length > 15 || !Array.isArray(body.fields) || body.fields.length > 16) {
    fail('Use até 15 etiquetas e 16 campos personalizados.');
  }
  const tags = [...new Set(body.tags.map(tag => text(tag,{name:'etiqueta',max:60,required:true})))];
  const fields = body.fields.map(field => ({label:text(field?.label,{name:'nome do campo',max:60,required:true}),
    value:text(field?.value,{name:'valor do campo',max:500})}));
  if (new Set(fields.map(field => field.label.toLocaleLowerCase('pt-BR'))).size !== fields.length) fail('Cada campo precisa de um nome diferente.');
  await query(`INSERT INTO crm.commercial_profiles (${column},tags,fields,updated_by) VALUES($1,$2::jsonb,$3::jsonb,$4)
    ON CONFLICT (${column}) DO UPDATE SET tags=excluded.tags,fields=excluded.fields,updated_by=excluded.updated_by,updated_at=now()`,
    [entityId,JSON.stringify(tags),JSON.stringify(fields),author]);
  return {ok:true};
}
async function addProfileNote(column, entityId, body, author) {
  const note = text(body.note,{name:'nota',max:2000,required:true});
  return record(await query(`INSERT INTO crm.commercial_profile_notes (${column},note,created_by) VALUES($1,$2,$3) RETURNING id,note,created_at,created_by`,[entityId,note,author]));
}

async function conversations() {
  const [talks, templates, bots, messages] = await Promise.all([
    imported(`SELECT r.source_id,r.payload->>'origin' AS origin,
      r.payload->>'is_in_work'='true' AS in_work,r.payload->>'is_read'='true' AS is_read,
      coalesce(p.payload->>'name',r.payload->>'contact_id','') AS contact,
      CASE WHEN r.payload->>'created_at' ~ '^[0-9]{1,10}$' THEN to_timestamp((r.payload->>'created_at')::bigint) END AS created_at
      FROM kommo_import.records r JOIN active_account USING(account_id)
      LEFT JOIN kommo_import.records p ON (p.account_id,p.kind,p.source_id)=(r.account_id,'contacts',r.payload->>'contact_id')
      WHERE r.kind='talks' ORDER BY created_at DESC NULLS LAST,r.source_id DESC LIMIT 50`),
    imported(`SELECT source_id,coalesce(nullif(payload->>'name',''),nullif(payload->>'title',''),'Modelo #'||source_id) AS name,
      left(coalesce(payload->>'text',payload->>'content',payload->>'body',''),2000) AS content
      FROM kommo_import.records JOIN active_account USING(account_id) WHERE kind='chat_templates' ORDER BY name LIMIT 60`),
    imported(`SELECT source_id,coalesce(nullif(payload->>'name',''),nullif(payload->>'title',''),'Bot #'||source_id) AS name
      FROM kommo_import.records JOIN active_account USING(account_id) WHERE kind='bots' ORDER BY name LIMIT 80`),
    imported(`SELECT status FROM kommo_import.sync_state JOIN active_account USING(account_id)
      WHERE cursor#>>'{spec,kind}'='messages' GROUP BY status`),
  ]);
  return {talks,templates,bots,messageStatus:messages.map(item=>item.status)};
}

async function conversationMessages(reference) {
  if (!/^[0-9]{1,20}$/.test(reference)) fail('Conversa inválida.');
  const [messages,state] = await Promise.all([
    imported(`SELECT r.source_id,
      left(coalesce(r.payload->>'text',''),5000) AS content,
      r.payload->>'type' AS direction,
      CASE WHEN r.payload->>'created_at' ~ '^[0-9]{1,10}$' THEN to_timestamp((r.payload->>'created_at')::bigint) END AS created_at
      FROM kommo_import.edges e JOIN active_account a USING(account_id)
      JOIN kommo_import.records r ON (r.account_id,r.kind,r.source_id)=(e.account_id,e.from_kind,e.from_id)
      WHERE e.to_kind='talks' AND e.to_id=$1 AND e.from_kind='messages' AND e.relation='conversation'
      ORDER BY created_at DESC NULLS LAST,r.source_id DESC LIMIT 100`,[reference]),
    imported(`SELECT status FROM kommo_import.sync_state JOIN active_account USING(account_id)
      WHERE stream='messages:'||$1 LIMIT 1`,[reference]),
  ]);
  return {items:messages.reverse(),status:state[0]?.status || 'unavailable'};
}

export async function handleCommercialWorkspace(req,res,stages,readKommoIncoming) {
  if (req.url !== base && !req.url.startsWith(base + '/')) return false;
  const url = new URL(req.url,'http://crm.local');
  const [resource,reference,operation] = url.pathname.slice(base.length+1).split('/');
  const method = req.method;
  try {
    let status = 200;
    let result;
    if (resource === 'pipelines' && !reference && method === 'GET') result = await pipelines();
    else if (resource === 'pipelines' && !operation && ((!reference && method === 'POST') || (reference && method === 'PUT'))) {
      result = await savePipeline(await readBody(req),id(reference),stages);
      status = reference ? 200 : 201;
    } else if (resource === 'deals' && operation === 'pipeline' && method === 'PUT') {
      result = await assignPipeline(await readBody(req),id(reference,true));
    } else if (resource === 'tasks' && reference === 'board' && !operation && method === 'GET') result = await taskBoard(url);
    else if (resource === 'tasks' && !reference && method === 'GET') result = await listTasks(url);
    else if (resource === 'tasks' && reference && !operation && method === 'GET') {
      result = record(await query(`SELECT ${publicTask} ${taskJoins} WHERE t.id=$1`,[id(reference,true)]));
    } else if (resource === 'tasks' && !operation && ((!reference && method === 'POST') || (reference && method === 'PATCH'))) {
      result = await saveTask(await readBody(req),id(reference),authenticatedUsername(req));
      status = reference ? 200 : 201;
    } else if (resource === 'inbox' && !reference && method === 'GET') result = await listInbox(url);
    else if (resource === 'inbox' && !reference && method === 'POST') {
      result = await saveInbox(await readBody(req),authenticatedUsername(req));
      status = 201;
    } else if (resource === 'inbox' && reference === 'kommo-sync' && !operation && method === 'POST') {
      await readBody(req);
      result = await syncIncoming(readKommoIncoming,authenticatedUsername(req));
    } else if (resource === 'inbox' && operation === 'convert' && method === 'POST') {
      result = await convertLead(id(reference,true),await readBody(req),stages);
      status = result.alreadyConverted ? 200 : 201;
    } else if (resource === 'inbox' && operation === 'archive' && method === 'POST') {
      await readBody(req);
      result = await archiveLead(id(reference,true));
    } else if ((resource === 'contacts' || resource === 'companies') && reference) {
      const column = resource === 'contacts' ? 'contact_id' : 'company_id';
      const entityId = id(reference,true);
      if (!operation && method === 'GET') result = await profile(column,entityId);
      else if (!operation && method === 'PUT') result = await saveProfile(column,entityId,await readBody(req),authenticatedUsername(req));
      else if (operation === 'notes' && method === 'POST') {
        result = await addProfileNote(column,entityId,await readBody(req),authenticatedUsername(req));
        status = 201;
      }
    } else if (resource === 'conversations' && !reference && method === 'GET') result = await conversations();
    else if (resource === 'conversations' && reference && operation === 'messages' && method === 'GET') {
      result = await conversationMessages(reference);
    }
    if (result === undefined) fail('Ação comercial não encontrada.',404);
    send(res,status,result);
  } catch (error) {
    if (error.status) send(res,error.status,{error:error.message});
    else if (error.code === '23505') send(res,409,{error:'Já existe um registro com esse nome.'});
    else if (error.code === '23503') send(res,422,{error:'Confirme se todos os registros vinculados ainda existem.'});
    else throw error;
  }
  return true;
}
