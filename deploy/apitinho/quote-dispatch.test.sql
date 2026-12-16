-- Execute in a test session after quote-dispatch.sql. No network calls or real outbox changes.
BEGIN;
CREATE TEMP TABLE whatsapp_outbox (LIKE crm.whatsapp_outbox);
CREATE TEMP TABLE apitinho AS SELECT id,enabled,account,phone,conversation_id,state,since,cursor_id FROM crm.apitinho WHERE false;
CREATE TEMP TABLE whatsapp_conversations AS SELECT id,account_id,phone FROM crm.whatsapp_conversations WHERE false;
CREATE TEMP TABLE apitinho_log AS SELECT request_id,last_id,action,actor,intent,happened_at FROM crm.apitinho_log WHERE false;
CREATE TEMP TABLE whatsapp_messages AS SELECT id,conversation_id,direction,sent_at FROM crm.whatsapp_messages WHERE false;
CREATE TEMP TABLE apitinho_status AS SELECT 'test' mode,true enabled,'8267' suffix,true connected;
INSERT INTO apitinho SELECT id,true,account,phone,conversation_id,'ai',now()-interval '2 minutes',1 FROM crm.apitinho WHERE id=1;
INSERT INTO whatsapp_conversations SELECT conversation_id,account,phone FROM apitinho;
INSERT INTO whatsapp_messages SELECT 1,conversation_id,'inbound',now() FROM apitinho;
INSERT INTO apitinho_log VALUES(gen_random_uuid(),1,'decision','Apitinho','qualificado',now());
DO $$ BEGIN
 EXECUTE replace(pg_get_functiondef('crm.hold_commercial_dispatch()'::regprocedure),'crm.','pg_temp.');
END $$;
CREATE TRIGGER test_dispatch BEFORE UPDATE OF status ON pg_temp.whatsapp_outbox FOR EACH ROW WHEN (NEW.status='sending') EXECUTE FUNCTION pg_temp.hold_commercial_dispatch();
DO $checks$
DECLARE t text; allowed boolean;
BEGIN
FOREACH t IN ARRAY ARRAY['valid','text','automation','author','other','filename','badpdf','otherMode','disconnected','stale','inactive','wrongIntent','wrongPhone','wrongRequest','previouslySent'] LOOP
 DELETE FROM pg_temp.whatsapp_outbox;
 UPDATE pg_temp.apitinho_status SET connected=t<>'disconnected',mode=case when t='otherMode' then 'public' else 'test' end;
 UPDATE pg_temp.apitinho SET state=case when t='inactive' then 'human' else 'ai' end;
 UPDATE pg_temp.apitinho_log SET intent=case when t='wrongIntent' then 'saudacao' else 'qualificado' end;
 UPDATE pg_temp.whatsapp_conversations SET phone=case when t='wrongPhone' then '123' else (select phone from pg_temp.apitinho) end;
 INSERT INTO pg_temp.whatsapp_outbox(id,request_id,conversation_id,text,author,status,created_at,updated_at,document_name,document_content,document_mime_type)
 SELECT 1,request_id,conversation_id,'Teste','Apitinho','queued',clock_timestamp(),clock_timestamp(),'Proposta-Apito-1.pdf',convert_to('%PDF-'||repeat('X',999),'UTF8'),'application/pdf' FROM pg_temp.apitinho_log,pg_temp.apitinho;
 IF t='other' THEN
 INSERT INTO pg_temp.whatsapp_conversations SELECT 99999,account,'123' FROM pg_temp.apitinho;
 UPDATE pg_temp.whatsapp_outbox SET conversation_id=99999;
 ELSIF t='wrongRequest' THEN UPDATE pg_temp.whatsapp_outbox SET request_id=gen_random_uuid();
 ELSIF t='previouslySent' THEN UPDATE pg_temp.whatsapp_outbox SET provider_id='mock';
 ELSIF t='text' THEN UPDATE pg_temp.whatsapp_outbox SET document_name=null,document_content=null,document_mime_type=null;
 ELSIF t='automation' THEN UPDATE pg_temp.whatsapp_outbox SET automation_run_id=1;
 ELSIF t='author' THEN UPDATE pg_temp.whatsapp_outbox SET author='outro';
 ELSIF t='filename' THEN UPDATE pg_temp.whatsapp_outbox SET document_name='outro.pdf';
 ELSIF t='badpdf' THEN UPDATE pg_temp.whatsapp_outbox SET document_content=convert_to('not a pdf','UTF8');
 ELSIF t='stale' THEN UPDATE pg_temp.whatsapp_outbox SET created_at=now()-interval '2 minutes';
 END IF;
 UPDATE pg_temp.whatsapp_outbox SET status='sending';
 allowed:=FOUND;
 IF allowed IS DISTINCT FROM (t IN ('valid','text')) THEN RAISE EXCEPTION 'unexpected % %',t,allowed; END IF;
END LOOP;
END $checks$;
ROLLBACK;
