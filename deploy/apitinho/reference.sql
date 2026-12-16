-- Private, reviewed customer facts. No CRM rows, notes, values, or contract text are exposed to the agent.
CREATE TABLE IF NOT EXISTS crm.apitinho_reference (
  fact_id text primary key,
  topic text not null,
  fact text not null check(length(fact) between 1 and 680),
  source text not null,
  fingerprint text,
  reviewed_at timestamptz not null default now()
);
CREATE TABLE IF NOT EXISTS crm.apitinho_agenda_sample (
  topic text not null,
  minutes integer not null check(minutes between 1 and 720),
  n integer not null check(n>=1),
  primary key(topic,minutes)
);
REVOKE ALL ON crm.apitinho_reference,crm.apitinho_agenda_sample FROM PUBLIC, apitinho_worker;
CREATE OR REPLACE VIEW crm.apitinho_reference_read WITH (security_barrier=true) AS
WITH reviewed AS (
 SELECT a.fact_id,a.topic,a.fact,a.source
 FROM crm.apitinho_reference a
 WHERE CASE
 WHEN a.fact_id ~ '^p[0-9]+$' THEN EXISTS (SELECT FROM crm.operation_catalog c
   WHERE 'p'||c.source_id=a.fact_id AND a.fingerprint=md5(concat_ws('|',c.name,c.description)))
 WHEN a.fact_id ~ '^v[0-9]+$' THEN EXISTS (SELECT FROM crm.operation_venues v
   WHERE 'v'||v.source_id=a.fact_id AND a.fingerprint=md5(concat_ws('|',v.name,v.city,v.state)))
 ELSE true END
), live_slots AS (
 SELECT DISTINCT e.id,r.topic,round(extract(epoch FROM e.ends_at-e.starts_at)/60)::int AS minutes
 FROM crm.operation_events e
 JOIN crm.deal_event_links l ON l.event_id=e.id
 JOIN crm.deal_proposals d ON d.id=l.proposal_id AND d.deal_id=l.deal_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.snapshot->'items')='array' THEN d.snapshot->'items' ELSE '[]'::jsonb END) item
 JOIN crm.operation_catalog c ON c.id::text=item->>'catalogId'
 JOIN reviewed r ON r.fact_id='p'||c.source_id
 WHERE e.status='completed' AND e.ends_at<=now() AND e.ends_at>e.starts_at AND e.ends_at<=e.starts_at+interval '12 hours'
), distribution AS (
 SELECT topic,minutes,count(*) n,'crm' AS origin FROM live_slots GROUP BY 1,2
 UNION ALL SELECT topic,minutes,n,'agenda' FROM crm.apitinho_agenda_sample
), frequent AS (
 SELECT topic,minutes,origin,row_number() over(partition by topic,origin order by n desc,minutes) as rn
 FROM distribution WHERE n>=5 AND minutes BETWEEN 10 AND 480
)
SELECT fact_id AS id, topic, fact, source FROM reviewed
UNION ALL
SELECT origin||'-'||topic,topic,'Referências de agenda para eventos com esse serviço: '||
  string_agg(minutes::text,' ou ' ORDER BY minutes)||' minutos no evento. Não são tempo de apresentação, regra, garantia ou limite contratado. Priorize o formato descrito no catálogo.',
  CASE WHEN origin='crm' THEN 'CRM - eventos concluídos' ELSE 'MeEventos - agenda histórica' END
FROM frequent WHERE rn<=2 AND topic IN ('dinamica','bateria','pagode','banda','experiencia','palestra','workshop','dj') GROUP BY topic,origin;
REVOKE ALL ON crm.apitinho_reference_read FROM PUBLIC;
GRANT SELECT ON crm.apitinho_reference_read TO apitinho_worker;
