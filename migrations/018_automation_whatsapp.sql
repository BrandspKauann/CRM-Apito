BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.whatsapp_outbox
  ADD COLUMN IF NOT EXISTS automation_run_id bigint REFERENCES crm.automation_flow_runs(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS automation_step_index integer,
  ADD COLUMN IF NOT EXISTS automation_contact_id integer;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='crm.whatsapp_outbox'::regclass AND conname='whatsapp_outbox_automation_identity'
  ) THEN
    ALTER TABLE crm.whatsapp_outbox ADD CONSTRAINT whatsapp_outbox_automation_identity CHECK (
      (automation_run_id IS NULL AND automation_step_index IS NULL AND automation_contact_id IS NULL)
      OR (automation_run_id IS NOT NULL AND automation_step_index IS NOT NULL AND automation_step_index >= 0
        AND automation_contact_id IS NOT NULL AND automation_contact_id > 0)
    );
  END IF;
END
$constraint$;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_outbox_automation_step_idx
  ON crm.whatsapp_outbox(automation_run_id,automation_step_index) WHERE automation_run_id IS NOT NULL;

CREATE OR REPLACE FUNCTION crm.whatsapp_automation_phone_matches(destination text, contact_phone text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(value ~ '^\+?[0-9 .()-]{8,40}$' AND (
    digits=destination OR (
      left(value,1)<>'+' AND (
        digits='00'||destination OR (
          left(destination,2)='55' AND digits=substring(destination FROM 3)
        )
      )
    )
  ), false)
  FROM (SELECT btrim(contact_phone) AS value,regexp_replace(contact_phone,'[^0-9]','','g') AS digits) p
$$;
REVOKE ALL ON FUNCTION crm.whatsapp_automation_phone_matches(text,text) FROM PUBLIC;

CREATE OR REPLACE VIEW crm.whatsapp_automation_outbox_status AS
SELECT o.id,
  CASE
    WHEN r.step_index<>o.automation_step_index OR r.status NOT IN ('queued','waiting','retry')
      OR f.status='deleted' OR d.contact IS DISTINCT FROM o.automation_contact_id
      OR NOT crm.whatsapp_automation_phone_matches(w.phone,c.phone) THEN 'cancelled'
    WHEN f.status='active' THEN 'ready'
    ELSE 'blocked'
  END AS state
FROM crm.whatsapp_outbox o
JOIN crm.automation_flow_runs r ON r.id=o.automation_run_id
JOIN crm.automation_flows f ON f.id=r.flow_id
JOIN crm.whatsapp_conversations w ON w.id=o.conversation_id
LEFT JOIN crm.deals d ON d.id=r.deal_id
LEFT JOIN brain.contacts c ON c.id=d.contact
WHERE o.status='queued';
REVOKE ALL ON crm.whatsapp_automation_outbox_status FROM PUBLIC;

CREATE OR REPLACE FUNCTION crm.lock_whatsapp_automation_outbox(item_id integer)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM crm.whatsapp_outbox o
    JOIN crm.automation_flow_runs r ON r.id=o.automation_run_id
    JOIN crm.automation_flows f ON f.id=r.flow_id
    JOIN crm.whatsapp_conversations w ON w.id=o.conversation_id
    JOIN crm.deals d ON d.id=r.deal_id
    JOIN brain.contacts c ON c.id=d.contact
    WHERE o.id=item_id AND o.status='queued' AND r.step_index=o.automation_step_index
      AND r.status IN ('queued','waiting','retry') AND f.status='active'
      AND d.contact=o.automation_contact_id
      AND crm.whatsapp_automation_phone_matches(w.phone,c.phone)
    FOR SHARE OF f,r,d,c SKIP LOCKED
  )
$$;
REVOKE ALL ON FUNCTION crm.lock_whatsapp_automation_outbox(integer) FROM PUBLIC;

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT SELECT (id,state,connected_account_id,updated_at) ON crm.whatsapp_connection TO %I',app_role);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='crm_automation_worker') THEN
    GRANT SELECT (id,state,connected_account_id,updated_at) ON crm.whatsapp_connection TO crm_automation_worker;
    GRANT SELECT (id,chat_id,account_id) ON crm.whatsapp_conversations TO crm_automation_worker;
    GRANT INSERT (account_id,chat_id,phone,contact_id,last_message_at)
      ON crm.whatsapp_conversations TO crm_automation_worker;
    GRANT SELECT (conversation_id,status,automation_run_id,automation_step_index)
      ON crm.whatsapp_outbox TO crm_automation_worker;
    GRANT INSERT (request_id,conversation_id,text,author,automation_run_id,automation_step_index,automation_contact_id)
      ON crm.whatsapp_outbox TO crm_automation_worker;
    GRANT USAGE ON SEQUENCE crm.whatsapp_conversations_id_seq,crm.whatsapp_outbox_id_seq TO crm_automation_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT SELECT ON crm.whatsapp_automation_outbox_status TO apito_whatsapp;
    GRANT EXECUTE ON FUNCTION crm.whatsapp_automation_phone_matches(text,text) TO apito_whatsapp;
    GRANT EXECUTE ON FUNCTION crm.lock_whatsapp_automation_outbox(integer) TO apito_whatsapp;
  END IF;
END
$grants$;

COMMIT;
