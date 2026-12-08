BEGIN;
SET LOCAL lock_timeout = '5s';

DO $scope$
BEGIN
  IF current_database() <> 'brain_apito' THEN
    RAISE EXCEPTION 'Execute esta migração somente no banco brain_apito.';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'brain_owner' AND NOT rolsuper AND NOT rolcanlogin)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mcp_brain_reader' AND NOT rolsuper
      AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION 'Confira os papéis brain_owner e mcp_brain_reader antes de publicar as consultas.';
  END IF;
END
$scope$;

CREATE SCHEMA IF NOT EXISTS crm_insights AUTHORIZATION brain_owner;
REVOKE ALL ON SCHEMA crm_insights FROM PUBLIC, mcp_brain_reader;
GRANT USAGE ON SCHEMA crm_insights TO mcp_brain_reader;

CREATE OR REPLACE VIEW crm_insights.leads WITH (security_barrier = true) AS
SELECT id, title, source, contact_name, status, converted_deal_id, created_at
FROM crm.commercial_inbox;

CREATE OR REPLACE VIEW crm_insights.website_leads WITH (security_barrier = true) AS
SELECT i.id, i.title, i.contact_name, i.status, i.converted_deal_id, i.created_at,
  nullif(i.attribution->>'utm_source', '') AS utm_source,
  nullif(i.attribution->>'utm_medium', '') AS utm_medium,
  nullif(i.attribution->>'utm_campaign', '') AS utm_campaign,
  nullif(i.attribution->>'referrer_host', '') AS referrer_host,
  coalesce(i.attribution->'click_signals' ?| ARRAY['gclid','gbraid','wbraid'], false) AS google_click_signal,
  coalesce(i.attribution->'click_signals' ? 'msclkid', false) AS microsoft_click_signal,
  coalesce(i.attribution->'click_signals' ? 'fbclid', false) AS meta_click_signal
FROM crm.commercial_inbox i
WHERE i.source = 'form';

CREATE OR REPLACE VIEW crm_insights.opportunities WITH (security_barrier = true) AS
SELECT d.id, d.name, d.contact AS contact_id, d.company AS company_id, d.amount, d.stage,
  coalesce(p.id, main.id) AS pipeline_id, coalesce(p.name, main.name) AS pipeline_name,
  d.follow_up_on, lead.source AS captured_source, d.lead_origin_override,
  creation.created_at, movement.last_stage_activity_at
FROM crm.deals d
LEFT JOIN crm.commercial_deal_pipelines mapping ON mapping.deal_id = d.id
LEFT JOIN crm.commercial_pipelines p ON p.id = mapping.pipeline_id
LEFT JOIN crm.commercial_pipelines main ON main.is_main
LEFT JOIN LATERAL (
  SELECT i.source FROM crm.commercial_inbox i WHERE i.converted_deal_id = d.id
  ORDER BY i.created_at DESC, i.id DESC LIMIT 1
) lead ON true
LEFT JOIN LATERAL (
  SELECT h.occurred_at AS created_at FROM crm.deal_stage_history h WHERE h.deal_id = d.id AND h.created
  ORDER BY h.occurred_at, h.id LIMIT 1
) creation ON true
LEFT JOIN LATERAL (
  SELECT h.occurred_at AS last_stage_activity_at
  FROM crm.deal_stage_history h WHERE h.deal_id = d.id
  ORDER BY h.occurred_at DESC, h.id DESC LIMIT 1
) movement ON true;

CREATE OR REPLACE VIEW crm_insights.tasks WITH (security_barrier = true) AS
SELECT t.id, t.title, t.kind, t.responsible, t.due_on, t.remind_at,
  t.deal_id, t.contact_id, t.company_id, t.created_at, t.completed_at,
  CASE
    WHEN t.not_done_reason IS NOT NULL THEN 'not_done'
    WHEN t.completed_at IS NOT NULL THEN 'completed'
    ELSE 'open'
  END AS outcome
FROM crm.commercial_tasks t;

CREATE OR REPLACE VIEW crm_insights.opportunity_history WITH (security_barrier = true) AS
SELECT h.id, h.deal_id, h.stage,
  CASE WHEN h.created THEN 'deal_created' ELSE 'stage_changed' END AS activity,
  h.occurred_at
FROM crm.deal_stage_history h;

CREATE OR REPLACE VIEW crm_insights.lead_sources WITH (security_barrier = true) AS
SELECT i.source, f.utm_source, f.utm_medium, f.utm_campaign, f.referrer_host,
  count(*) AS leads_count, min(i.created_at) AS first_lead_at, max(i.created_at) AS last_lead_at
FROM crm.commercial_inbox i LEFT JOIN crm_insights.website_leads f ON f.id = i.id
GROUP BY i.source, f.utm_source, f.utm_medium, f.utm_campaign, f.referrer_host;

CREATE OR REPLACE VIEW crm_insights.operation_events WITH (security_barrier = true) AS
SELECT id, name, venue_id, partner_id, deal_id, contact_id, staffing_event_id,
  starts_at, ends_at, status, proposal_price
FROM crm.operation_events;

CREATE OR REPLACE VIEW crm_insights.inventory WITH (security_barrier = true) AS
SELECT i.id, i.name, i.code, i.category, i.unit, i.quantity, i.reserved,
  i.quantity - i.reserved AS available, i.minimum, i.partner_id, movements.last_movement_at
FROM crm.operation_inventory i
LEFT JOIN (
  SELECT inventory_id, max(created_at) AS last_movement_at
  FROM crm.operation_movements GROUP BY inventory_id
) movements ON movements.inventory_id = i.id;

