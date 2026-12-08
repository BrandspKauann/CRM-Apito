BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS kommo_import.incremental_state (
  account_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('leads','contacts','companies','tasks','events')),
  cursor_at bigint CHECK (cursor_at > 0),
  scan_from bigint,
  scan_until bigint,
  window_end bigint,
  next_page integer NOT NULL DEFAULT 1 CHECK (next_page BETWEEN 1 AND 32),
  previous_id bigint,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  last_failure_at timestamptz,
  last_error_code text,
  retry_at timestamptz,
  records_seen bigint NOT NULL DEFAULT 0 CHECK (records_seen >= 0),
  records_changed bigint NOT NULL DEFAULT 0 CHECK (records_changed >= 0),
  PRIMARY KEY (account_id,kind),
  CHECK ((scan_from IS NULL)=(scan_until IS NULL)),
  CHECK (scan_from IS NULL OR (scan_from > 0 AND scan_until >= scan_from)),
  CHECK (window_end IS NULL OR (scan_from IS NOT NULL AND window_end BETWEEN scan_from AND scan_until)),
  CHECK (next_page=1 OR (window_end IS NOT NULL AND previous_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS kommo_import.incremental_runs (
  account_id bigint PRIMARY KEY,
  lease_id uuid,
  lease_until timestamptz,
  pause_until timestamptz,
  CHECK ((lease_id IS NULL)=(lease_until IS NULL))
);

CREATE OR REPLACE VIEW kommo_import.incremental_health AS
SELECT 'kommo'::text AS source, s.account_id, s.kind,
  to_timestamp(s.cursor_at) AS covered_through,
  to_timestamp(s.scan_from) AS scan_from,
  to_timestamp(s.scan_until) AS scan_until,
  s.last_attempt_at, s.last_success_at, s.consecutive_failures, s.last_failure_at,
  s.last_error_code, greatest(s.retry_at,r.pause_until) AS retry_at, s.records_seen, s.records_changed
FROM kommo_import.incremental_state s
LEFT JOIN kommo_import.incremental_runs r USING(account_id);

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA kommo_import TO %I',app_role);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE ON kommo_import.incremental_state,kommo_import.incremental_runs TO %I',app_role);
    EXECUTE format('GRANT SELECT ON kommo_import.incremental_health TO %I',app_role);
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='mcp_brain_reader') THEN
    GRANT SELECT ON kommo_import.incremental_health TO mcp_brain_reader;
  END IF;
END
$grants$;

COMMIT;
