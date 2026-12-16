BEGIN;
-- Congelar o destino privado provisionado durante a instalação, sem versionar o telefone.
DO $install$
DECLARE destination text;
BEGIN
 SELECT right(phone,11) INTO STRICT destination FROM crm.apitinho
 WHERE id=1 AND right(phone,11) ~ '^[0-9]{7}8267$' AND right(account,11)='11978426658';
 EXECUTE replace($definition$
CREATE OR REPLACE FUNCTION crm.apitinho_quote(rev bigint,last_msg bigint,answer text,details jsonb,brief text,usage_count integer,pdf bytea)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE result text;
BEGIN
 PERFORM 1 FROM crm.apitinho WHERE id=1 AND right(phone,11)=__DESTINATION__ AND right(account,11)='11978426658' AND revision=rev FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM crm.apitinho_status WHERE mode='test' AND suffix='8267' AND enabled AND connected AND state='ai') THEN RETURN 'stale'; END IF;
 IF pdf IS NULL OR octet_length(pdf) NOT BETWEEN 500 AND 2000000 OR substring(pdf from 1 for 5)<>convert_to('%PDF-','UTF8') OR strpos(answer,chr(31))>0 THEN RAISE EXCEPTION 'PDF ou legenda inválida'; END IF;
 result:=crm.apitinho_finish(rev,last_msg,answer,'qualificado','ai',details,brief,usage_count);
 IF result='processed' THEN
 UPDATE crm.whatsapp_outbox o SET document_name='Proposta-Apito-'||last_msg||'.pdf',document_mime_type='application/pdf',document_content=pdf
 FROM crm.apitinho_log l WHERE o.request_id=l.request_id AND l.last_id=last_msg AND l.intent='qualificado' AND o.status='queued' AND o.author='Apitinho' AND l.id=(SELECT max(id) FROM crm.apitinho_log WHERE last_id=last_msg);
 IF NOT FOUND THEN RAISE EXCEPTION 'Falha ao anexar PDF'; END IF;
 END IF;
 RETURN result;
END $$;
$definition$,'__DESTINATION__',quote_literal(destination));
END $install$;
REVOKE ALL ON FUNCTION crm.apitinho_quote(bigint,bigint,text,jsonb,text,integer,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.apitinho_quote(bigint,bigint,text,jsonb,text,integer,bytea) TO apitinho_worker;
COMMIT;
