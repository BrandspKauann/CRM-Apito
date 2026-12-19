BEGIN;
ALTER TABLE crm_auth.sessions ADD COLUMN IF NOT EXISTS device_id uuid DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS agent text, ADD COLUMN IF NOT EXISTS last_seen timestamptz DEFAULT now(),
 ADD COLUMN IF NOT EXISTS verified_at timestamptz;
CREATE TABLE IF NOT EXISTS crm_auth.protection(
 username text PRIMARY KEY, secret text, pending text,pending_session text, expires timestamptz,
 used_step bigint DEFAULT -1, recovery text[] NOT NULL DEFAULT '{}',
 role_name text CHECK(role_name IN ('comercial','producao','financeiro','admin')),
 passkey jsonb, challenge text, deadline timestamptz
);
CREATE TABLE IF NOT EXISTS crm_auth.security_log(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), happened_at timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL, action text NOT NULL, status int NOT NULL
);
CREATE INDEX IF NOT EXISTS security_log_time ON crm_auth.security_log(happened_at DESC);
DO $$ DECLARE r text;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
 EXECUTE format('GRANT SELECT,INSERT,UPDATE ON crm_auth.protection TO %I',r);
 EXECUTE format('GRANT UPDATE(agent,last_seen,verified_at) ON crm_auth.sessions TO %I',r);
 EXECUTE format('GRANT SELECT,INSERT ON crm_auth.security_log TO %I',r);
 END LOOP;
END $$;
DO $$ BEGIN
 IF to_regclass('crm.deal_archives') IS NOT NULL AND EXISTS(SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
   GRANT DELETE ON crm.deal_archives TO brain_crm;
 END IF;
 IF to_regclass('crm.apitinho_status') IS NOT NULL AND EXISTS(SELECT FROM pg_roles WHERE rolname='apitinho_worker') THEN
   EXECUTE 'CREATE OR REPLACE VIEW crm.apitinho_budget AS SELECT (stats->>''tokens'')::bigint AS used FROM crm.apitinho_status';
   GRANT SELECT ON crm.apitinho_budget TO apitinho_worker;
 END IF;
END $$;
COMMIT;
