BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.deals ADD COLUMN IF NOT EXISTS lead_origin_override text
  CHECK (lead_origin_override IS NULL OR
    (char_length(btrim(lead_origin_override)) BETWEEN 1 AND 100 AND lead_origin_override !~ '[[:cntrl:]]'));

CREATE INDEX IF NOT EXISTS commercial_inbox_deal_activity_idx
  ON crm.commercial_inbox (converted_deal_id, created_at DESC, id DESC) WHERE converted_deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS deals_activity_contact_idx
  ON crm.deals (contact) WHERE contact IS NOT NULL;
CREATE INDEX IF NOT EXISTS deals_activity_company_idx
  ON crm.deals (company) WHERE company IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_activity_company_idx
  ON brain.contacts (company) WHERE company IS NOT NULL;
CREATE INDEX IF NOT EXISTS commercial_tasks_activity_deal_idx
  ON crm.commercial_tasks (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commercial_tasks_activity_contact_idx
  ON crm.commercial_tasks (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commercial_tasks_activity_company_idx
  ON crm.commercial_tasks (company_id) WHERE company_id IS NOT NULL;

COMMIT;
