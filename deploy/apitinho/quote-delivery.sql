-- Never assume a failed file was sent. Don't retry on a timer or when delivery is uncertain.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $migration$
DECLARE original text:=pg_get_viewdef('crm.apitinho_target'::regclass);
BEGIN
 IF strpos(original,'sentQuote')>0 THEN RETURN; END IF;
 IF md5(original)<>'67ea64224ef8f2697e9acdcd43658ef6' THEN RAISE EXCEPTION 'Revise a versão do destino do agente'; END IF;
 EXECUTE 'CREATE OR REPLACE VIEW crm.apitinho_target AS '|| replace(original,'a.profile,',$patch$
    CASE WHEN a.profile ? 'sentQuote' AND EXISTS (
      SELECT FROM crm.apitinho_log l JOIN crm.whatsapp_outbox o USING(request_id)
      WHERE l.last_id=a.cursor_id AND o.conversation_id=a.conversation_id
        AND l.intent='qualificado' AND o.author='Apitinho'
        AND o.document_name='Proposta-Apito-'||l.last_id||'.pdf'
        AND o.status='failed' AND o.provider_id IS NULL
    ) THEN a.profile - 'sentQuote' ELSE a.profile END AS profile,$patch$);
END $migration$;
SET LOCAL ROLE apitinho_worker;
SELECT count(*) FROM crm.apitinho_target;
COMMIT;
