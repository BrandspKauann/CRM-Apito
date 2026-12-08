BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS crm_insights;
REVOKE ALL ON SCHEMA crm_insights FROM PUBLIC;

CREATE TABLE IF NOT EXISTS crm.integration_report_snapshots (
  provider text NOT NULL,
  report_type text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  captured_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (provider, report_type, period_start, period_end),
  CHECK (
    (provider = 'google-analytics' AND report_type IN ('marketing', 'lead_origins', 'preview'))
    OR (provider IN ('google-search-console', 'google-ads') AND report_type IN ('marketing', 'preview'))
    OR (provider = 'meeventos' AND report_type = 'preview')
  ),
  CHECK (period_start <= period_end),
  CHECK (
    jsonb_typeof(payload) = 'object'
    AND payload ?& ARRAY['status', 'metrics']
    AND payload - ARRAY['status', 'metrics', 'currency'] = '{}'::jsonb
    AND payload->'status' IN ('"ok"'::jsonb, '"empty"'::jsonb)
    AND jsonb_typeof(payload->'metrics') = 'object'
    AND (payload->'metrics') - ARRAY[
      'sessions','users','views','keyEvents','leadEvents','sampledSessions','sampledRows',
      'clicks','impressions','ctr','position','cost','conversions','cpc','cpa',
      'sampledClients','sampledEvents','sampleLimit'
    ] = '{}'::jsonb
    AND NOT jsonb_path_exists(payload, 'strict $.metrics.* ? (@.type() != "number" && @.type() != "null")')
    AND (
      NOT (payload ? 'currency')
      OR (provider = 'google-ads' AND jsonb_typeof(payload->'currency') = 'string' AND payload->>'currency' ~ '^[A-Z]{3}$')
    )
  )
);

REVOKE ALL ON TABLE crm.integration_report_snapshots FROM PUBLIC;
CREATE INDEX IF NOT EXISTS integration_report_snapshots_recent
  ON crm.integration_report_snapshots (captured_at DESC);

CREATE OR REPLACE VIEW crm_insights.integration_reports WITH (security_barrier = true) AS
SELECT provider, report_type, period_start, period_end, captured_at, payload
FROM crm.integration_report_snapshots;
REVOKE ALL ON TABLE crm_insights.integration_reports FROM PUBLIC;

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON crm.integration_report_snapshots TO %I', app_role);
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mcp_brain_reader') THEN
    GRANT USAGE ON SCHEMA crm_insights TO mcp_brain_reader;
    GRANT SELECT ON crm_insights.integration_reports TO mcp_brain_reader;
  END IF;
END
$grants$;

COMMIT;
