BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_constraint
    WHERE conrelid = 'crm.deals'::regclass AND conname = 'deal_requires_link'
  ) THEN
    ALTER TABLE crm.deals ADD CONSTRAINT deal_requires_link
      CHECK (contact IS NOT NULL OR company IS NOT NULL) NOT VALID;
  END IF;
END $$;

COMMIT;
