-- Consulta somente para triagem. Evidência de canal não comprova CNPJ, WhatsApp ativo ou consentimento.
-- Definir no psql excluded_phone (pessoal) e commercial_phone (remetente), com DDD, com ou sem DDI 55.
-- last_seen é a última mensagem recebida no CRM ou a última atualização da conversa na Kommo.
-- has_lead indica que a conversa da Kommo aponta para um lead encontrado e não excluído.
WITH params AS (
  SELECT right(regexp_replace(:'excluded_phone', '[^0-9]', '', 'g'), 11) AS personal,
         right(regexp_replace(:'commercial_phone', '[^0-9]', '', 'g'), 11) AS sender
), raw AS (
  SELECT id, company, regexp_replace(phone, '[^0-9]', '', 'g') AS digits
  FROM brain.contacts WHERE company IS NOT NULL
), normalized AS (
  SELECT id, company, CASE
    WHEN length(digits) IN (12,13) AND digits LIKE '55%' THEN substr(digits,3)
    WHEN length(digits) IN (11,12) AND digits LIKE '0%' THEN substr(digits,2)
    ELSE digits END AS n
  FROM raw
), candidate AS (
  SELECT id, company, n
  FROM normalized CROSS JOIN params
  WHERE n ~ '^(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9[0-9]{8}$'
    AND length(personal)=11 AND length(sender)=11 AND n NOT IN (personal,sender)
), unambiguous AS (
  SELECT n,min(company) AS company_id FROM candidate GROUP BY n HAVING count(DISTINCT company)=1
), phones AS (
  SELECT s.contact_id,c.account_id,s.source_id,
    min(right(regexp_replace(v->>'value','[^0-9]','','g'),11)) AS n
  FROM crm_enrichment.crm_contact_sources s
  JOIN kommo_import.records c ON c.kind='contacts' AND c.source_id=s.source_id AND s.source='kommo'
  CROSS JOIN LATERAL jsonb_array_elements(nullif(c.payload->'custom_fields_values','null')) j
  CROSS JOIN LATERAL jsonb_array_elements(j->'values') v
  WHERE (j->>'field_code'='PHONE' OR j->>'field_id'='1984340')
    AND coalesce(c.payload->>'is_deleted','false')='false'
  GROUP BY s.contact_id,c.account_id,s.source_id
  HAVING count(DISTINCT regexp_replace(v->>'value','[^0-9]','','g'))=1
), talks AS MATERIALIZED (
  SELECT r.account_id,r.payload->>'contact_id' AS source_id,
    to_timestamp((r.payload->>'updated_at')::bigint) AS last_seen,
    l.source_id IS NOT NULL AS has_lead
  FROM kommo_import.records r
  LEFT JOIN kommo_import.records l ON l.kind='leads' AND l.account_id=r.account_id
    AND r.payload->>'entity_type'='lead' AND l.source_id=r.payload->>'entity_id'
    AND coalesce(l.payload->>'is_deleted','false')='false'
  WHERE r.kind='talks' AND r.payload->>'origin' IN ('com.amocrm.amocrmwa','waba')
), kommo AS MATERIALIZED (
  SELECT t.n,max(a.last_seen) AS last_seen,bool_or(a.has_lead) AS has_lead
  FROM candidate t JOIN phones p ON p.contact_id=t.id AND p.n=t.n
  JOIN talks a ON a.account_id=p.account_id AND a.source_id=p.source_id
  GROUP BY t.n
), inbox AS MATERIALIZED (
  SELECT right(regexp_replace(w.phone,'[^0-9]','','g'),11) AS n,max(m.sent_at) AS last_seen
  FROM crm.whatsapp_conversations w JOIN crm.whatsapp_messages m ON m.conversation_id=w.id
  CROSS JOIN params
  WHERE m.direction='inbound' AND w.chat_id NOT LIKE '%@g.us'
    AND right(regexp_replace(split_part(w.account_id,'@',1),'[^0-9]','','g'),11)=sender
  GROUP BY 1
)
SELECT '55'||u.n AS phone,u.company_id,greatest(k.last_seen,i.last_seen) AS last_seen,
       CASE WHEN k.n IS NOT NULL AND i.n IS NOT NULL THEN 'CRM+Kommo'
            WHEN i.n IS NOT NULL THEN 'CRM' ELSE 'Kommo' END AS channel,
       coalesce(k.has_lead,false) AS has_lead
FROM unambiguous u LEFT JOIN kommo k ON k.n=u.n LEFT JOIN inbox i ON i.n=u.n
WHERE k.n IS NOT NULL OR i.n IS NOT NULL
ORDER BY has_lead DESC,last_seen DESC NULLS LAST,phone;
