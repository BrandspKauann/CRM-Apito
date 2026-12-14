-- The monitor gets totals and age, never SELECT on individual messages.
CREATE OR REPLACE VIEW crm.whatsapp_inbound_health WITH (security_barrier=true) AS
SELECT c.connected_account_id AS account_id,
       count(*) FILTER (WHERE m.sent_at>=now()-interval '2 minutes')::int AS total,
       count(*) FILTER (WHERE m.sent_at>=now()-interval '2 minutes' AND m.kind='text')::int AS texts,
       count(*) FILTER (WHERE m.sent_at>=now()-interval '2 minutes' AND m.kind='audio')::int AS audio,
       extract(epoch FROM (now()-max(m.sent_at)))::int AS last_age_seconds
FROM crm.whatsapp_connection c
LEFT JOIN crm.whatsapp_conversations w ON w.account_id=c.connected_account_id
LEFT JOIN crm.whatsapp_messages m ON m.conversation_id=w.id AND m.direction='inbound'
WHERE c.id=1 AND c.state='connected'
GROUP BY c.connected_account_id;
REVOKE ALL ON crm.whatsapp_inbound_health FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT SELECT ON crm.whatsapp_inbound_health TO apito_whatsapp;
  END IF;
END $$;
