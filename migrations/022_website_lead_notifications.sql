BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.website_lead_notifications (
  lead_id integer PRIMARY KEY REFERENCES crm.commercial_inbox(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'sending', 'accepted', 'rejected', 'unknown')),
  message_text text CHECK (char_length(message_text) BETWEEN 1 AND 3800),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempted_at timestamptz,
  finished_at timestamptz,
  provider_message_id text CHECK (provider_message_id ~ '^[A-Za-z0-9._:-]{1,160}$'),
  CHECK ((state IN ('queued', 'sending')) = (message_text IS NOT NULL)),
  CHECK ((state = 'queued') = (attempted_at IS NULL)),
  CHECK ((state IN ('accepted', 'rejected', 'unknown')) = (finished_at IS NOT NULL)),
  CHECK ((state = 'accepted') = (provider_message_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS website_lead_notifications_queued_idx
  ON crm.website_lead_notifications (available_at, lead_id) WHERE state = 'queued';
CREATE INDEX IF NOT EXISTS website_lead_notifications_sending_idx
  ON crm.website_lead_notifications (attempted_at) WHERE state = 'sending';

REVOKE ALL ON crm.website_lead_notifications FROM PUBLIC;
DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm', 'crm_app') LOOP
    EXECUTE format('GRANT SELECT (lead_id), INSERT (lead_id, message_text) ON crm.website_lead_notifications TO %I', app_role);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_automation_worker') THEN
    GRANT SELECT ON crm.website_lead_notifications TO crm_automation_worker;
    GRANT UPDATE (state, message_text, available_at, attempted_at, finished_at, provider_message_id)
      ON crm.website_lead_notifications TO crm_automation_worker;
  END IF;
END
$grants$;

COMMIT;
