import {leadPresentation,leadEvents} from './lead-presentation.mjs';
const base = '/api/record-activity';
const pageSize = 10;
const stages = new Map([
  ['Prospecção','Entrada'],
  ['Em contato','Em negociação'],
  ['Proposta','Orçamento enviado'],
  ['Perdido','Perda'],
]);
const scopes = {
  deals:{
    table:'crm.deals',
    deals:'d.id=$1',
    tasks:'t.deal_id=$1',
    notes:null,
  },
  contacts:{
    table:'brain.contacts',
    deals:'d.contact=$1',
    tasks:'t.contact_id=$1 OR t.deal_id IN (SELECT id FROM deals)',
    notes:'n.contact_id=$1',
  },
  companies:{
    table:'brain.companies',
    deals:'d.company=$1 OR (d.company IS NULL AND d.contact IN (SELECT id FROM brain.contacts WHERE company=$1))',
    tasks:`t.company_id=$1 OR t.deal_id IN (SELECT id FROM deals)
      OR (t.company_id IS NULL AND t.contact_id IN (SELECT id FROM brain.contacts WHERE company=$1))`,
    notes:'n.company_id=$1',
  },
};

export function normalizeLeadOriginOverride(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) return undefined;
  const source = value.trim();
  return source.length <= 100 ? source || null : undefined;
}

function activityQuery(type) {
  const scope = scopes[type];
  const isDeal = type === 'deals';
  const noteEvents = scope.notes ? `
    UNION ALL
    SELECT 'note:' || n.id, 'note_added', n.created_at, n.note, NULL::text
    FROM crm.commercial_profile_notes n WHERE ${scope.notes}` : '';
  return `
    WITH subject AS (
      SELECT id, ${isDeal ? 'lead_origin_override' : 'NULL::text'} AS origin_override
      FROM ${scope.table} WHERE id=$1
    ), deals AS (
      SELECT d.id,d.name,d.contact FROM crm.deals d WHERE ${scope.deals}
    ), leads AS (
      SELECT i.id,i.source,i.source_ref,i.attribution,i.phone,i.email,i.created_at,d.name,d.contact
      FROM deals d JOIN crm.commercial_inbox i ON i.converted_deal_id=d.id
    ), threads AS (
      SELECT w.id,min(l.name) AS name FROM crm.whatsapp_conversations w
      LEFT JOIN leads l ON l.source='whatsapp' AND l.source_ref=w.id::text
      WHERE w.chat_id NOT LIKE 'group:%' AND (l.id IS NOT NULL AND (w.contact_id IS NULL OR w.contact_id=l.contact)
        ${type==='contacts'?'OR w.contact_id=$1':''})
      GROUP BY w.id
    ), tasks AS (
      SELECT t.id,t.title,t.deal_id,t.created_at,t.completed_at,t.not_done_reason
      FROM crm.commercial_tasks t WHERE ${scope.tasks}
    ), events(event_id,kind,occurred_at,detail,deal_name) AS (
      SELECT 'lead:' || i.id,'lead_received',
        CASE WHEN i.attribution->>'received_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND pg_input_is_valid(i.attribution->>'received_at','timestamptz')
          THEN (i.attribution->>'received_at')::timestamptz ELSE i.created_at END,
        jsonb_build_object('source',i.source,'attribution',i.attribution)::text,i.name FROM leads i
      UNION ALL
      SELECT 'wa:'||m.id,'whatsapp',m.sent_at,
        CASE WHEN m.direction='inbound' THEN 'WhatsApp recebido' ELSE 'WhatsApp enviado' END || ' · ' ||
        coalesce(nullif(left(m.text,280),''),CASE m.kind WHEN 'audio' THEN 'Áudio' WHEN 'document' THEN 'Documento' ELSE 'Mensagem' END),w.name
      FROM threads w JOIN crm.whatsapp_messages m ON m.conversation_id=w.id
      UNION ALL
      SELECT 'kommo:'||md5(e.account_id::text||':'||e.source_id),'kommo_message',
        to_timestamp((e.payload->>'created_at')::bigint),
        CASE e.payload->>'type' WHEN 'incoming_chat_message' THEN 'Mensagem recebida' ELSE 'Mensagem enviada' END ||
        CASE WHEN lower(e.payload#>>'{value_after,0,message,origin}') IN ('whatsapp','waba','com.amocrm.amocrmwa') THEN ' no WhatsApp' ELSE '' END || ' · Kommo',l.name
      FROM leads l JOIN kommo_import.records e ON e.kind='events' AND e.account_id=CASE WHEN split_part(l.source_ref,':',1) ~ '^[0-9]{1,18}$'
        THEN split_part(l.source_ref,':',1)::bigint END AND e.payload->>'entity_type'='lead'
        AND e.payload->>'entity_id'=l.attribution->>'kommo_lead_id'
      WHERE l.source='kommo' AND e.payload->>'type' IN ('incoming_chat_message','outgoing_chat_message')
        AND e.payload->>'created_at' ~ '^[1-9][0-9]{8,9}$'
      UNION ALL
      SELECT 'stage:' || h.id, CASE WHEN h.created THEN 'deal_created' ELSE 'stage_changed' END,
        h.occurred_at, h.stage, d.name
      FROM deals d JOIN crm.deal_stage_history h ON h.deal_id=d.id
      UNION ALL
      SELECT 'task:' || t.id, 'task_created', t.created_at, t.title, d.name
      FROM tasks t LEFT JOIN deals d ON d.id=t.deal_id
      UNION ALL
      SELECT 'completed:' || t.id, CASE WHEN t.not_done_reason IS NULL THEN 'task_completed' ELSE 'task_not_done' END,
        t.completed_at, t.title, d.name
      FROM tasks t LEFT JOIN deals d ON d.id=t.deal_id WHERE t.completed_at IS NOT NULL
      ${noteEvents}
    ), page AS (
      SELECT * FROM events WHERE $2::timestamptz IS NULL OR (occurred_at,event_id)<($2,$3::text)
      ORDER BY occurred_at DESC,event_id DESC LIMIT $4
    )
    SELECT s.origin_override,
      ${isDeal ? `(SELECT jsonb_build_object('source',l.source,'attribution',l.attribution,'phone',l.phone,'email',l.email)
        FROM leads l ORDER BY (l.source='form') DESC,l.created_at DESC,l.id DESC LIMIT 1)` : 'NULL::jsonb'} AS entry,
      (SELECT min(id) FROM threads HAVING count(*)=1) AS thread,
      p.event_id,p.kind,p.detail,p.deal_name,
      to_char(p.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at
    FROM subject s LEFT JOIN page p ON true
    ORDER BY p.occurred_at DESC,p.event_id DESC
  `;
}

