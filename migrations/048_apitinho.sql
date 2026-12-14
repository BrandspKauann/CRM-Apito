-- Single-test installation. Only the DBA provisions the exact account/recipient pair.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$ BEGIN
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO apitinho_worker',current_database());
END $$;
CREATE TABLE IF NOT EXISTS crm.apitinho (
  id smallint PRIMARY KEY DEFAULT 1 CHECK(id=1),
  conversation_id integer UNIQUE NOT NULL REFERENCES crm.whatsapp_conversations(id),
  account text NOT NULL CHECK(account ~ '^[1-9][0-9]{9,14}$'),
  phone text NOT NULL CHECK(phone ~ '^[1-9][0-9]{9,14}$' AND phone<>account),
  enabled boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'ai' CHECK(state IN ('ai','blocked','human','qualified')),
  since timestamptz NOT NULL DEFAULT clock_timestamp(),
  revision bigint NOT NULL DEFAULT 0,
  cursor_id bigint NOT NULL DEFAULT 0,
  profile jsonb NOT NULL DEFAULT '{}',
  summary text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT 'gpt-4.1-mini',
  last_error text, heartbeat timestamptz,
  budget_date date, attempts integer NOT NULL DEFAULT 0, tokens bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS crm.apitinho_log (
  id bigserial PRIMARY KEY, happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL, actor text NOT NULL, last_id bigint,
  request_id uuid UNIQUE, intent text, previous_cursor bigint
);
REVOKE ALL ON crm.apitinho,crm.apitinho_log FROM PUBLIC,brain_crm,apitinho_worker;
CREATE OR REPLACE VIEW crm.apitinho_status WITH (security_barrier=true) AS
 SELECT a.enabled,'test'::text AS mode,right(a.phone,4) AS suffix,a.conversation_id AS "conversationId",
   a.state,a.profile,a.summary,a.model,COALESCE(a.heartbeat>now()-interval '60 seconds',false) AS online,
   COALESCE(c.state='connected' AND c.connected_account_id=a.account AND c.updated_at>now()-interval '90 seconds',false) AS connected,
   COALESCE(a.last_error, (SELECT 'envio_pendente_de_revisao' FROM crm.apitinho_log l JOIN crm.whatsapp_outbox o USING(request_id)
      WHERE l.id=(SELECT max(id) FROM crm.apitinho_log WHERE request_id IS NOT NULL) AND o.status IN ('failed','unknown'))) AS "lastError",
   json_build_object('tokens',a.tokens,'replies',(SELECT count(*) FROM crm.apitinho_log l JOIN crm.whatsapp_outbox o USING(request_id)
     WHERE o.status='accepted')) AS stats
 FROM crm.apitinho a LEFT JOIN crm.whatsapp_connection c ON c.id=1;
CREATE OR REPLACE VIEW crm.apitinho_target WITH (security_barrier=true) AS
 SELECT a.conversation_id,a.since,a.cursor_id,a.revision,a.profile,a.summary,a.model
 FROM crm.apitinho a
 JOIN crm.whatsapp_conversations w ON w.id=a.conversation_id AND w.account_id=a.account
   AND w.phone=a.phone AND w.chat_id=a.phone||'@s.whatsapp.net'
 JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=a.account
 WHERE a.enabled AND a.state='ai' AND c.state='connected' AND c.updated_at>now()-interval '90 seconds';
CREATE OR REPLACE VIEW crm.apitinho_messages WITH (security_barrier=true) AS
 SELECT m.id,m.direction,m.sent_at,m.kind,
   CASE WHEN m.kind='audio' THEN t.text ELSE m.text END AS text,t.status AS transcript,
   m.id>a.cursor_id AND m.sent_at>=a.since AND m.direction='inbound' AS fresh
 FROM crm.apitinho_target a JOIN crm.whatsapp_messages m ON m.conversation_id=a.conversation_id
 LEFT JOIN crm.whatsapp_audio_transcripts t ON t.conversation_id=m.conversation_id AND t.provider_id=m.provider_id;
REVOKE ALL ON crm.apitinho_target,crm.apitinho_messages,crm.apitinho_status FROM PUBLIC,brain_crm,apitinho_worker;
GRANT SELECT ON crm.apitinho_status TO brain_crm;
GRANT USAGE ON SCHEMA crm TO apitinho_worker;
GRANT SELECT ON crm.apitinho_target,crm.apitinho_messages TO apitinho_worker;

CREATE OR REPLACE FUNCTION crm.apitinho_control(cmd text, who text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s crm.apitinho%ROWTYPE;
BEGIN
 IF cmd IS NULL OR cmd NOT IN ('stop','resume','takeover','return','block') OR NULLIF(btrim(who),'') IS NULL
 THEN RAISE EXCEPTION 'Comando inválido'; END IF;
 SELECT * INTO STRICT s FROM crm.apitinho WHERE id=1 FOR UPDATE;
 IF (cmd='resume' AND s.enabled) OR (cmd='stop' AND NOT s.enabled) THEN RETURN; END IF;
 UPDATE crm.apitinho SET enabled=CASE cmd WHEN 'resume' THEN true WHEN 'stop' THEN false ELSE enabled END,
   state=CASE cmd WHEN 'takeover' THEN 'human' WHEN 'block' THEN 'blocked' WHEN 'return' THEN 'ai' ELSE state END,
   since=clock_timestamp(),revision=revision+1,last_error=NULL,
   cursor_id=coalesce((SELECT max(id) FROM crm.whatsapp_messages WHERE conversation_id=s.conversation_id),0)
 WHERE id=1;
 UPDATE crm.whatsapp_outbox SET status='failed',updated_at=clock_timestamp()
 WHERE conversation_id=s.conversation_id AND status='queued'
 AND request_id IN (SELECT request_id FROM crm.apitinho_log WHERE request_id IS NOT NULL);
 INSERT INTO crm.apitinho_log(action,actor) VALUES (cmd,left(who,254));
END $$;

-- Human messages take priority, including files. Phone messages never enter the CRM outbox.
CREATE OR REPLACE FUNCTION crm.apitinho_takeover() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.automation_run_id IS NULL AND NEW.author<>'Apito de Mestre / comunicado'
   AND EXISTS(SELECT FROM crm.apitinho WHERE conversation_id=NEW.conversation_id AND state='ai')
   AND NOT EXISTS(SELECT FROM crm.apitinho_log WHERE request_id=NEW.request_id)
 THEN PERFORM crm.apitinho_control('takeover',NEW.author); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS apitinho_manual ON crm.whatsapp_outbox;
CREATE TRIGGER apitinho_manual AFTER INSERT ON crm.whatsapp_outbox FOR EACH ROW EXECUTE FUNCTION crm.apitinho_takeover();

CREATE OR REPLACE FUNCTION crm.apitinho_heartbeat(problem text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 -- Never let an obsolete reply hold up the shared dispatcher.
 UPDATE crm.whatsapp_outbox o SET status='failed',updated_at=clock_timestamp()
 FROM crm.apitinho_log l,crm.apitinho a
 WHERE o.request_id=l.request_id AND o.conversation_id=a.conversation_id AND o.status='queued'
 AND (o.created_at<clock_timestamp()-interval '90 seconds' OR NOT a.enabled OR a.since>l.happened_at
   OR EXISTS (SELECT FROM crm.whatsapp_messages m WHERE m.conversation_id=a.conversation_id
      AND m.direction='inbound' AND m.id>l.last_id AND m.sent_at>=a.since));
 UPDATE crm.apitinho SET heartbeat=clock_timestamp(),
  last_error=CASE WHEN problem IN ('ia','limite','transcricao','envio') THEN problem ELSE last_error END WHERE id=1;
END $$;
CREATE OR REPLACE FUNCTION crm.apitinho_reserve(rev bigint, last_msg bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE today date := (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
 UPDATE crm.apitinho SET budget_date=today,attempts=CASE WHEN budget_date=today THEN attempts+1 ELSE 1 END
 WHERE id=1 AND enabled AND state='ai' AND revision=rev AND cursor_id<last_msg AND
   (budget_date IS DISTINCT FROM today OR attempts<150)
   AND last_msg=(SELECT max(id) FROM crm.apitinho_messages WHERE fresh);
 RETURN FOUND;
END $$;

-- Only this function can enqueue a response. No phone, account, conversation or arbitrary author parameters.
CREATE OR REPLACE FUNCTION crm.apitinho_finish(rev bigint,last_msg bigint,answer text,category text,
  next_state text,details jsonb,brief text,usage_count int) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s crm.apitinho%ROWTYPE; rid uuid; last_seen timestamptz;
BEGIN
 SELECT * INTO STRICT s FROM crm.apitinho WHERE id=1 FOR UPDATE;
 UPDATE crm.apitinho SET tokens=tokens+greatest(0,least(usage_count,50000)),heartbeat=clock_timestamp() WHERE id=1;
 IF NOT s.enabled OR s.state<>'ai' OR s.revision IS DISTINCT FROM rev OR last_msg IS NULL OR last_msg<=s.cursor_id
   OR NOT EXISTS(SELECT FROM crm.apitinho_target) THEN RETURN 'stale'; END IF;
 SELECT max(sent_at) INTO last_seen FROM crm.apitinho_messages WHERE fresh;
 IF last_seen IS NULL OR last_seen<clock_timestamp()-interval '5 minutes'
   OR s.budget_date IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date OR s.attempts<1
   OR last_msg IS DISTINCT FROM (SELECT max(id) FROM crm.apitinho_messages WHERE fresh)
   OR EXISTS(SELECT FROM crm.apitinho_messages WHERE fresh AND kind='audio' AND coalesce(transcript,'') NOT IN ('done','unavailable'))
 THEN RETURN 'stale'; END IF;
 IF next_state IS NULL OR next_state NOT IN ('ai','human','blocked','qualified') OR
   (next_state<>'blocked' AND coalesce(length(btrim(answer)),0) NOT BETWEEN 1 AND 360)
   OR jsonb_typeof(details)<>'object' OR length(details::text)>4096 OR length(brief)>500
 THEN RAISE EXCEPTION 'Resultado inválido'; END IF;
 IF next_state<>'blocked' THEN rid:=gen_random_uuid(); END IF;
 INSERT INTO crm.apitinho_log(action,actor,last_id,request_id,intent,previous_cursor)
 VALUES ('decision','Apitinho',last_msg,rid,left(category,32),s.cursor_id);
 IF rid IS NOT NULL THEN
   INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author)
   VALUES(rid,s.conversation_id,answer,'Apitinho');
 END IF;
 UPDATE crm.apitinho SET cursor_id=last_msg,revision=revision+1,state=next_state,
   profile=details,summary=brief,last_error=NULL WHERE id=1;
 RETURN 'processed';
END $$;

-- Final guard at dequeue. Never redirect a stale reply to a different account or a changed destination.
CREATE OR REPLACE FUNCTION crm.apitinho_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE event crm.apitinho_log%ROWTYPE;
BEGIN
 SELECT * INTO event FROM crm.apitinho_log WHERE request_id=NEW.request_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NOT EXISTS(
  SELECT FROM crm.apitinho a JOIN crm.whatsapp_conversations w ON w.id=a.conversation_id
  JOIN crm.whatsapp_connection c ON c.id=1 AND c.connected_account_id=a.account
  WHERE a.enabled AND a.cursor_id=event.last_id AND a.since<=event.happened_at
   AND w.id=NEW.conversation_id AND w.phone=a.phone AND w.account_id=a.account
   AND w.chat_id=a.phone||'@s.whatsapp.net' AND c.state='connected' AND c.updated_at>now()-interval '90 seconds'
   AND NEW.created_at>now()-interval '90 seconds'
   AND NOT EXISTS(SELECT FROM crm.whatsapp_messages m WHERE m.conversation_id=w.id AND m.direction='inbound'
     AND m.id>event.last_id AND m.sent_at>=a.since)
 ) THEN RETURN NULL; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS apitinho_guard ON crm.whatsapp_outbox;
CREATE TRIGGER apitinho_guard BEFORE UPDATE OF status ON crm.whatsapp_outbox FOR EACH ROW
 WHEN(OLD.status='queued' AND NEW.status='sending' AND OLD.author='Apitinho') EXECUTE FUNCTION crm.apitinho_guard();
REVOKE ALL ON FUNCTION crm.apitinho_control(text,text),crm.apitinho_takeover(),crm.apitinho_guard(),
 crm.apitinho_heartbeat(text),crm.apitinho_reserve(bigint,bigint),
 crm.apitinho_finish(bigint,bigint,text,text,text,jsonb,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.apitinho_control(text,text) TO brain_crm;
GRANT EXECUTE ON FUNCTION crm.apitinho_heartbeat(text),crm.apitinho_reserve(bigint,bigint),
 crm.apitinho_finish(bigint,bigint,text,text,text,jsonb,text,int) TO apitinho_worker;
COMMIT;
