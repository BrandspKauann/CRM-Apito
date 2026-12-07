import { portfolioHistorySql, segmentHistorySql } from './commercial-history.mjs';
import { query, transaction } from './db.mjs';

const localEvents = `
  SELECT d.contact AS contact_id, 'CRM Apito' AS origin, d.id::text AS reference, e.kind,
    to_char(h.occurred_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day
  FROM deals d LEFT JOIN deal_stage_history h ON h.deal_id=d.id
  CROSS JOIN LATERAL (VALUES
    (CASE WHEN h.created OR h.id IS NULL THEN 'created' END),
    (CASE coalesce(h.stage,d.stage) WHEN 'Ganho' THEN 'won' WHEN 'Clientes' THEN 'won'
       WHEN 'Perdido' THEN 'lost' WHEN 'Orçamento aprovado' THEN 'approved' END)
  ) e(kind) WHERE d.contact IS NOT NULL AND e.kind IS NOT NULL`;

// Keep saved lists available on installations where the application role cannot create tables.
const listMarker = 'crm-apito/contact-segment/v1';
const legacyListObjects = `FROM pg_largeobject_metadata m JOIN pg_description d ON d.objoid=m.oid
  AND d.classoid='pg_largeobject'::regclass AND d.objsubid=0
  WHERE m.lomowner=current_user::regrole AND d.description=$1`;
const storedLists = `SELECT 'lo-' || m.oid AS id,
  convert_from(lo_get(m.oid),'UTF8')::jsonb AS data ${legacyListObjects}`;
const segmentLock = execute => execute("SELECT pg_advisory_xact_lock(hashtext('crm-apito/contact-segments'))");
const legacyList = ({id,data}) => ({id,name:data.name,criteria:data.criteria});
const tableLists = 'SELECT id,name,criteria FROM crm.contact_segments';
const sortLists = lists => lists.sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));

export function validContactSegmentId(value) {
  if (typeof value !== 'string' && !Number.isInteger(value)) return false;
  const match = /^(lo-)?([1-9]\d{0,9})$/.exec(String(value));
  return Boolean(match && Number(match[2]) <= (match[1] ? 4294967295 : 2147483647));
}

async function loadLists(execute, hasTable) {
  const sql = hasTable ? storedLists + `
    UNION ALL SELECT NULL::text, to_jsonb(segment)
    FROM (${tableLists}) segment` : storedLists;
  const {rows} = await execute(sql,[listMarker]);
  return sortLists(rows.map(row => row.id === null ? row.data : legacyList(row)));
}

export async function listContactSegments(execute = query) {
  const {rows:[{available,objects}]} = await execute(`
    SELECT to_regclass('crm.contact_segments') IS NOT NULL AS available,
      coalesce(jsonb_agg(objects),'[]'::jsonb) AS objects
    FROM (${storedLists}) objects`,[listMarker]);
  const lists = objects.map(legacyList);
  if (available) lists.push(...(await execute(tableLists)).rows);
  return sortLists(lists);
}

// Resolve a saved audience definition by ID without loading its contacts or history.
export async function getContactSegment(id, execute = query) {
  if (!validContactSegmentId(id)) return null;
  const key = String(id);
  if (key.startsWith('lo-')) {
    const {rows:[row]} = await execute(storedLists+' AND m.oid=$2::oid',[listMarker,key.slice(3)]);
    return row ? legacyList(row) : null;
  }
  const {rows:[schema]} = await execute("SELECT to_regclass('crm.contact_segments') IS NOT NULL AS available");
  if (!schema.available) return null;
  const {rows:[row]} = await execute('SELECT id,name,criteria FROM crm.contact_segments WHERE id=$1',[key]);
  return row || null;
}

export async function deleteContactSegment(id) {
  if (!validContactSegmentId(id)) return {deleted:false};
  return transaction(async client => {
    const execute = client.query.bind(client);
    // Serialize deletion with changes to automations that can reference the list.
    await execute("SELECT pg_advisory_xact_lock(hashtext('crm-apito/automation-flow-transition'))");
    await segmentLock(execute);
    const key = String(id);
    if (!await getContactSegment(key,execute)) return {deleted:false};
    const {rows:[schema]} = await execute("SELECT to_regclass('crm.automation_flows') IS NOT NULL AS available");
    if (schema.available) {
      const {rows:[flow]} = await execute(`
        SELECT name FROM crm.automation_flows
        WHERE status <> 'deleted'
          AND (trigger->>'segmentId'=$1 OR EXISTS (
            SELECT FROM jsonb_array_elements(steps) AS step WHERE step->'config'->>'segmentId'=$1
          ))
        ORDER BY id LIMIT 1`,[key]);
      if (flow) return {deleted:false, dependency:flow.name};
    }
    const removed = key.startsWith('lo-')
      ? await execute('SELECT lo_unlink(m.oid) '+legacyListObjects+' AND m.oid=$2::oid',[listMarker,key.slice(3)])
      : await execute('DELETE FROM crm.contact_segments WHERE id=$1 RETURNING id',[key]);
    return {deleted:removed.rowCount>0};
  });
}

