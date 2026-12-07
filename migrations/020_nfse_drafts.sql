BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS crm_fiscal;
REVOKE ALL ON SCHEMA crm_fiscal FROM PUBLIC;

CREATE TABLE IF NOT EXISTS crm_fiscal.nfse_drafts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name text NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 150),
  customer_tax_id text NOT NULL CHECK (customer_tax_id ~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$'),
  service_municipality text NOT NULL CHECK (length(btrim(service_municipality)) BETWEEN 1 AND 120),
  municipal_tax_code text NOT NULL CHECK (length(municipal_tax_code) <= 40),
  competence date NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 2000),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 9999999999999),
  nbs text NOT NULL CHECK (nbs ~ '^[0-9]{9}$'),
  tax_code text NOT NULL CHECK (tax_code ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{2}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  updated_by text NOT NULL
);

REVOKE ALL ON TABLE crm_fiscal.nfse_drafts FROM PUBLIC;
REVOKE ALL ON SEQUENCE crm_fiscal.nfse_drafts_id_seq FROM PUBLIC;

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm', 'crm_app') LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA crm_fiscal TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON crm_fiscal.nfse_drafts TO %I', app_role);
    EXECUTE format('GRANT USAGE ON SEQUENCE crm_fiscal.nfse_drafts_id_seq TO %I', app_role);
  END LOOP;
END
$grants$;

COMMIT;
