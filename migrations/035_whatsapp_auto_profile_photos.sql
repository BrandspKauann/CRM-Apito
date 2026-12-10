BEGIN;
SET LOCAL lock_timeout = '5s';

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT INSERT (conversation_id,requested_at), UPDATE (requested_at)
      ON crm.whatsapp_profile_photos TO apito_whatsapp;
  END IF;
END
$grants$;

COMMIT;
