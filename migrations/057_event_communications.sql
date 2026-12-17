BEGIN;
CREATE TABLE IF NOT EXISTS crm.event_comm_jobs (
 id bigserial PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('group','email')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'), dedupe_key text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','sent','failed','unknown','link_pending')),
 group_jid text, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm.event_comm_cursors (name text PRIMARY KEY, value text NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS event_comm_one_group ON crm.event_comm_jobs ((payload->>'staffingEventId')) WHERE kind='group';
REVOKE ALL ON crm.event_comm_jobs,crm.event_comm_cursors FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='event_comm_worker') THEN
  GRANT USAGE ON SCHEMA crm TO event_comm_worker;
  GRANT SELECT,UPDATE ON crm.event_comm_jobs TO event_comm_worker;
  GRANT SELECT,INSERT,UPDATE ON crm.event_comm_cursors TO event_comm_worker;
  GRANT USAGE,SELECT ON SEQUENCE crm.event_comm_jobs_id_seq TO event_comm_worker;
  GRANT SELECT,UPDATE(group_url) ON crm.staffing_events TO event_comm_worker;
  GRANT SELECT ON crm.whatsapp_messages,crm.whatsapp_conversations,crm.whatsapp_connection TO event_comm_worker;
  IF to_regprocedure('crm.event_reply(text,text,text,text,timestamptz)') IS NOT NULL THEN GRANT EXECUTE ON FUNCTION crm.event_reply(text,text,text,text,timestamptz) TO event_comm_worker; END IF;
  IF to_regprocedure('crm.event_comm_tick(boolean,boolean)') IS NOT NULL THEN GRANT EXECUTE ON FUNCTION crm.event_comm_tick(boolean,boolean) TO event_comm_worker; END IF;
  IF to_regprocedure('crm.event_comm_validate(bigint)') IS NOT NULL THEN GRANT EXECUTE ON FUNCTION crm.event_comm_validate(bigint) TO event_comm_worker; END IF;
 END IF;
END $$;
COMMIT;
