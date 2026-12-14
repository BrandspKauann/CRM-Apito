// The Kommo unsorted list usually contains only IDs. Resolve them in the same
// account and never use the integration's source_name or metadata.to as a caller.
const text = (value,max=160) => typeof value==='string'
  ? value.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max) : '';
const id = value => /^[1-9]\d{0,18}$/.test(String(value ?? '')) ? String(value) : '';
const list = value => Array.isArray(value) ? value : [];
const first = rows => list(rows).find(item=>item?.is_main===true) ?? (rows?.length===1 ? rows[0] : null);
const embedded = row => Array.isArray(row?._embedded) ? row._embedded[0] : row?._embedded;
const compact = obj => Object.fromEntries(Object.entries(obj).filter(([,v])=>v!=null && v!=='' && v!==false));
const label = value => text(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const originNames = {whatsapp:'WhatsApp',chat:'Chat',instagram:'Instagram',facebook:'Facebook',email:'E-mail',phone:'Telefone',form:'Formulário'};
const clickKeys = ['gclid','gbraid','wbraid','msclkid','fbclid'];
const utmKeys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
const validEmail = value => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value) && value.length<=254;
function phone(value) {
  const raw=text(value,61);
  if (raw.length>60 || !/^\+?[\d\s.()\[\]-]+$/.test(raw)) return '';
  const digits=raw.replace(/\D/g,'').replace(/^00/,'');
  return /^[1-9]\d{7,14}$/.test(digits) && !/(\d)\1{7}$/.test(digits) ? raw : '';
}
function values(rows,keys) {
  const fields=rows.flatMap(row=>list(row?.custom_fields_values));
  return keys.flatMap(key=>fields.filter(f=>label(f?.field_code)===key || label(f?.field_name)===key)
    .flatMap(field=>list(field.values).map(item=>text(item?.value,512))).filter(Boolean));
}
function channelFor(lead, linked, source, talk) {
  const signals=[lead.metadata?.service,lead.metadata?.origin,talk?.origin,source?.name,lead.source_name,linked?.source_name];
  for (const candidate of signals) {
    const key=label(candidate);
    if (/(^|_)(?:whatsapp|whats_app|waba|amocrmwa|wa_me)(?:_|$)/.test(key)) return 'whatsapp';
    if (/(^|_)instagram(?:_|$)/.test(key)) return 'instagram';
    if (/(^|_)facebook(?:_|$)/.test(key)) return 'facebook';
  }
  return ({chats:'chat',sip:'phone',mail:'email',forms:'form'})[lead.category] || '';
}
function tracking(lead,linked,channel) {
  const rows=[linked,lead,lead.metadata,lead.metadata?.origin].filter(Boolean);
  const track={};
  const urls=[...values(rows,['ga_utm','url','referer','referrer','landing_page']),...rows.flatMap(r=>[r.url,r.ref,r.referer,r.referrer])];
  for (const key of [...utmKeys,...clickKeys,'meta_source']) {
    const raw=values(rows,[key])[0] || rows.map(row=>text(row[key])).find(Boolean);
    if (raw) track[key]=text(raw);
  }
  for (const raw of urls) {
    if (typeof raw!=='string' || !/(?:utm_|[a-z]+clid=|[gw]braid=)/i.test(raw)) continue;
    const params=new URLSearchParams(raw.slice(raw.indexOf('?')+1).split('#')[0].slice(0,4096));
    for (const [name,value] of params) {
      const key=name.toLowerCase();
      if ([...utmKeys,...clickKeys].includes(key) && !track[key]) track[key]=text(value);
    }
  }
  for (const key of clickKeys) if (!/^[\w.-]{3,160}$/.test(track[key] || '')) delete track[key];
  const clicks=clickKeys.filter(key=>track[key]);
  const source=label(track.utm_source), medium=label(track.utm_medium);
  const paidMedium=/^(cpc|ppc|paid|paid_search|paid_social|paidsearch|paidsocial|ads|trafego_pago)$/.test(medium);
  const google=track.gclid || track.gbraid || track.wbraid || [source,medium].some(v=>/^google_?ads$/.test(v)) ||
    (source==='google' && paidMedium);
  const meta=track.meta_source || [source,medium].some(v=>/^(meta|facebook|instagram)_?ads$/.test(v)) ||
    (paidMedium && ['meta','facebook','instagram','fb','ig'].includes(source));
  const paid=google ? 'Google Ads' : meta ? 'Meta Ads' : track.msclkid ? 'Microsoft Advertising' : '';
  const declared=text(values(rows,['como_chegou_para_negociacao'])[0]);
  const known = /^(google|google ads|facebook business|instagram|facebook|linkedin|youtube|indicação|site|whatsapp|meta ads|e-mail)$/i.test(declared) ? declared : '';
  const name=paid || track.utm_source || (paidMedium ? 'Tráfego pago' : known || originNames[channel]);
  return compact({
    ...track, source:name, medium:track.utm_medium || (paid ? 'Anúncio' : ''), campaign:track.utm_campaign,
    channel, click_signals:clicks.length ? clicks : null, paid:Boolean(paid || paidMedium)
  });
}
function identity(lead,accountId=lead?.account_id) {
  const account=id(accountId);
  if (!account || !lead || (lead.account_id!=null && id(lead.account_id)!==account)) return null;
  const uid=text(lead.uid,201);
  const direct=lead.uid==null;
  const linked=direct ? lead : first(embedded(lead)?.leads);
  const leadId=id(linked?.id);
  if (direct ? !leadId : !uid || uid.length>200 || /[\s:]/.test(uid)) return null;
  const person=first(embedded(lead)?.contacts);
  return {account,source_ref:account+':'+(direct?'lead:'+leadId:uid),leadId,contactId:id(person?.id),linked,person};
}
function dateOf(lead) {
  const value=lead.created_at ?? lead.metadata?.received_at;
  return /^[1-9]\d{8,9}$/.test(String(value)) ? new Date(Number(value)*1000).toISOString() : '';
}
export function kommoLead(lead,{contact,linkedLead,source,talk}={}) {
  const info=identity(lead);
  if (!info) return null;
  const valid=row=>row && (row.account_id==null || id(row.account_id)===info.account);
  const linked=valid(linkedLead) && info.leadId && id(linkedLead.id)===info.leadId ? linkedLead : info.linked;
  const person=info.person ?? first(embedded(linked)?.contacts);
  const contactId=id(person?.id);
  const customer=valid(contact) && contactId && id(contact.id)===contactId ? contact : person;
  const reference=source || embedded(linked)?.source;
  const channel=channelFor(lead,linked,reference,talk);
  const meta=lead.metadata;
  const mail=channel==='email' ? meta?.from : null;
  const name=text(customer?.name,200) || text(person?.name,200) ||
    text([text(customer?.first_name),text(customer?.last_name)].filter(Boolean).join(' '),200) ||
    text(meta?.client?.name,200) || text(mail?.name,200);
  const email=[...values([customer,person,linked],['email','e_mail']),text(mail?.email),text(mail)]
    .find(validEmail) || '';
  const phoneValue=[...values([customer,person,linked],['phone','telefone','celular','whatsapp','telefone_n8n']),
    channel==='phone' ? meta?.from : '',channel==='whatsapp' && /^\+?\d+@s\.whatsapp\.net$/.test(meta?.from) ? meta.from.split('@')[0] : '']
    .map(phone).find(Boolean) || '';
  const attribution=compact({...tracking(lead,linked,channel),kommo_contact_id:contactId,kommo_lead_id:info.leadId,
    closed:[142,143].includes(Number(linked?.status_id)),
    kommo_ref:lead.uid ? info.source_ref : '',
    received_at:dateOf(lead) || dateOf(linked || {})});
  const title=text(linked?.name,200) || text(meta?.subject,200) || name || originNames[channel] || 'Entrada da Kommo';
  const notes=[...new Set([originNames[channel],attribution.source,attribution.campaign].filter(Boolean))].join(' · ');
  return {source_ref:info.source_ref,title,contact_name:name,phone:phoneValue,email,notes,
    kommo_contact_id:contactId,kommo_lead_id:info.leadId,attribution};
}

