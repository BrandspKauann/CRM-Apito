BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm_fiscal.nfse_dps_counters (
  environment text NOT NULL CHECK (environment IN ('homologacao', 'producao')),
  series integer NOT NULL CHECK (series BETWEEN 1 AND 49999),
  last_number bigint NOT NULL CHECK (last_number BETWEEN 1 AND 999999999999999),
  PRIMARY KEY (environment, series)
);

CREATE TABLE IF NOT EXISTS crm_fiscal.nfse_issuances (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  draft_id integer NOT NULL REFERENCES crm_fiscal.nfse_drafts(id),
  draft_revision integer NOT NULL CHECK (draft_revision > 0),
  environment text NOT NULL CHECK (environment IN ('homologacao', 'producao')),
  transport text NOT NULL CHECK (transport IN ('a1', 'windows')),
  series integer NOT NULL CHECK (series BETWEEN 1 AND 49999),
  dps_number bigint NOT NULL CHECK (dps_number BETWEEN 1 AND 999999999999999),
  dps_id text NOT NULL CHECK (dps_id ~ '^DPS[0-9]{42}$'),
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  unsigned_xml text NOT NULL CHECK (length(unsigned_xml) > 0),
  signed_xml text CHECK (length(signed_xml) > 0),
  status text NOT NULL CHECK (status IN ('queued', 'submitting', 'pending', 'rejected', 'authorized')),
  queued_action text CHECK (queued_action IN ('submit', 'lookup')),
  lease_token_hash text CHECK (lease_token_hash ~ '^[0-9a-f]{64}$'),
  lease_expires_at timestamptz,
  lease_action text CHECK (lease_action IN ('submit', 'lookup')),
  can_retry boolean NOT NULL DEFAULT false,
  response_code text CHECK (response_code ~ '^[A-Z0-9_-]{1,24}$'),
  access_key text CHECK (access_key ~ '^[A-Z0-9]{50}$'),
  nfse_number text CHECK (nfse_number ~ '^[0-9]{1,13}$'),
  authorized_xml text CHECK (length(authorized_xml) > 0),
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (draft_id, environment, draft_revision),
  UNIQUE (environment, dps_id),
  UNIQUE (environment, series, dps_number),
  UNIQUE (environment, access_key),
  CHECK ((status = 'queued') = (queued_action IS NOT NULL)),
  CHECK (
    (lease_token_hash IS NULL AND lease_expires_at IS NULL AND lease_action IS NULL)
    OR (lease_token_hash IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_action IS NOT NULL
      AND status IN ('submitting', 'pending'))
  ),
  CHECK (NOT can_retry OR (status = 'pending' AND lease_token_hash IS NULL)),
  CHECK (
    (status = 'authorized' AND access_key IS NOT NULL AND nfse_number IS NOT NULL
      AND authorized_xml IS NOT NULL AND signed_xml IS NOT NULL)
    OR (status <> 'authorized' AND access_key IS NULL AND nfse_number IS NULL AND authorized_xml IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS nfse_issuances_active_idx
  ON crm_fiscal.nfse_issuances(draft_id, environment) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS nfse_issuances_recent_idx
  ON crm_fiscal.nfse_issuances(draft_id, environment, id DESC);
CREATE INDEX IF NOT EXISTS nfse_issuances_worker_idx
  ON crm_fiscal.nfse_issuances(environment, status, id) WHERE transport = 'windows';

REVOKE ALL ON TABLE crm_fiscal.nfse_dps_counters, crm_fiscal.nfse_issuances FROM PUBLIC;
REVOKE ALL ON SEQUENCE crm_fiscal.nfse_issuances_id_seq FROM PUBLIC;

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm', 'crm_app') LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON crm_fiscal.nfse_dps_counters, crm_fiscal.nfse_issuances TO %I', app_role);
    EXECUTE format('GRANT USAGE ON SEQUENCE crm_fiscal.nfse_issuances_id_seq TO %I', app_role);
  END LOOP;
END
$grants$;

COMMIT;
