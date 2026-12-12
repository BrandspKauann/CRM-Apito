CREATE TABLE crm.mail_campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 180 AND subject !~ '[[:cntrl:]]'),
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 20000),
 active boolean NOT NULL DEFAULT false,
 created_at timestamptz DEFAULT now()
);
CREATE TABLE crm.mail_optouts (email text PRIMARY KEY CHECK(email=lower(trim(email))));
CREATE TABLE crm.mail_queue (
 campaign uuid REFERENCES crm.mail_campaigns NOT NULL,
 contact_id integer NOT NULL,
 email text NOT NULL CHECK(email=lower(trim(email))),
 state text DEFAULT 'pending' NOT NULL CHECK(state IN ('pending','review','accepted','blocked')),
 attempted timestamptz,
 PRIMARY KEY(campaign,email)
);
CREATE INDEX mail_attempts ON crm.mail_queue(attempted);
GRANT SELECT ON crm.mail_campaigns,crm.mail_queue,crm.mail_optouts TO crm_automation_worker;
GRANT UPDATE(state,attempted) ON crm.mail_queue TO crm_automation_worker;
