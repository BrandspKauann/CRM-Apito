BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.whatsapp_audio_transcripts (
  conversation_id integer NOT NULL,
  provider_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','unavailable')),
  text text CHECK (text IS NULL OR char_length(text) BETWEEN 1 AND 16000),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  ready_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  PRIMARY KEY (conversation_id,provider_id),
  FOREIGN KEY (conversation_id,provider_id) REFERENCES crm.whatsapp_audio(conversation_id,provider_id) ON DELETE CASCADE,
  CHECK ((status='done')=(text IS NOT NULL)),
  CHECK ((status='processing')=(lease_until IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS whatsapp_audio_transcripts_pending
  ON crm.whatsapp_audio_transcripts(ready_at,conversation_id,provider_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS whatsapp_audio_transcripts_leases
  ON crm.whatsapp_audio_transcripts(lease_until) WHERE status='processing';

CREATE OR REPLACE FUNCTION crm.queue_whatsapp_transcription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $worker$
BEGIN
  INSERT INTO crm.whatsapp_audio_transcripts(conversation_id,provider_id)
  VALUES(NEW.conversation_id,NEW.provider_id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$worker$;
REVOKE ALL ON FUNCTION crm.queue_whatsapp_transcription() FROM PUBLIC;
DROP TRIGGER IF EXISTS queue_whatsapp_transcription ON crm.whatsapp_audio;
CREATE TRIGGER queue_whatsapp_transcription AFTER INSERT ON crm.whatsapp_audio
FOR EACH ROW EXECUTE FUNCTION crm.queue_whatsapp_transcription();

INSERT INTO crm.whatsapp_audio_transcripts(conversation_id,provider_id)
SELECT a.conversation_id,a.provider_id FROM crm.whatsapp_audio a ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION crm.claim_whatsapp_transcription()
RETURNS TABLE(conversation_id integer,provider_id text,attempt integer,mime_type text,content bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $worker$
BEGIN
  UPDATE crm.whatsapp_audio_transcripts AS t SET status='unavailable',lease_until=NULL
  WHERE t.status='processing' AND t.lease_until<=now() AND t.attempts>=4;
  RETURN QUERY
    WITH candidate AS (
      SELECT t.conversation_id,t.provider_id
      FROM crm.whatsapp_audio_transcripts AS t
      WHERE t.attempts<4 AND ((t.status='pending' AND t.ready_at<=now())
                            OR (t.status='processing' AND t.lease_until<=now()))
      ORDER BY t.ready_at,t.conversation_id,t.provider_id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ), reserved AS (
      UPDATE crm.whatsapp_audio_transcripts AS t
      SET status='processing',attempts=t.attempts+1,lease_until=now()+interval '13 minutes'
      FROM candidate AS c WHERE (t.conversation_id,t.provider_id)=(c.conversation_id,c.provider_id)
      RETURNING t.conversation_id,t.provider_id,t.attempts
    )
    SELECT r.conversation_id,r.provider_id,r.attempts,a.mime_type,a.content
    FROM reserved AS r JOIN crm.whatsapp_audio AS a USING (conversation_id,provider_id);
END
$worker$;

CREATE OR REPLACE FUNCTION crm.finish_whatsapp_transcription(
  p_conversation_id integer,p_provider_id text,p_attempt integer,p_status text,p_text text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $worker$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('done','retry','unavailable') THEN
    RAISE EXCEPTION 'invalid transcription result';
  END IF;
  UPDATE crm.whatsapp_audio_transcripts AS t SET
    status=CASE WHEN p_status='done' AND nullif(btrim(p_text),'') IS NOT NULL THEN 'done'
      WHEN p_status='retry' AND t.attempts<4 THEN 'pending' ELSE 'unavailable' END,
    text=CASE WHEN p_status='done' THEN nullif(left(btrim(p_text),16000),'') ELSE NULL END,
    lease_until=NULL,ready_at=now()+t.attempts*interval '1 minute'
  WHERE t.conversation_id=p_conversation_id AND t.provider_id=p_provider_id
  AND t.status='processing' AND t.attempts=p_attempt AND t.lease_until>now();
  RETURN FOUND;
END
$worker$;

REVOKE ALL ON FUNCTION crm.claim_whatsapp_transcription(),crm.finish_whatsapp_transcription(integer,text,integer,text,text) FROM PUBLIC;
DO $grants$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='apito_whatsapp_transcriber') THEN
    CREATE ROLE apito_whatsapp_transcriber NOLOGIN;
  END IF;
  GRANT USAGE ON SCHEMA crm TO apito_whatsapp_transcriber;
  GRANT EXECUTE ON FUNCTION crm.claim_whatsapp_transcription(),crm.finish_whatsapp_transcription(integer,text,integer,text,text)
    TO apito_whatsapp_transcriber;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT SELECT ON crm.whatsapp_audio_transcripts TO brain_crm;
  END IF;
END
$grants$;

COMMIT;
