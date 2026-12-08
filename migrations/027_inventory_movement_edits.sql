BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.operation_movements
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0);

CREATE TABLE IF NOT EXISTS crm.operation_movement_edits (
  movement_id bigint NOT NULL REFERENCES crm.operation_movements(id),
  revision integer NOT NULL CHECK (revision > 0),
  edited_at timestamptz NOT NULL DEFAULT now(),
  edited_by text NOT NULL CHECK (length(btrim(edited_by)) > 0),
  previous_values jsonb NOT NULL CHECK (jsonb_typeof(previous_values) = 'object'),
  new_values jsonb NOT NULL CHECK (jsonb_typeof(new_values) = 'object'),
  PRIMARY KEY (movement_id,revision)
);

REVOKE ALL ON crm.operation_movement_edits FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT UPDATE (event_id,kind,quantity,notes,revision) ON crm.operation_movements TO brain_crm;
    GRANT SELECT,INSERT ON crm.operation_movement_edits TO brain_crm;
  END IF;
END
$grants$;

COMMIT;