CREATE OR REPLACE VIEW crm_insights.staffing WITH (security_barrier = true) AS
SELECT e.id AS event_id, e.name AS event_name, e.starts_at, e.ends_at,
  r.id AS role_id, r.name AS role_name, r.capacity, count(a.id) AS assigned_count,
  count(a.id) FILTER (WHERE a.status = 'confirmed') AS confirmed_count,
  count(a.id) FILTER (WHERE a.status = 'declined') AS declined_count,
  count(a.id) FILTER (WHERE a.status = 'invited') AS awaiting_count,
  count(a.id) FILTER (WHERE a.shared_at IS NOT NULL) AS shared_count,
  max(a.responded_at) AS last_response_at
FROM crm.staffing_events e
LEFT JOIN crm.staffing_roles r ON r.event_id = e.id
LEFT JOIN crm.staffing_assignments a ON a.role_id = r.id
GROUP BY e.id, e.name, e.starts_at, e.ends_at, r.id, r.name, r.capacity;

CREATE OR REPLACE VIEW crm_insights.whatsapp_activity WITH (security_barrier = true) AS
SELECT c.id AS conversation_id, c.last_message_at,
  count(m.id) AS messages_count,
  count(m.id) FILTER (WHERE m.direction = 'inbound') AS received_count,
  count(m.id) FILTER (WHERE m.direction = 'outbound') AS sent_count,
  min(m.sent_at) AS oldest_stored_message_at, max(m.sent_at) AS latest_stored_message_at
FROM crm.whatsapp_conversations c
LEFT JOIN crm.whatsapp_messages m ON m.conversation_id = c.id
GROUP BY c.id, c.last_message_at;

-- A source timestamp describes the available evidence, never the freshness of another source.
CREATE OR REPLACE VIEW crm_insights.source_metadata WITH (security_barrier = true) AS
SELECT 'crm_leads'::text AS dataset, 'crm_apito'::text AS source,
  count(*) AS records_count, max(created_at) AS latest_at,
  'lead_created'::text AS timestamp_kind
FROM crm.commercial_inbox
UNION ALL
SELECT 'website_leads','wordpress_form',count(*),max(created_at),'lead_received'
FROM crm.commercial_inbox WHERE source = 'form'
UNION ALL
SELECT 'opportunities','crm_apito',count(*),
  (SELECT max(occurred_at) FROM crm.deal_stage_history),'stage_activity'
FROM crm.deals
UNION ALL
SELECT 'tasks','crm_apito',count(*),max(greatest(created_at, completed_at)),'task_activity'
FROM crm.commercial_tasks
UNION ALL
SELECT 'opportunity_history','crm_apito',count(*),max(occurred_at),'stage_activity'
FROM crm.deal_stage_history
UNION ALL
SELECT 'operation_events','crm_apito',count(*),max(starts_at),'scheduled_event_start'
FROM crm.operation_events
UNION ALL
SELECT 'inventory','crm_apito',count(*),(SELECT max(created_at) FROM crm.operation_movements),'stock_movement'
FROM crm.operation_inventory
UNION ALL
SELECT 'staffing','crm_apito',count(*),max(starts_at),'scheduled_staffing_start'
FROM crm.staffing_events
UNION ALL
SELECT 'whatsapp_activity','whatsapp',count(*),max(last_message_at),'conversation_activity'
FROM crm.whatsapp_conversations
UNION ALL
SELECT 'kommo_leads','kommo',count(*),max(synced_at),'source_sync'
FROM kommo_import.leads
UNION ALL
SELECT 'kommo_tasks','kommo',count(*),max(synced_at),'source_sync'
FROM kommo_import.tasks
UNION ALL
SELECT 'kommo_legacy_sync','kommo',count(*),max(updated_at),'legacy_sync_state'
FROM kommo_import.sync_state
UNION ALL
SELECT 'meeventos_import','meeventos',count(*),NULL::timestamptz,'unrecorded'
FROM crm_enrichment.meeventos_crosswalk;

ALTER VIEW crm_insights.leads OWNER TO brain_owner;
ALTER VIEW crm_insights.website_leads OWNER TO brain_owner;
ALTER VIEW crm_insights.opportunities OWNER TO brain_owner;
ALTER VIEW crm_insights.tasks OWNER TO brain_owner;
ALTER VIEW crm_insights.opportunity_history OWNER TO brain_owner;
ALTER VIEW crm_insights.lead_sources OWNER TO brain_owner;
ALTER VIEW crm_insights.operation_events OWNER TO brain_owner;
ALTER VIEW crm_insights.inventory OWNER TO brain_owner;
ALTER VIEW crm_insights.staffing OWNER TO brain_owner;
ALTER VIEW crm_insights.whatsapp_activity OWNER TO brain_owner;
ALTER VIEW crm_insights.source_metadata OWNER TO brain_owner;

REVOKE ALL ON crm_insights.leads, crm_insights.website_leads, crm_insights.opportunities,
  crm_insights.tasks, crm_insights.opportunity_history, crm_insights.lead_sources,
  crm_insights.operation_events, crm_insights.inventory, crm_insights.staffing,
  crm_insights.whatsapp_activity, crm_insights.source_metadata FROM PUBLIC, mcp_brain_reader;
GRANT SELECT ON crm_insights.leads, crm_insights.website_leads, crm_insights.opportunities,
  crm_insights.tasks, crm_insights.opportunity_history, crm_insights.lead_sources,
  crm_insights.operation_events, crm_insights.inventory, crm_insights.staffing,
  crm_insights.whatsapp_activity, crm_insights.source_metadata TO mcp_brain_reader;
COMMIT;
