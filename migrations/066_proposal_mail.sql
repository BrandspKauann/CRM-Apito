BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.proposal_mail_settings (
  id integer PRIMARY KEY CHECK (id=1),
  host text NOT NULL CHECK (host IN ('smtp.gmail.com','smtp.hostinger.com')),
  port integer NOT NULL CHECK (port IN (465,587)),
  username text NOT NULL CHECK (length(username) BETWEEN 3 AND 254),
  password_encrypted text NOT NULL CHECK (length(password_encrypted) BETWEEN 39 AND 5500),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON crm.proposal_mail_settings FROM PUBLIC;
DO $grant$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT SELECT ON crm.proposal_mail_settings TO %I', app_role);
    EXECUTE format('GRANT INSERT (id,host,port,username,password_encrypted,updated_by),
      UPDATE (host,port,username,password_encrypted,updated_by,updated_at,revision)
      ON crm.proposal_mail_settings TO %I', app_role);
  END LOOP;
END $grant$;
COMMIT;
