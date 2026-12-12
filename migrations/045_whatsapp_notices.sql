-- Run inside a transaction. The operator owns this private schema.
CREATE SCHEMA wa_notices;
REVOKE ALL ON SCHEMA wa_notices FROM PUBLIC;

CREATE FUNCTION wa_notices.mobile(raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT '55'||right(n,11)
  FROM (SELECT regexp_replace(raw,'[^0-9]','','g') n) d
  WHERE n ~ '^(55|0)?(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9[0-9]{8}$'
$$;

CREATE TABLE wa_notices.campaign (
  id text PRIMARY KEY,
  sender text NOT NULL CHECK(sender=wa_notices.mobile(sender) AND wa_notices.mobile(sender) IS NOT NULL),
  body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
  phase text NOT NULL DEFAULT 'draft' CHECK(phase IN ('draft','pilot','paused','running','finished')),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  CHECK(phase NOT IN ('pilot','running') OR activated_at IS NOT NULL)
);

CREATE TABLE wa_notices.audience (
  campaign text REFERENCES wa_notices.campaign NOT NULL,
  phone text NOT NULL CHECK(wa_notices.mobile(phone) IS NOT NULL AND phone=wa_notices.mobile(phone)),
  company_id integer NOT NULL,
  request_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  evidence text CHECK(length(btrim(evidence)) > 0),
  queued_at timestamptz,
  PRIMARY KEY(campaign,phone)
);
CREATE TABLE wa_notices.excluded(phone text PRIMARY KEY CHECK(phone ~ '^55[0-9]{11}$'));

-- Historical matches are reviewed separately. A matched phone is never an opt-in.
CREATE TABLE wa_notices.channel_history (
  phone text PRIMARY KEY CHECK(wa_notices.mobile(phone) IS NOT NULL AND phone=wa_notices.mobile(phone)),
  company_id integer NOT NULL,
  source text NOT NULL,
  last_activity timestamptz NOT NULL
);
CREATE VIEW wa_notices.matches AS
WITH companies AS (
  SELECT wa_notices.mobile(b.phone) phone, min(c.id) company_id
    FROM brain.contacts b JOIN brain.companies c ON b.company=c.id
   WHERE btrim(c.name)<>''
   GROUP BY 1 HAVING count(DISTINCT c.id)=1
)
SELECT c.phone,c.company_id,w.id conversation_id,s.sender AS account_id,
       greatest(max(m.sent_at),h.last_activity) AS last_activity
FROM companies c
CROSS JOIN (SELECT DISTINCT sender FROM wa_notices.campaign) s
LEFT JOIN wa_notices.channel_history h ON h.company_id=c.company_id AND h.phone=c.phone
LEFT JOIN crm.whatsapp_conversations w ON w.account_id=s.sender AND w.chat_id=c.phone||'@s.whatsapp.net'
LEFT JOIN crm.whatsapp_messages m ON m.conversation_id=w.id AND m.direction='inbound'
WHERE s.sender<>c.phone AND (w.id IS NULL OR w.phone=c.phone)
  AND (w.company_id IS NULL OR w.company_id=c.company_id)
GROUP BY c.phone,c.company_id,w.id,s.sender,h.last_activity
HAVING max(m.sent_at) IS NOT NULL OR h.last_activity IS NOT NULL;

CREATE VIEW wa_notices.progress AS
SELECT a.campaign,a.phone,a.company_id,a.request_id,a.queued_at,m.last_activity,m.conversation_id,
  CASE WHEN a.queued_at IS NOT NULL THEN coalesce(o.status,'review')
       WHEN x.phone IS NOT NULL OR m.phone IS NULL THEN 'blocked'
       WHEN EXISTS (
         SELECT 1 FROM crm.whatsapp_messages r WHERE r.conversation_id=m.conversation_id
           AND r.direction='inbound' AND r.text ~* '(^[[:space:]]*(sair|stop|pare|cancelar)([[:space:]!.]|$)|descadastr|não quero (mais )?receber|remova meu|pare de enviar)'
       ) THEN 'blocked'
       WHEN a.evidence IS NULL THEN 'review'
       ELSE 'ready' END AS state
FROM wa_notices.audience a JOIN wa_notices.campaign c ON c.id=a.campaign
LEFT JOIN wa_notices.matches m ON m.phone=a.phone AND m.company_id=a.company_id AND m.account_id=c.sender
LEFT JOIN wa_notices.excluded x ON x.phone=a.phone
LEFT JOIN crm.whatsapp_outbox o ON o.request_id=a.request_id;

CREATE FUNCTION wa_notices.tick(key text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  batch wa_notices.campaign%ROWTYPE;
  job record;
  sent integer;
  day_total integer;
  last_attempt timestamptz;
  moment timestamptz := clock_timestamp();
  local_time timestamp := moment AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  SELECT * INTO batch FROM wa_notices.campaign WHERE id=key FOR UPDATE SKIP LOCKED;
  IF NOT FOUND OR batch.phase NOT IN ('pilot','running') THEN RETURN 'inactive'; END IF;
  IF NOT EXISTS(SELECT FROM crm.whatsapp_connection WHERE id=1 AND state='connected'
       AND connected_account_id=batch.sender AND updated_at>=moment-interval '90 seconds')
    THEN RETURN 'offline'; END IF;
  IF EXISTS(SELECT FROM wa_notices.progress WHERE campaign=key AND queued_at IS NOT NULL
     AND state IN ('failed','unknown','review')) THEN
    UPDATE wa_notices.campaign SET phase='paused' WHERE id=key;
    RETURN 'review';
  END IF;
  IF EXISTS(SELECT FROM wa_notices.progress WHERE campaign=key AND state IN ('sending','queued'))
    THEN RETURN 'pending'; END IF;
  SELECT count(*),count(*) FILTER (WHERE a.queued_at>moment-interval '24 hours'),
         max(greatest(a.queued_at,o.updated_at))
    INTO sent,day_total,last_attempt
    FROM wa_notices.audience a LEFT JOIN crm.whatsapp_outbox o USING(request_id)
   WHERE a.campaign=key AND a.queued_at IS NOT NULL;
  IF batch.phase='pilot' AND sent>=20 THEN
    UPDATE wa_notices.campaign SET phase='paused' WHERE id=key;
    RETURN 'pilot_complete';
  END IF;
  IF day_total>=50 OR last_attempt>moment-interval '5 minutes' THEN RETURN 'interval'; END IF;
  IF local_time::time<time '09:00' OR local_time::time>=time '18:00' THEN RETURN 'outside_hours'; END IF;
  SELECT p.* INTO job FROM wa_notices.progress p JOIN wa_notices.audience a USING(request_id)
   WHERE p.campaign=key AND p.state='ready'
   ORDER BY (p.conversation_id IS NOT NULL) DESC,p.last_activity DESC,p.request_id LIMIT 1 FOR UPDATE OF a;
  IF NOT FOUND THEN
    UPDATE wa_notices.campaign SET phase=CASE WHEN EXISTS(
      SELECT FROM wa_notices.audience WHERE campaign=key AND queued_at IS NULL
    ) THEN 'paused' ELSE 'finished' END WHERE id=key;
    RETURN 'empty';
  END IF;
  IF job.conversation_id IS NULL THEN
    INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,last_message_at)
      VALUES(batch.sender,job.phone||'@s.whatsapp.net',job.phone,moment)
      ON CONFLICT (account_id,chat_id) DO NOTHING RETURNING id INTO job.conversation_id;
    IF NOT FOUND THEN RETURN 'changed'; END IF;
  END IF;
  INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author)
    SELECT job.request_id,w.id,batch.body,'Apito de Mestre / comunicado'
    FROM crm.whatsapp_conversations w
    WHERE w.id=job.conversation_id AND w.account_id=batch.sender
      AND w.chat_id=job.phone||'@s.whatsapp.net' AND w.phone=job.phone;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  UPDATE wa_notices.audience SET queued_at=moment WHERE request_id=job.request_id;
  RETURN 'queued';
END $$;
REVOKE ALL ON FUNCTION wa_notices.tick(text) FROM PUBLIC;
