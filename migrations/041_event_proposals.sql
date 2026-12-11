BEGIN;
CREATE TABLE IF NOT EXISTS crm.event_proposals (
 id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_id int NOT NULL REFERENCES crm.operation_events(id),
 version int NOT NULL, code text NOT NULL UNIQUE, request_id uuid NOT NULL UNIQUE,
 contact_id int NOT NULL REFERENCES brain.contacts(id),
 valid_until date NOT NULL, snapshot jsonb NOT NULL, document bytea NOT NULL,
 token_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
 created_by text NOT NULL, decision text CHECK(decision IN ('approved','changes','declined')),
 decided_by text, decided_at timestamptz, UNIQUE(event_id,version)
);
CREATE TABLE IF NOT EXISTS crm.event_proposal_deliveries (
 request_id uuid PRIMARY KEY, proposal_id int NOT NULL REFERENCES crm.event_proposals(id),
 channel text NOT NULL CHECK(channel IN ('email','whatsapp')), destination text NOT NULL,
 author text NOT NULL, status text NOT NULL, detail text NOT NULL DEFAULT '',
 outbox_id bigint, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS event_proposal_deliveries_proposal ON crm.event_proposal_deliveries(proposal_id);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='brain_crm') THEN
 GRANT SELECT,INSERT,UPDATE ON crm.event_proposals,crm.event_proposal_deliveries TO brain_crm;
 GRANT SELECT,USAGE ON SEQUENCE crm.event_proposals_id_seq TO brain_crm;
END IF; END $$;
COMMIT;