function runner(db) {
  return typeof db==='function' ? db : db.query.bind(db);
}
function entries(accountId,leads) {
  const rows=new Map();
  for (const item of leads) {
    const info=identity(item,accountId);
    if (!info) throw new TypeError('Entrada da Kommo sem identificador ou de outra conta.');
    rows.set(info.source_ref,{...item,account_id:info.account});
  }
  return rows;
}

// Two set-based reads instead of one HTTP call per lead. A historical crosswalk is only
// safe when both the account and the matched Brain contact are unambiguous.
async function resolved(db,accountId,inputs,talks=new Map()) {
  const rows=entries(accountId,inputs);
  if (!rows.size) return [];
  const query=runner(db);
  const ids=[...rows.values()].map(row=>identity(row).leadId).filter(Boolean);
  const linked=new Map((await query("SELECT source_id,payload FROM kommo_import.records WHERE account_id=$1 AND kind='leads' AND source_id=ANY($2::text[])",
    [accountId,[...new Set(ids)]])).rows.map(row=>[row.source_id,row.payload]));
  const contacts=new Set();
  for (const item of rows.values()) {
    const info=identity(item);
    const contactId=info.contactId || id(first(embedded(linked.get(info.leadId))?.contacts)?.id);
    if (contactId) contacts.add(contactId);
  }
  const people=new Map((await query(`
    WITH requested AS (SELECT unnest($2::text[]) AS source_id), matched AS (
      SELECT m.source_id,min(m.contact_id) AS contact_id
      FROM crm_enrichment.crm_contact_sources m JOIN requested USING(source_id)
      WHERE m.source='kommo'
      GROUP BY m.source_id HAVING count(DISTINCT m.contact_id)=1
    )
    SELECT r.source_id,r.payload,b.phone,b.email,b.name FROM requested q
    JOIN kommo_import.records r ON r.account_id=$1 AND r.kind='contacts' AND r.source_id=q.source_id
    LEFT JOIN matched m ON m.source_id=r.source_id
    LEFT JOIN brain.contacts b ON b.id=m.contact_id AND NOT EXISTS (
      SELECT 1 FROM kommo_import.records other WHERE other.kind='contacts' AND other.source_id=r.source_id
        AND other.account_id<>r.account_id)
  `,[accountId,[...contacts]])).rows.map(row=>[row.source_id,row]));
  return [...rows.values()].map(item=>{
    const info=identity(item);
    const deal=linked.get(info.leadId);
    const person=people.get(info.contactId || id(first(embedded(deal)?.contacts)?.id));
    const row=kommoLead(item,{linkedLead:deal,contact:person?.payload,talk:talks.get(info.leadId)});
    if (person) {
      if (!row.contact_name) row.contact_name=text(person.name,200);
      if (!row.phone) row.phone=phone(person.phone);
      if (!row.email && validEmail(text(person.email,254))) row.email=text(person.email,254);
    }
    return row;
  });
}
export async function enrichKommo(db,accountId,lead) {
  return (await resolved(db,accountId,[lead]))[0];
}
export async function enrichKommoBatch(db,accountId,leads) {
  const byId=new Map((await resolved(db,accountId,leads)).map(row=>[row.source_ref,row]));
  return leads.map(row=>byId.get(identity(row,accountId).source_ref));
}

