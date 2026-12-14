-- psql. Isolated schema with only synthetic data. Never change the real connection.
\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA apitinho_sandbox;
GRANT USAGE ON SCHEMA apitinho_sandbox TO brain_crm,apitinho_worker;
SET LOCAL search_path=apitinho_sandbox,pg_catalog;
CREATE TABLE whatsapp_conversations(id integer PRIMARY KEY,account_id text,chat_id text,phone text);
CREATE TABLE whatsapp_messages(id serial PRIMARY KEY,conversation_id integer,provider_id text,direction text,kind text,text text,sent_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE whatsapp_audio_transcripts(conversation_id integer,provider_id text,status text,text text);
CREATE TABLE whatsapp_outbox(id serial PRIMARY KEY,request_id uuid DEFAULT gen_random_uuid() UNIQUE,conversation_id integer,author text, text text,provider_id text,automation_run_id bigint,status text DEFAULT 'queued',created_at timestamptz DEFAULT clock_timestamp(),updated_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE whatsapp_connection(id integer PRIMARY KEY,state text,connected_account_id text,updated_at timestamptz);
-- MIGRATION
INSERT INTO whatsapp_connection VALUES(1,'connected','11000000001',clock_timestamp());
INSERT INTO whatsapp_conversations VALUES
 (1,'11000000001','11000000002@s.whatsapp.net','11000000002'),
 (2,'11000000001','11000000003@s.whatsapp.net','11000000003'),
 (3,'11000000004','11000000002@s.whatsapp.net','11000000002');
INSERT INTO apitinho(account,phone,conversation_id) VALUES ('11000000001','11000000002',1);
INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text,sent_at) VALUES(1,'old','inbound','text','Antiga',now()-interval '1 day');
SELECT apitinho_control('resume','teste');
INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text) VALUES
 (2,'other','inbound','text','Outra pessoa'),(3,'foreign','inbound','text','Outra conta'),
 (1,'1','inbound','text','Oi');
DO $$
DECLARE rev bigint; mid bigint; rid uuid;
BEGIN
 IF (SELECT count(*) FROM apitinho_messages)<>2 OR (SELECT count(*) FROM apitinho_messages WHERE fresh)<>1 THEN RAISE EXCEPTION 'Falha de escopo'; END IF;
 SELECT revision INTO rev FROM apitinho_target;
 SELECT max(id) INTO mid FROM apitinho_messages;
 IF NOT apitinho_reserve(rev,mid) THEN RAISE EXCEPTION 'Reserva'; END IF;
 INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text) VALUES (1,'2','inbound','audio','');
 IF apitinho_finish(rev,mid,'Oi','saudacao','ai','{}','',3)<>'stale' THEN RAISE EXCEPTION 'Ignorou nova mensagem'; END IF;
 SELECT max(id) INTO mid FROM apitinho_messages;
 IF apitinho_finish(rev,mid,'Oi','saudacao','ai','{}','',3)<>'stale' THEN RAISE EXCEPTION 'Não esperou o áudio'; END IF;
 INSERT INTO whatsapp_audio_transcripts VALUES(1,'2','done','Quero um show');
 INSERT INTO whatsapp_outbox(conversation_id,author) VALUES(1,'Apito de Mestre / comunicado');
 INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text) VALUES (1,'3','outbound','text','Celular');
 IF NOT EXISTS(SELECT FROM apitinho_target) THEN RAISE EXCEPTION 'Campanha/telefone pausou a IA'; END IF;
 IF apitinho_finish(rev,mid,'Oi','saudacao','ai','{}','',3)<>'processed' THEN RAISE EXCEPTION 'Não processou'; END IF;
 IF apitinho_finish(rev,mid,'Oi','saudacao','ai','{}','',3)<>'stale' THEN RAISE EXCEPTION 'Duplicou'; END IF;
 SELECT request_id INTO STRICT rid FROM whatsapp_outbox WHERE author='Apitinho' AND conversation_id=1;
 UPDATE whatsapp_outbox SET status='sending' WHERE request_id=rid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Bloqueou resposta correta'; END IF;
 UPDATE whatsapp_outbox SET status='accepted' WHERE request_id=rid;
 INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text) VALUES (1,'4','inbound','text','Outra');
 SELECT revision INTO rev FROM apitinho_target;
 SELECT max(id) INTO mid FROM apitinho_messages;
 IF NOT apitinho_reserve(rev,mid) THEN RAISE EXCEPTION 'Nova reserva'; END IF;
 PERFORM apitinho_finish(rev,mid,'Tudo bem?','saudacao','ai','{}','',1);
 INSERT INTO whatsapp_outbox(conversation_id,author) VALUES(1,'Atendente');
 IF EXISTS(SELECT FROM apitinho_target) OR EXISTS(SELECT FROM whatsapp_outbox WHERE author='Apitinho' AND status='queued') THEN RAISE EXCEPTION 'Humano não assumiu'; END IF;
 IF NOT EXISTS(SELECT FROM whatsapp_outbox WHERE author='Apito de Mestre / comunicado' AND status='queued') THEN RAISE EXCEPTION 'Afetou campanha'; END IF;
 PERFORM apitinho_control('return','teste');
 IF EXISTS(SELECT FROM apitinho_messages WHERE fresh) THEN RAISE EXCEPTION 'Reprocessou histórico'; END IF;
 INSERT INTO whatsapp_messages(conversation_id,provider_id,direction,kind,text) VALUES (1,'5','inbound','text','Pausa');
 SELECT revision INTO rev FROM apitinho_target;
 SELECT max(id) INTO mid FROM apitinho_messages;
 PERFORM apitinho_control('stop','teste');
 IF apitinho_finish(rev,mid,'Oi','saudacao','ai','{}','',1)<>'stale' OR EXISTS(SELECT FROM apitinho_target) THEN RAISE EXCEPTION 'Pausa global'; END IF;
 PERFORM apitinho_control('block','teste');
 PERFORM apitinho_control('resume','teste');
 IF EXISTS(SELECT FROM apitinho_target) THEN RAISE EXCEPTION 'Removeu bloqueio'; END IF;
 PERFORM apitinho_control('return','teste');
 UPDATE whatsapp_connection SET connected_account_id='11000000004';
 IF EXISTS(SELECT FROM apitinho_target) THEN RAISE EXCEPTION 'Outra origem'; END IF;
 UPDATE whatsapp_connection SET connected_account_id='11000000001';
 UPDATE whatsapp_conversations SET chat_id='grupo@g.us' WHERE id=1;
 IF EXISTS(SELECT FROM apitinho_target) THEN RAISE EXCEPTION 'Grupo'; END IF;
END $$;
SET LOCAL ROLE apitinho_worker;
SELECT apitinho_heartbeat(NULL);
SELECT count(*) AS permitted_targets_after_mismatch FROM apitinho_target;
RESET ROLE;
SET LOCAL ROLE brain_crm;
SET LOCAL search_path=apitinho_sandbox,pg_catalog;
SELECT apitinho_control('stop','controle de teste');
SELECT enabled,mode,online,connected,state,stats FROM apitinho_status;
ROLLBACK;
