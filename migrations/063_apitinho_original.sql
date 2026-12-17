BEGIN;
-- A consulta só existe para o atendente ativo, dentro da mesma conversa e jornada.
CREATE OR REPLACE FUNCTION crm.apitinho_original(rev bigint, journey_key uuid, signature_key text)
RETURNS TABLE(code text, document bytea, plan jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p.code,p.document,j.plan
 FROM crm.apitinho_target a
 JOIN crm.apitinho_event_jobs j ON j.conversation_id=a.conversation_id
 JOIN crm.deal_proposals p ON p.id=j.proposal_id
 JOIN crm.deals d ON d.id=p.deal_id
 JOIN crm.whatsapp_conversations c ON c.id=a.conversation_id
 JOIN crm.deal_proposal_deliveries v ON v.proposal_id=p.id AND v.channel='whatsapp'
  AND v.status='sent' AND v.outbox_id=j.outbox_id AND crm.event_phone(v.destination)=crm.event_phone(c.phone)
 WHERE a.revision=rev AND j.journey=journey_key AND j.signature=signature_key
   AND j.state='done' AND p.decision IS NULL AND p.sent_at IS NOT NULL
   AND p.valid_until>=(now() AT TIME ZONE 'America/Sao_Paulo')::date
   AND d.stage IN ('Prospecção','Em contato','Proposta')
   AND NOT EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=d.id)
   AND NOT EXISTS(SELECT FROM crm.deal_event_links WHERE deal_id=d.id)
   AND NOT EXISTS(SELECT FROM crm.deal_proposals WHERE deal_id=d.id AND version>p.version)
 ORDER BY j.last_msg DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION crm.apitinho_original(bigint,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.apitinho_original(bigint,uuid,text) TO apitinho_worker;
COMMIT;
