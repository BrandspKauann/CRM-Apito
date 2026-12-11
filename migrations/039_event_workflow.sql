BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.operation_events ADD COLUMN IF NOT EXISTS confirmed_estimated_cost numeric(14,2) CHECK (confirmed_estimated_cost >= 0);
ALTER TABLE crm.operation_expenses ADD COLUMN IF NOT EXISTS sale_forecast boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS crm.operation_sale_confirmations (
  event_id integer PRIMARY KEY REFERENCES crm.operation_events(id) ON DELETE CASCADE,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by text NOT NULL,
  price numeric(14,2) NOT NULL CHECK (price > 0),
  staffing_event_id integer REFERENCES crm.staffing_events(id) ON DELETE SET NULL,
  reserved_items integer NOT NULL CHECK (reserved_items >= 0)
);

DO $grant$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT SELECT, INSERT ON crm.operation_sale_confirmations TO %I', app_role);
  END LOOP;
END
$grant$;
COMMIT;
