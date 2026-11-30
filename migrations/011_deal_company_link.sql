BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.deals
  ADD COLUMN IF NOT EXISTS company integer REFERENCES brain.companies(id);

COMMIT;
