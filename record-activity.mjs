const base = '/api/record-activity';
const pageSize = 10;
const sources = {
  manual:'Cadastro manual',
  form:'Formulário do site',
  email:'E-mail',
  chat:'Conversa',
  kommo:'Kommo',
};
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
      SELECT d.id,d.name FROM crm.deals d WHERE ${scope.deals}
    ), tasks AS (
      SELECT t.id,t.title,t.deal_id,t.created_at,t.completed_at,t.not_done_reason
      FROM crm.commercial_tasks t WHERE ${scope.tasks}
    ), events(event_id,kind,occurred_at,detail,deal_name) AS (
      SELECT 'lead:' || i.id, 'lead_received', i.created_at, i.source, d.name
      FROM deals d JOIN crm.commercial_inbox i ON i.converted_deal_id=d.id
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
      ${isDeal ? `(SELECT i.source FROM crm.commercial_inbox i WHERE i.converted_deal_id=s.id
        ORDER BY i.created_at DESC, i.id DESC LIMIT 1)` : 'NULL::text'} AS source,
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
        typeof id !== 'string' || !/^(lead|stage|task|completed|note):[1-9]\d{0,18}$/.test(id)) return null;
    const date = new Date(at);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,23) === at.slice(0,23) ? values : null;
  } catch {
    return null;
  }
}

function activityText(event) {
  const {kind,detail} = event;
  if (kind === 'lead_received') {
    return ({
      manual:'Lead cadastrado manualmente',
      form:'Lead recebido pelo formulário do site',
      email:'Lead recebido por e-mail',
      chat:'Lead recebido por conversa',
      kommo:'Lead recebido da Kommo',
    })[detail] || 'Lead recebido';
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
  const capturedOrigin = sources[rows[0].source] || null;
  return result(200,{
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
