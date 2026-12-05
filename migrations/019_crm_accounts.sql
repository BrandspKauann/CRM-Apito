BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS crm_auth;
REVOKE ALL ON SCHEMA crm_auth FROM PUBLIC;

CREATE TABLE IF NOT EXISTS crm_auth.accounts (
  email text PRIMARY KEY CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  password_hash text NOT NULL CHECK (length(password_hash) BETWEEN 32 AND 512),
  two_factor boolean NOT NULL,
  email_verified_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crm_auth.challenges (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{32}$'),
  kind text NOT NULL CHECK (kind IN ('register', 'login')),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  code_digest text NOT NULL CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  pending jsonb NOT NULL CHECK (jsonb_typeof(pending) = 'object'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  UNIQUE (kind, email)
);
CREATE INDEX IF NOT EXISTS auth_challenges_expiry_idx ON crm_auth.challenges(expires_at);

CREATE TABLE IF NOT EXISTS crm_auth.sessions (
  digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
  username text NOT NULL CHECK (length(username) BETWEEN 1 AND 254),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON crm_auth.sessions(expires_at);

CREATE TABLE IF NOT EXISTS crm_auth.rate_limits (
  scope text NOT NULL CHECK (scope ~ '^[a-z0-9-]{1,32}$'),
  key_digest text NOT NULL CHECK (key_digest ~ '^[0-9a-f]{64}$'),
  attempts integer NOT NULL CHECK (attempts > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope, key_digest)
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_expiry_idx ON crm_auth.rate_limits(scope, expires_at);

REVOKE ALL ON ALL TABLES IN SCHEMA crm_auth FROM PUBLIC;

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm', 'crm_app') LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA crm_auth TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT ON crm_auth.accounts TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON crm_auth.sessions TO %I', app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON crm_auth.challenges, crm_auth.rate_limits TO %I', app_role);
  END LOOP;
END
$grants$;

COMMIT;