async function saveRows(db,accountId,items,author) {
  const query=runner(db);
  const rows=new Map();
  for (const row of items) {
    // Unsorted and accepted forms of the same Kommo lead must share a single inbox row.
    const key=row.kommo_lead_id || row.source_ref;
    if (!rows.has(key) || !row.source_ref.startsWith(accountId+':lead:')) rows.set(key,row);
  }
  if (!rows.size) return {scanned:0,added:0,updated:0};
  // The caller opens the transaction. Serialise acquisition with the manual CRM refresh.
  await query("SELECT pg_advisory_xact_lock(hashtext('kommo-inbox'),hashtext($1::text))",[String(accountId)]);
  const {rows:[outcome]}=await query(`
    WITH batch AS MATERIALIZED (
      SELECT x.*,brain.phone_key(x.phone) AS phone_key,(attribution->>'received_at')::timestamptz AS received
      FROM jsonb_to_recordset($1::jsonb) x(source_ref text,title text,contact_name text,email text,phone text,
        notes text,attribution jsonb,kommo_lead_id text)
    ), matches AS MATERIALIZED (
      SELECT b.source_ref,i.id,row_number() OVER (PARTITION BY b.source_ref ORDER BY
        (i.source='kommo' AND i.source_ref=b.source_ref) DESC,i.id) AS rank
      FROM batch b JOIN crm.commercial_inbox i ON
        (i.source='kommo' AND i.source_ref=b.source_ref) OR
        (i.source IN ('kommo','whatsapp') AND i.attribution->>'kommo_ref'=b.source_ref) OR
        (b.kommo_lead_id<>'' AND i.attribution->>'kommo_lead_id'=b.kommo_lead_id AND (
          (i.source='kommo' AND split_part(i.source_ref,':',1)=$2) OR
          (i.source='whatsapp' AND split_part(i.attribution->>'kommo_ref',':',1)=$2)))
    ), native AS MATERIALIZED (
      SELECT b.source_ref,i.id,count(*) OVER(PARTITION BY b.source_ref) AS candidates,
        count(*) OVER(PARTITION BY i.id) AS claimants
      FROM batch b JOIN crm.commercial_inbox i ON i.source='whatsapp'
        AND i.created_at BETWEEN b.received-interval '2 hours' AND b.received+interval '2 hours'
        AND brain.phone_key(i.phone)=b.phone_key
      WHERE b.attribution->>'channel'='whatsapp' AND b.phone_key IS NOT NULL
        AND NOT (i.attribution ? 'kommo_ref') AND NOT (i.attribution ? 'kommo_lead_id')
        AND (i.email='' OR b.email='' OR lower(i.email)=lower(b.email))
        AND NOT EXISTS (SELECT FROM matches m WHERE m.source_ref=b.source_ref)
        AND (SELECT count(DISTINCT contact_id) FROM brain.contact_identities
          WHERE kind='phone' AND key=b.phone_key)<=1
    ), targets AS (
      SELECT source_ref,id FROM matches WHERE rank=1
      UNION ALL SELECT source_ref,id FROM native WHERE candidates=1 AND claimants=1
    ), enriched AS (
      SELECT i.id,coalesce(nullif(i.email,''),b.email) AS email,coalesce(nullif(i.phone,''),b.phone) AS phone,
        coalesce(nullif(i.contact_name,''),b.contact_name) AS contact_name,
        CASE WHEN i.source='kommo' AND i.status='new' AND (i.title IN ('Entrada da Kommo','Chat','WhatsApp','E-mail')
          OR (i.contact_name='' AND i.title=(SELECT payload->>'source_name' FROM kommo_import.records
            WHERE account_id=$2::text::bigint AND kind='unsorted' AND source_id=split_part(b.source_ref,':',2))))
          THEN b.title ELSE i.title END AS title,
        coalesce(nullif(i.notes,''),b.notes) AS notes,
        CASE WHEN i.source='whatsapp' THEN
          CASE WHEN i.attribution ?| ARRAY['utm_source','source','click_signals','referrer_host']
            THEN jsonb_strip_nulls(jsonb_build_object('kommo_contact_id',b.attribution->>'kommo_contact_id',
              'kommo_lead_id',b.attribution->>'kommo_lead_id','kommo_attribution',b.attribution))
            ELSE (b.attribution - 'channel') || jsonb_build_object('kommo_attribution',b.attribution) END || jsonb_build_object('kommo_ref',b.source_ref) || i.attribution
        ELSE
          b.attribution || i.attribution || CASE
            WHEN i.attribution->>'source' IN ('Chat','WhatsApp','Formulário','E-mail','Telefone','Instagram')
              AND (b.attribution ? 'utm_source' OR b.attribution ? 'paid' OR i.attribution->>'channel'='chat')
            THEN b.attribution - ARRAY['received_at','kommo_contact_id','kommo_lead_id'] ELSE '{}'::jsonb END
        END AS attribution
      FROM targets t JOIN batch b USING(source_ref) JOIN crm.commercial_inbox i ON i.id=t.id
    ), upgraded AS (
      UPDATE crm.commercial_inbox i SET (email,phone,contact_name,title,notes,attribution)=
        (e.email,e.phone,e.contact_name,e.title,e.notes,e.attribution)
      FROM enriched e WHERE i.id=e.id AND
        (i.email,i.phone,i.contact_name,i.title,i.notes,i.attribution) IS DISTINCT FROM
        (e.email,e.phone,e.contact_name,e.title,e.notes,e.attribution)
      RETURNING i.id
    ), pending AS (
      SELECT b.*,
        CASE WHEN b.attribution->>'closed'='true' THEN 'Encerrado na Kommo'
          WHEN b.attribution->>'channel'='whatsapp' AND NOT (b.attribution ?| ARRAY['paid','utm_source','utm_campaign'])
            AND EXISTS (SELECT FROM crm.whatsapp_conversations w JOIN crm.whatsapp_outbox o ON o.conversation_id=w.id
              WHERE o.status='accepted' AND o.author='Apito de Mestre / comunicado'
                AND o.created_at BETWEEN b.received-interval '72 hours' AND b.received
                AND brain.phone_key(w.phone)=b.phone_key)
          THEN 'Conversa após comunicado' END AS archive_reason
      FROM batch b WHERE NOT EXISTS(SELECT FROM targets t WHERE t.source_ref=b.source_ref)
        AND b.received IS NOT NULL AND b.received<=now()+interval '5 minutes'
    ), inserted AS (
      INSERT INTO crm.commercial_inbox
        (source,source_ref,title,contact_name,email,phone,notes,attribution,created_at,created_by,status)
      SELECT 'kommo',b.source_ref,b.title,b.contact_name,b.email,b.phone,
        concat_ws(' · ',nullif(b.notes,''),b.archive_reason),b.attribution,b.received,$3,
        CASE WHEN b.archive_reason IS NULL THEN 'new' ELSE 'archived' END FROM pending b
      ORDER BY b.received,b.source_ref
      ON CONFLICT (source,source_ref) DO NOTHING RETURNING id
    )
    SELECT (SELECT count(*)::int FROM inserted) AS added,(SELECT count(*)::int FROM upgraded) AS updated
  `,[JSON.stringify([...rows.values()]),String(accountId),author]);
  return {scanned:rows.size,...outcome};
}

