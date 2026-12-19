import {leadEvents,leadPresentation} from './lead-presentation.mjs';

// A phone is a lookup hint, never a license to show an unrelated conversation.
// Only attach messages by a stored WhatsApp thread or the exact account/lead in Kommo.
export const dealCardsSql = `
  SELECT d.*, l.source,l.source_ref,l.attribution,
    coalesce(CASE WHEN l.source='form' THEN nullif(l.phone,'') END,nullif(p.phone,''),l.phone,'') AS phone,
    coalesce(CASE WHEN l.source='form' THEN nullif(l.email,'') END,nullif(p.email,''),l.email,'') AS email,
    w.id AS "conversationId"
  FROM crm.deals d
  LEFT JOIN brain.contacts p ON p.id=d.contact
  LEFT JOIN LATERAL (
    SELECT source,source_ref,attribution,email,phone FROM crm.commercial_inbox
    WHERE converted_deal_id=d.id ORDER BY (source='form') DESC,created_at DESC,id DESC LIMIT 1
  ) l ON true
  LEFT JOIN crm.whatsapp_conversations w ON l.source='whatsapp' AND w.id::text=l.source_ref
    AND w.chat_id NOT LIKE 'group:%' AND (w.contact_id IS NULL OR w.contact_id=d.contact)
  WHERE NOT EXISTS (SELECT FROM crm.deal_archives a WHERE a.deal_id=d.id)
  ORDER BY d.id DESC`;

// Lock against simultaneous moves. Retrying the request keeps the original audit row.
export const archiveDealSql = `
  WITH candidate AS (
    SELECT id,stage FROM crm.deals WHERE id=$1 FOR UPDATE
  ), archived AS (
    INSERT INTO crm.deal_archives(deal_id,stage,archived_by)
    SELECT id,stage,$2 FROM candidate ON CONFLICT (deal_id) DO NOTHING
  )
  SELECT id FROM candidate`;

export function dealCard(row) {
  const {attribution,source_ref,...deal}=row;
  return {...deal,...leadPresentation(row)};
}

export async function inboxCards(query,rows) {
  if (!rows.length) return [];
  const ids=rows.map((row,pos)=>({
    pos,thread:row.source==='whatsapp'?row.source_ref:null,phone:row.phone,email:row.email,
    account:row.source==='kommo' && /^[0-9]{1,18}:/.test(row.source_ref)?row.source_ref.split(':')[0]:null,
    external:row.attribution?.kommo_lead_id,deal:row.converted_deal_id
  }));
  const {rows:details}=await query(`
    WITH batch AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS b(pos int,thread text,phone text,email text,account text,external text,deal int)
    )
    SELECT b.pos,w.id AS "conversationId",coalesce(nullif(w.phone,''),p.phone) AS phone,p.email,p.name,
      COALESCE(messages.items,remote.items,'[]'::jsonb) AS messages
    FROM batch b
    LEFT JOIN crm.whatsapp_conversations w ON w.id::text=b.thread AND w.chat_id NOT LIKE 'group:%'
    LEFT JOIN crm.deals d ON d.id=b.deal
    LEFT JOIN LATERAL (
      SELECT min(contact_id) AS id FROM brain.contact_identities
      WHERE (kind='phone' AND key=brain.phone_key(b.phone)) OR (kind='email' AND key=lower(trim(b.email)))
      HAVING count(DISTINCT contact_id)=1
        AND (nullif(trim(b.email),'') IS NULL OR bool_or(kind='email'))
        AND (nullif(trim(b.phone),'') IS NULL OR bool_or(kind='phone'))
    ) matched ON true
    LEFT JOIN brain.contacts p ON p.id=coalesce(d.contact,w.contact_id,matched.id)
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m."occurredAt" DESC) items FROM (
        SELECT 'wa:'||id AS id,'whatsapp' AS type,sent_at AS "occurredAt",
          CASE WHEN direction='inbound' THEN 'Recebida' ELSE 'Enviada' END || ' · ' ||
          coalesce(nullif(left(text,240),''),CASE kind WHEN 'audio' THEN 'Áudio' WHEN 'document' THEN 'Documento' ELSE 'Mensagem' END) AS text
        FROM crm.whatsapp_messages WHERE conversation_id=w.id ORDER BY sent_at DESC,id DESC LIMIT 5
      ) m
    ) messages ON w.id IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m."occurredAt" DESC) items FROM (
        SELECT 'kommo:'||e.source_id AS id,'kommo_message' AS type,
          to_timestamp((e.payload->>'created_at')::bigint) AS "occurredAt",
          CASE e.payload->>'type' WHEN 'incoming_chat_message' THEN 'Mensagem recebida' ELSE 'Mensagem enviada' END ||
          CASE WHEN lower(e.payload#>>'{value_after,0,message,origin}') IN ('waba','com.amocrm.amocrmwa','whatsapp')
            THEN ' no WhatsApp' ELSE '' END || ' · Kommo' AS text
        FROM kommo_import.records e WHERE e.account_id=b.account::bigint AND e.kind='events'
          AND e.payload->>'entity_type'='lead' AND e.payload->>'entity_id'=b.external
          AND e.payload->>'type' IN ('incoming_chat_message','outgoing_chat_message')
          AND e.payload->>'created_at' ~ '^[1-9][0-9]{8,9}$'
        ORDER BY "occurredAt" DESC,e.source_id DESC LIMIT 5
      ) m
    ) remote ON b.external IS NOT NULL AND b.account IS NOT NULL
  `,[JSON.stringify(ids)]);
  const indexed = new Map(details.map(d=>[d.pos,d]));
  return rows.map((row,pos)=>{
    const extra=indexed.get(pos) || {};
    const {attribution,...safe}=row;
    return {...safe, ...leadPresentation(row),
      phone:row.phone || extra.phone || '',email:row.email || extra.email || '',
      contact_name:row.contact_name || extra.name || '',conversationId:extra.conversationId || null,
      history:[...extra.messages||[],...leadEvents(row)].sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt))};
  });
}
