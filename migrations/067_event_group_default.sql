BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS crm.event_group_default (
 id integer PRIMARY KEY CHECK(id=1),phone text NOT NULL CHECK(phone=crm.event_phone(phone))
);
REVOKE ALL ON crm.event_group_default FROM PUBLIC;
CREATE OR REPLACE FUNCTION crm.auto_group_participant() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE initial_phone text;
BEGIN
 SELECT phone INTO initial_phone FROM crm.event_group_default WHERE id=1;
 IF initial_phone IS NOT NULL AND NOT EXISTS(SELECT FROM crm.event_group_participant WHERE job_id=NEW.id) THEN
   PERFORM crm.event_select_group_participant(NEW.id,initial_phone,'Kauann Pires');
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.auto_group_participant() FROM PUBLIC;
DROP TRIGGER IF EXISTS auto_group_participant ON crm.event_comm_jobs;
CREATE TRIGGER auto_group_participant AFTER INSERT ON crm.event_comm_jobs
 FOR EACH ROW WHEN (NEW.kind='group' AND NEW.status='pending' AND NEW.group_jid IS NULL)
 EXECUTE FUNCTION crm.auto_group_participant();
COMMIT;
