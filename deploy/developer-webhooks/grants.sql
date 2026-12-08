-- Run after 029_developer_api.sql, with the worker login already created.
SELECT format('GRANT CONNECT ON DATABASE %I TO crm_developer_webhook',current_database()) \gexec
GRANT USAGE ON SCHEMA crm_developer TO crm_developer_webhook;
GRANT SELECT ON crm_developer.subscriptions TO crm_developer_webhook;
GRANT SELECT, UPDATE, DELETE ON crm_developer.deliveries TO crm_developer_webhook;
GRANT SELECT(expires_at), DELETE ON crm_developer.request_receipts TO crm_developer_webhook;
