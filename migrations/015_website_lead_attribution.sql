BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE crm.commercial_inbox
  ADD COLUMN IF NOT EXISTS attribution jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS commercial_inbox_website_created_idx
  ON crm.commercial_inbox (created_at DESC, id DESC) WHERE source = 'form';
COMMIT;