export async function syncKommoInbox(db,accountId,leads,author='Kommo') {
  return saveRows(db,accountId,await resolved(db,accountId,leads),author);
}

// Never create a new entry for every chat message. Require an inbound WhatsApp event
// attached to the lead around its creation. No phone-based or generic chat inference.
export async function backfillKommoInbox(db,accountId,{days=30,author='Kommo'}={}) {
  if (!id(accountId) || !Number.isInteger(days) || days<1 || days>365) throw RangeError('Período da Kommo inválido.');
  const {rows}=await runner(db)(`
    WITH deals AS MATERIALIZED (
      SELECT account_id,source_id,payload,(payload->>'created_at')::bigint AS created
      FROM kommo_import.records
      WHERE account_id=$1 AND kind='leads' AND coalesce(payload->>'is_deleted','false')<>'true'
        AND CASE WHEN payload->>'created_at' ~ '^[1-9][0-9]{8,9}$' THEN
          (payload->>'created_at')::bigint BETWEEN extract(epoch FROM now())-$2::int*86400
          AND extract(epoch FROM now())+300 END
    )
    SELECT d.payload,msg.origin FROM deals d JOIN LATERAL (
      SELECT e.payload#>>'{value_after,0,message,origin}' AS origin
      FROM kommo_import.records e WHERE e.account_id=d.account_id AND e.kind='events'
        AND e.payload->>'entity_type'='lead' AND e.payload->>'entity_id'=d.source_id
        AND e.payload->>'type'='incoming_chat_message'
        AND CASE WHEN e.payload->>'created_at' ~ '^[1-9][0-9]{8,9}$'
          THEN (e.payload->>'created_at')::bigint BETWEEN d.created-3600 AND d.created+86400 END
      ORDER BY (e.payload->>'created_at')::bigint,e.source_id LIMIT 1
    ) msg ON lower(msg.origin) IN ('waba','com.amocrm.amocrmwa','whatsapp')
  `,[accountId,days]);
  const talks=new Map(rows.map(row=>[String(row.payload.id),{origin:row.origin}]));
  const leads=await resolved(db,accountId,rows.map(row=>row.payload),talks);
  return saveRows(db,accountId,leads.filter(row=>row.attribution.channel==='whatsapp'),author);
}
