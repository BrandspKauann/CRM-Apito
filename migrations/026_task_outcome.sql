BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.commercial_tasks
  ADD COLUMN IF NOT EXISTS not_done_reason text
    CHECK (not_done_reason IS NULL OR (completed_at IS NOT NULL AND length(not_done_reason) <= 500));

COMMIT;
