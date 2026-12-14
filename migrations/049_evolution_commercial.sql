BEGIN;
SET LOCAL lock_timeout='3s';
-- PostgreSQL 16+. A separate login identifies the commercial transport.
GRANT apito_whatsapp TO apito_evolution WITH INHERIT TRUE, SET FALSE;
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO apito_evolution',current_database()); END $$;
ALTER TABLE crm.whatsapp_connection
 ADD COLUMN IF NOT EXISTS transport text NOT NULL DEFAULT 'legacy' CHECK (transport IN ('legacy','evolution')),
 ADD COLUMN IF NOT EXISTS evolution_requested_at timestamptz,
 ADD COLUMN IF NOT EXISTS evolution_wrong boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS commercial_suffix text CHECK (commercial_suffix ~ '^[0-9]{4}$');
GRANT SELECT(transport,evolution_requested_at,evolution_wrong,commercial_suffix) ON crm.whatsapp_connection TO apito_evolution,brain_crm;
GRANT UPDATE(evolution_wrong) ON crm.whatsapp_connection TO apito_evolution;
-- Forward the existing web command without ever exposing an Evolution pairing request to the old socket.
CREATE OR REPLACE FUNCTION crm.whatsapp_transport_fence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF session_user='apito_whatsapp' AND OLD.transport='evolution' THEN RETURN OLD; END IF;
 IF session_user='apito_evolution' AND OLD.transport<>'evolution' THEN RETURN NULL; END IF;
 IF OLD.transport='evolution' AND NEW.pair_requested_at IS DISTINCT FROM OLD.pair_requested_at THEN
   NEW.pair_requested_at:=OLD.pair_requested_at;
   IF OLD.state<>'connected' AND NOT OLD.evolution_wrong AND OLD.updated_at>=now()-interval '90 seconds'
     AND (OLD.evolution_requested_at IS NULL OR OLD.evolution_requested_at<=now()-interval '120 seconds')
   THEN NEW.evolution_requested_at:=clock_timestamp(); END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS whatsapp_transport_fence ON crm.whatsapp_connection;
CREATE TRIGGER whatsapp_transport_fence BEFORE UPDATE ON crm.whatsapp_connection
 FOR EACH ROW EXECUTE FUNCTION crm.whatsapp_transport_fence();

CREATE OR REPLACE FUNCTION crm.whatsapp_dispatch_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE selected text;
BEGIN
 IF session_user IN ('apito_whatsapp','apito_evolution') THEN
  SELECT transport INTO selected FROM crm.whatsapp_connection WHERE id=1;
  IF selected IS DISTINCT FROM (CASE session_user WHEN 'apito_evolution' THEN 'evolution' ELSE 'legacy' END)
  THEN RETURN NULL; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.whatsapp_transport_fence(),crm.whatsapp_dispatch_fence() FROM PUBLIC;
DROP TRIGGER IF EXISTS whatsapp_dispatch_fence ON crm.whatsapp_outbox;
CREATE TRIGGER whatsapp_dispatch_fence BEFORE UPDATE OF status ON crm.whatsapp_outbox
 FOR EACH ROW EXECUTE FUNCTION crm.whatsapp_dispatch_fence();
COMMIT;
