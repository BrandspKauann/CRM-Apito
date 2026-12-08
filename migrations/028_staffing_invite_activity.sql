BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.staffing_assignments
  ADD COLUMN IF NOT EXISTS link_prepared_at timestamptz,
  ADD COLUMN IF NOT EXISTS shared_at timestamptz;

COMMIT;
