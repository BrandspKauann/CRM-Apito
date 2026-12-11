BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.whatsapp_documents (
  conversation_id integer NOT NULL,
  provider_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  mime_type text NOT NULL CHECK (char_length(mime_type) BETWEEN 1 AND 120),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 2097152),
  size integer GENERATED ALWAYS AS (octet_length(content)) STORED,
  PRIMARY KEY (conversation_id,provider_id),
  FOREIGN KEY (conversation_id,provider_id)
    REFERENCES crm.whatsapp_messages(conversation_id,provider_id) ON DELETE CASCADE
);

ALTER TABLE crm.whatsapp_outbox
  ADD COLUMN IF NOT EXISTS document_name text,
  ADD COLUMN IF NOT EXISTS document_mime_type text,
  ADD COLUMN IF NOT EXISTS document_content bytea,
  DROP CONSTRAINT IF EXISTS whatsapp_outbox_text_check,
  DROP CONSTRAINT IF EXISTS whatsapp_outbox_content_check;
ALTER TABLE crm.whatsapp_outbox ADD CONSTRAINT whatsapp_outbox_content_check CHECK (
  (document_name IS NULL AND document_mime_type IS NULL AND document_content IS NULL
    AND char_length(btrim(text)) BETWEEN 1 AND 4000)
  OR (document_name IS NOT NULL AND char_length(document_name) BETWEEN 1 AND 160
    AND document_mime_type IS NOT NULL AND char_length(document_mime_type) BETWEEN 1 AND 120
    AND document_content IS NOT NULL AND octet_length(document_content) BETWEEN 1 AND 2097152
    AND char_length(text) <= 4000 AND automation_run_id IS NULL)
);

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT SELECT ON crm.whatsapp_documents TO brain_crm;
    GRANT INSERT (document_name,document_mime_type,document_content) ON crm.whatsapp_outbox TO brain_crm;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT INSERT, SELECT (conversation_id,provider_id) ON crm.whatsapp_documents TO apito_whatsapp;
  END IF;
END
$grants$;

COMMIT;