function decodeCursor(raw) {
  if (raw === null) return [null,null];
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(raw)) return null;
  try {
    const values = JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
    if (!Array.isArray(values) || values.length !== 2) return null;
    const [at,id] = values;
    if (typeof at !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(at) ||
        typeof id !== 'string' || !/^(?:(?:lead|stage|task|completed|note|wa):[1-9]\d{0,18}|kommo:[0-9a-f]{32})$/.test(id)) return null;
    const date = new Date(at);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,23) === at.slice(0,23) ? values : null;
  } catch {
    return null;
  }
}

function activityText(event) {
  const {kind,detail} = event;
  if (kind==='whatsapp' || kind==='kommo_message') return detail;
  if (kind === 'lead_received') {
    const raw=JSON.parse(detail);
    if (raw.source==='whatsapp' || raw.source==='kommo' || Object.keys(raw.attribution||{}).length)
      return leadEvents({...raw,created_at:event.occurred_at})[0]?.text || leadPresentation(raw).originLabel;
    return ({
      manual:'Lead cadastrado manualmente',
      form:'Lead recebido pelo formulário do site',
      email:'Lead recebido por e-mail',
      chat:'Lead recebido por conversa',
      kommo:'Lead recebido da Kommo',
    })[raw.source] || 'Lead recebido';
  }
  if (kind === 'deal_created') return 'Oportunidade criada em ' + (stages.get(detail) || detail);
  if (kind === 'stage_changed') return 'Etapa alterada para ' + (stages.get(detail) || detail);
  if (kind === 'task_created') return 'Tarefa adicionada: ' + detail;
  if (kind === 'task_not_done') return 'Tarefa não realizada: ' + detail;
  if (kind === 'task_completed') return 'Tarefa concluída: ' + detail;
  return 'Nota adicionada: ' + detail;
}

export async function handleRecordActivity(req,res,{query,json}) {
  const path = req.url.split('?',1)[0];
  if (!path.startsWith(base + '/') && path !== base) return false;
  const url = new URL(req.url,'http://crm.local');
  const match = /^\/api\/record-activity\/(deals|contacts|companies)\/([1-9]\d{0,9})$/.exec(url.pathname);
  const result = (status,body) => { json(res,status,body); return true; };
  if (!match || Number(match[2]) > 2147483647) return result(400,{error:'Informe um registro válido.'});
  if (req.method !== 'GET') return result(405,{error:'Método inválido.'});

  const cursor = decodeCursor(url.searchParams.get('before'));
  if (!cursor || url.searchParams.getAll('before').length > 1) {
    return result(400,{error:'A página solicitada não é válida.'});
  }
  const [,type,id] = match;
  const {rows} = await query(activityQuery(type),[Number(id),...cursor,pageSize+1]);
  if (!rows.length) return result(404,{error:'Registro não encontrado.'});
  const recent = rows.filter(row => row.event_id).slice(0,pageSize);
  const last = recent.at(-1);
  const next = rows.length > pageSize
    ? Buffer.from(JSON.stringify([last.occurred_at,last.event_id])).toString('base64url')
    : null;
  const entry=rows[0].entry;
  const details=entry ? {...leadPresentation({...entry,lead_origin_override:rows[0].origin_override}),
    phone:entry.phone,email:entry.email,conversationId:rows[0].thread} : {};
  const capturedOrigin = details.capturedOrigin || null;
  return result(200,{
    ...details,
    origin:rows[0].origin_override || capturedOrigin,
    capturedOrigin,
    items:recent.map(event => ({
      id:event.event_id,
      type:event.kind,
      occurredAt:new Date(event.occurred_at).toISOString(),
      text:activityText(event) + (type !== 'deals' && event.deal_name ? ' · ' + event.deal_name : ''),
    })),
    next,
  });
}
