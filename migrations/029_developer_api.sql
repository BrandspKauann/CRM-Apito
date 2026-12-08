BEGIN;
SET LOCAL lock_timeout='5s';

CREATE SCHEMA IF NOT EXISTS crm_developer;
REVOKE ALL ON SCHEMA crm_developer FROM PUBLIC;

CREATE TABLE IF NOT EXISTS crm_developer.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL,
  name text NOT NULL,
  prefix text NOT NULL,
  digest text UNIQUE NOT NULL,
  scopes text[] NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS crm_developer.receivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL,
  name text NOT NULL,
  operations text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS crm_developer.subscriptions (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  authorization_ciphertext text,
  events text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS developer_subscription_events
  ON crm_developer.subscriptions USING gin(events) WHERE active AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS crm_developer.rate_limits (
  source text NOT NULL,
  credential_id uuid NOT NULL,
  window_start timestamptz NOT NULL,
  requests integer NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(source,credential_id)
);

CREATE TABLE IF NOT EXISTS crm_developer.request_receipts (
  source text NOT NULL,
  credential_id uuid NOT NULL,
  request_key text NOT NULL,
  request_hash text NOT NULL,
  response_status integer,
  response_body jsonb,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
  PRIMARY KEY(source,credential_id,request_key)
);
CREATE INDEX IF NOT EXISTS developer_receipt_expiry ON crm_developer.request_receipts(expires_at);

CREATE TABLE IF NOT EXISTS crm_developer.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES crm_developer.subscriptions(id),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','delivered','failed','canceled')),
  attempts integer NOT NULL DEFAULT 0,
  last_status integer,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS developer_deliveries_due ON crm_developer.deliveries(next_attempt_at)
  WHERE status='pending' OR status='sending';
CREATE INDEX IF NOT EXISTS developer_deliveries_subscription ON crm_developer.deliveries(subscription_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS developer_deliveries_created ON crm_developer.deliveries(created_at);

CREATE OR REPLACE FUNCTION crm_developer.emit_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,crm_developer
AS $body$
DECLARE
  resource text := TG_ARGV[0];
  event_prefix text := TG_ARGV[1];
  verb text := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END;
  types text[];
  event_name text;
  new_row jsonb;
  old_row jsonb;
  item_id text;
  details jsonb;
BEGIN
  types := ARRAY[event_prefix || verb];
  IF resource='opportunities' AND TG_OP='UPDATE' THEN
    types := array_append(types,'opportunity.stage_changed');
  ELSIF resource='tasks' AND TG_OP='UPDATE' THEN
    types := array_append(types,'task.completed');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM crm_developer.subscriptions s
    WHERE s.active AND s.revoked_at IS NULL AND s.events && types
  ) THEN RETURN NULL; END IF;

  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
  IF TG_OP='UPDATE' THEN
    IF old_row=new_row THEN RETURN NULL; END IF;
    IF resource='opportunities' AND (old_row->>'stage') IS NOT DISTINCT FROM (new_row->>'stage') THEN
      types := array_remove(types,'opportunity.stage_changed');
    ELSIF resource='tasks' AND ((new_row->>'completed_at') IS NULL OR (new_row->>'not_done_reason') IS NOT NULL
      OR ((old_row->>'completed_at') IS NOT NULL AND (old_row->>'not_done_reason') IS NULL)) THEN
      types := array_remove(types,'task.completed');
    END IF;
  END IF;
  item_id := coalesce(new_row->>'id',old_row->>'id');

  FOREACH event_name IN ARRAY types LOOP
    details := '{}'::jsonb;
    IF event_name='opportunity.stage_changed' THEN
      details := jsonb_build_object('previous_stage',old_row->>'stage','stage',new_row->>'stage');
    ELSIF resource IN ('leads','events','staffing_assignments') THEN
      details := jsonb_strip_nulls(jsonb_build_object('status',coalesce(new_row->>'status',old_row->>'status')));
    ELSIF resource='inventory_movements' THEN
      details := jsonb_strip_nulls(jsonb_build_object('inventory_id',coalesce(new_row->'inventory_id',old_row->'inventory_id')));
    END IF;
    INSERT INTO crm_developer.deliveries(subscription_id,payload)
    SELECT s.id, event.payload
    FROM crm_developer.subscriptions s
    CROSS JOIN (SELECT jsonb_build_object(
      'id',gen_random_uuid(),'event',event_name,'resource',resource,
      'resource_id',item_id::bigint,'occurred_at',statement_timestamp(),'data',details
    ) AS payload OFFSET 0) event
    WHERE s.active AND s.revoked_at IS NULL AND s.events @> ARRAY[event_name];
  END LOOP;
  RETURN NULL;
END;
$body$;
REVOKE ALL ON FUNCTION crm_developer.emit_changes() FROM PUBLIC;

DROP TRIGGER IF EXISTS developer_webhooks ON brain.contacts;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON brain.contacts
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('contacts','contact.');
DROP TRIGGER IF EXISTS developer_webhooks ON brain.companies;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON brain.companies
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('companies','company.');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.deals;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON crm.deals
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('opportunities','opportunity.');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.commercial_tasks;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON crm.commercial_tasks
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('tasks','task.');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.commercial_inbox;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON crm.commercial_inbox
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('leads','lead.');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.operation_events;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OR DELETE ON crm.operation_events
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('events','event.');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.operation_movements;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE ON crm.operation_movements
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('inventory_movements','inventory.movement_');
DROP TRIGGER IF EXISTS developer_webhooks ON crm.staffing_assignments;
CREATE TRIGGER developer_webhooks AFTER INSERT OR UPDATE OF status ON crm.staffing_assignments
  FOR EACH ROW EXECUTE FUNCTION crm_developer.emit_changes('staffing_assignments','staffing.assignment_');

DO $grants$
DECLARE app_role text;
BEGIN
  FOR app_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('brain_crm','crm_app') LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA crm_developer TO %I',app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA crm_developer TO %I',app_role);
    EXECUTE format('GRANT DELETE ON crm_developer.request_receipts TO %I',app_role);
  END LOOP;
END
$grants$;

COMMIT;