export async function segmentData(portfolio = false) {
  const {rows:[schema]} = await query(`SELECT to_regclass('crm.contact_segments') IS NOT NULL AS lists,
    to_regclass('crm.deal_stage_history') IS NOT NULL AS history,
    to_regclass('crm_enrichment.meeventos_crosswalk') IS NOT NULL
      AND to_regclass('kommo_import.records') IS NOT NULL
      AND to_regclass('crm_enrichment.crm_contact_sources') IS NOT NULL AS sources,
    to_regclass('address_book.fields') IS NOT NULL AND EXISTS (
      SELECT FROM information_schema.columns WHERE table_schema='brain' AND table_name='contacts'
        AND column_name='address_book_id') AS titles`);
  const lists = portfolio ? [] : loadLists(query,schema.lists);
  const historySource = schema.history ? localEvents : localEvents.replace(
    'LEFT JOIN deal_stage_history h ON h.deal_id=d.id',
    'CROSS JOIN (SELECT NULL::bigint AS id,NULL::boolean AS created,NULL::text AS stage,NULL::timestamptz AS occurred_at) h');
  const local = portfolio ? (schema.history ? query(`
    SELECT DISTINCT d.contact AS contact_id,d.company AS company_id,'CRM Apito' AS origin,d.id::text AS reference,
      CASE h.stage WHEN 'Ganho' THEN 'won' WHEN 'Clientes' THEN 'won' WHEN 'Perdido' THEN 'lost'
        WHEN 'Finalizado sem desfecho' THEN 'closed' WHEN 'Orçamento aprovado' THEN 'approved' ELSE 'stage' END AS kind,
      to_char(h.occurred_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day
    FROM deals d JOIN deal_stage_history h ON h.deal_id=d.id
    WHERE (h.occurred_at AT TIME ZONE 'America/Sao_Paulo')::date <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date`) : {rows:[]}) : query(historySource);
  const imported = schema.sources ? transaction(async client => {
    await client.query("SET LOCAL statement_timeout='25s'; SET LOCAL jit=off");
    return client.query(portfolio ? portfolioHistorySql : segmentHistorySql);
  }) : {rows:[]};
  const titles = !portfolio && schema.titles ? query(`
    SELECT c.id AS contact_id, min(t.title) AS job_title
    FROM address_book.fields f JOIN brain.contacts c ON c.address_book_id=f.contact_id
    CROSS JOIN LATERAL (VALUES (nullif(btrim(coalesce(nullif(btrim(f.value),''),f.raw_value)),''))) t(title)
    WHERE upper(f.name)='TITLE' AND t.title IS NOT NULL
    GROUP BY c.id HAVING count(DISTINCT lower(t.title))=1`) : {rows:[]};
  const [saved,localHistory,importedHistory,jobTitles] = await Promise.all([lists,local,imported,titles]);
  return {lists:saved,events:[...localHistory.rows,...importedHistory.rows],...(!portfolio && {titles:jobTitles.rows})};
}

export function validSegment(body) {
  const c = body?.criteria;
  if (typeof body?.name !== 'string' || !body.name.trim() || body.name.length > 100 || !c) return false;
  if (Array.isArray(c.groups)) return ['any','all'].includes(c.mode) && c.groups.length>0 && c.groups.length<=30 &&
    c.groups.every(group=>group && !('groups' in Object(group)) && validSegment({name:body.name,criteria:group}));
  const validDate = value => {
    if (value === '') return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value+'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().startsWith(value);
  };
  return ['', 'created','won','lost','approved','event'].includes(c.kind) &&
    ['', 'Kommo','MeEventos','CRM Apito'].includes(c.origin) &&
    ['', 'email','phone','both','company'].includes(c.profile) &&
    validDate(c.from) && validDate(c.to) && (!c.from || !c.to || c.from <= c.to);
}

export async function saveSegment(body) {
  return transaction(async client => {
    const execute = client.query.bind(client);
    await segmentLock(execute);
    const name=body.name.trim();
    const {rows:[schema]}=await execute("SELECT to_regclass('crm.contact_segments') IS NOT NULL AS available");
    const lists=await loadLists(execute,schema.available);
    if (lists.some(list=>list.name===name)) throw Object.assign(Error('Lista já existente.'),{code:'23505'});
    if (schema.available) return (await execute(
      'INSERT INTO crm.contact_segments(name,criteria) VALUES($1,$2) RETURNING id,name,criteria',
      [name,body.criteria])).rows[0];
    const {rows:[row]}=await execute("SELECT lo_from_bytea(0,$1::bytea) AS oid",
      [Buffer.from(JSON.stringify({name,criteria:body.criteria}))]);
    const oid=Number(row.oid);
    if (!Number.isSafeInteger(oid) || oid<1 || oid>4294967295) throw Error('OID inválido');
    await execute(`COMMENT ON LARGE OBJECT ${oid} IS '${listMarker}'`);
    return {id:'lo-'+oid,name,criteria:body.criteria};
  });
}
