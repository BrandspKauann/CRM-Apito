BEGIN;
SET LOCAL lock_timeout='3s';

-- Run after 048 and before 060. The isolated event harness supplies a table
-- for apitinho_target instead of installing the private assistant.
DO $migration$
BEGIN
 IF to_regclass('crm.apitinho') IS NULL AND EXISTS (
   SELECT FROM pg_class t JOIN pg_attribute a ON a.attrelid=t.oid
    WHERE t.oid=to_regclass('crm.apitinho_target') AND t.relkind='r'
      AND a.attname='memory_from' AND NOT a.attisdropped
 ) THEN RETURN; END IF;

 -- Control changes advance since/cursor_id. Only an explicit memory reset
 -- should advance memory_from. Preserve all existing cutoffs and profiles.
 ALTER TABLE crm.apitinho ADD COLUMN IF NOT EXISTS memory_from timestamptz
   NOT NULL DEFAULT '-infinity'::timestamptz;
 CREATE OR REPLACE VIEW crm.apitinho_target WITH (security_barrier=true) AS
 SELECT a.conversation_id,a.since,a.cursor_id,a.revision,
   CASE WHEN a.profile ? 'sentQuote' AND EXISTS (
     SELECT FROM crm.apitinho_log l JOIN crm.whatsapp_outbox o USING(request_id)
      WHERE l.last_id=a.cursor_id AND o.conversation_id=a.conversation_id
        AND l.intent='qualificado' AND o.author='Apitinho'
        AND o.document_name='Proposta-Apito-'||l.last_id||'.pdf'
        AND o.status='failed' AND o.provider_id IS NULL
   ) THEN a.profile - 'sentQuote' ELSE a.profile END AS profile,
   a.summary,a.model,w.name AS display_name,a.memory_from
 FROM crm.apitinho a
 JOIN crm.whatsapp_conversations w ON w.id=a.conversation_id AND w.account_id=a.account
   AND w.phone=a.phone AND w.chat_id=a.phone||'@s.whatsapp.net'
 JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=a.account
 WHERE a.enabled AND a.state='ai' AND c.state='connected' AND c.updated_at>now()-interval '90 seconds';

 -- Both the reader and the atomic apitinho_finish guard see the same timeout.
 -- Do not cancel transcription or edit the audio in the CRM. A later transcript
 -- is still available to the next turn as history, without replaying the batch.
 CREATE OR REPLACE VIEW crm.apitinho_messages WITH (security_barrier=true) AS
 SELECT m.id,m.direction,m.sent_at,m.kind,
   CASE WHEN m.kind='audio' THEN t.text ELSE m.text END AS text,
   CASE WHEN m.kind='audio' AND m.sent_at<=now()-interval '90 seconds'
          AND coalesce(t.status,'') NOT IN ('done','unavailable')
        THEN 'unavailable' ELSE t.status END AS transcript,
   m.id>a.cursor_id AND m.sent_at>=a.since AND m.direction='inbound' AS fresh
 FROM crm.apitinho_target a JOIN crm.whatsapp_messages m ON m.conversation_id=a.conversation_id
 LEFT JOIN crm.whatsapp_audio_transcripts t ON t.conversation_id=m.conversation_id AND t.provider_id=m.provider_id
 WHERE m.sent_at>=a.memory_from;
 REVOKE ALL ON crm.apitinho_target,crm.apitinho_messages FROM PUBLIC,brain_crm;
 GRANT SELECT ON crm.apitinho_target,crm.apitinho_messages TO apitinho_worker;
END $migration$;
COMMIT;
