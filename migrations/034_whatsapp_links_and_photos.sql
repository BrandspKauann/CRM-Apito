BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.whatsapp_conversations
  ADD COLUMN IF NOT EXISTS company_id integer REFERENCES brain.companies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS contact_manually_linked boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS whatsapp_conversations_company
  ON crm.whatsapp_conversations(company_id) WHERE company_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS crm.whatsapp_profile_photos (
  conversation_id integer PRIMARY KEY REFERENCES crm.whatsapp_conversations(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL,
  checked_at timestamptz,
  valid_until timestamptz,
  content bytea,
  mime_type text,
  CHECK (
    (content IS NULL AND mime_type IS NULL AND valid_until IS NULL)
    OR (content IS NOT NULL AND valid_until IS NOT NULL AND mime_type IS NOT NULL
      AND octet_length(content) BETWEEN 1 AND 262144 AND mime_type IN ('image/jpeg','image/png','image/webp'))
  )
);
CREATE INDEX IF NOT EXISTS whatsapp_profile_photos_pending ON crm.whatsapp_profile_photos(requested_at)
  WHERE checked_at IS NULL OR requested_at > checked_at;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT UPDATE (contact_id,company_id,contact_manually_linked) ON crm.whatsapp_conversations TO brain_crm;
    GRANT SELECT ON crm.whatsapp_profile_photos TO brain_crm;
    GRANT INSERT (conversation_id,requested_at), UPDATE (requested_at)
      ON crm.whatsapp_profile_photos TO brain_crm;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT SELECT (conversation_id,requested_at,checked_at,valid_until) ON crm.whatsapp_profile_photos TO apito_whatsapp;
    GRANT UPDATE (checked_at,valid_until,content,mime_type) ON crm.whatsapp_profile_photos TO apito_whatsapp;
  END IF;
END
$grants$;

COMMIT;
