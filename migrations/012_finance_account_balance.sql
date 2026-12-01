BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.finance_account_balance (
  balance_on date PRIMARY KEY,
  amount numeric(14,2) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'brain_crm') THEN
    GRANT SELECT, INSERT, UPDATE ON crm.finance_account_balance TO brain_crm;
  END IF;
END;
$grant$;

COMMIT;
