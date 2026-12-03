BEGIN;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_automation_worker') THEN
    CREATE ROLE crm_automation_worker LOGIN;
  END IF;
END;
$role$;

GRANT CONNECT ON DATABASE brain_apito TO crm_automation_worker;
GRANT USAGE ON SCHEMA crm, brain TO crm_automation_worker;
GRANT SELECT, UPDATE ON crm.automation_flows TO crm_automation_worker;
GRANT SELECT, INSERT, DELETE ON crm.automation_flow_claims TO crm_automation_worker;
GRANT SELECT, INSERT, UPDATE ON crm.automation_flow_runs TO crm_automation_worker;
GRANT USAGE ON SEQUENCE crm.automation_flow_runs_id_seq TO crm_automation_worker;

GRANT SELECT (id, stage, contact, company, next_action) ON crm.deals TO crm_automation_worker;
GRANT UPDATE (stage, next_action) ON crm.deals TO crm_automation_worker;
GRANT SELECT (id, name, enabled, event, action, template_key) ON crm.automation_rules TO crm_automation_worker;
GRANT INSERT (title, kind, responsible, due_on, deal_id, contact_id, company_id, created_by)
  ON crm.commercial_tasks TO crm_automation_worker;
GRANT USAGE ON SEQUENCE crm.commercial_tasks_id_seq TO crm_automation_worker;
GRANT SELECT (deal_id, stage, created, occurred_at) ON crm.deal_stage_history TO crm_automation_worker;
GRANT INSERT (deal_id, stage, created) ON crm.deal_stage_history TO crm_automation_worker;
GRANT USAGE ON SEQUENCE crm.deal_stage_history_id_seq TO crm_automation_worker;

GRANT SELECT (provider, base_url) ON crm.integration_configs TO crm_automation_worker;
GRANT SELECT (id, company, email, phone) ON brain.contacts TO crm_automation_worker;

GRANT USAGE ON SCHEMA kommo_import, crm_enrichment TO crm_automation_worker;
GRANT SELECT (account_id, cursor, stream) ON kommo_import.sync_state TO crm_automation_worker;
GRANT SELECT (account_id, kind, source_id, payload) ON kommo_import.records TO crm_automation_worker;
GRANT SELECT (source, source_id, contact_id) ON crm_enrichment.crm_contact_sources TO crm_automation_worker;
GRANT SELECT (account_id, source_type, source_id, match_result, attributes)
  ON crm_enrichment.meeventos_crosswalk TO crm_automation_worker;

COMMIT;
