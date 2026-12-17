BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE VIEW crm.event_team_delivery AS
 SELECT i.assignment_id,i.fee,i.phone IS NOT NULL AS via_wa,i.email IS NOT NULL AS via_email,
    CASE WHEN w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL THEN w.updated_at END wa_sent,
    CASE WHEN m.status='sent' THEN m.sent_at END mail_sent,
    CASE WHEN w.status='accepted' OR m.status='sent' THEN 'sent'
      WHEN w.status='unknown' OR m.status='unknown' THEN 'unknown'
      WHEN coalesce(w.status,'failed')='failed' AND coalesce(m.status,'failed')='failed' THEN 'failed'
      ELSE 'pending' END AS delivery
 FROM crm.event_invitations i
 LEFT JOIN crm.whatsapp_outbox w ON w.id=i.wa_invite LEFT JOIN crm.event_comm_jobs m ON m.id=i.mail_invite;
CREATE OR REPLACE VIEW crm.event_group_status AS
 SELECT (payload->>'staffingEventId')::integer AS staffing_id,status
 FROM crm.event_comm_jobs WHERE kind='group';

-- Um único ponto de entrada para o ganho no kanban e o aceite do PDF.
CREATE TABLE IF NOT EXISTS crm.event_waiting_schedule (
 event_id int PRIMARY KEY REFERENCES crm.operation_events(id) ON DELETE CASCADE
);
REVOKE ALL ON crm.event_waiting_schedule FROM PUBLIC;
CREATE OR REPLACE FUNCTION crm.event_team_on_win() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE sid integer; eid integer;
BEGIN
 IF TG_TABLE_NAME='deal_event_links' THEN
   eid:=NEW.event_id;
   INSERT INTO crm.event_waiting_schedule VALUES(eid) ON CONFLICT DO NOTHING;
 ELSE
   eid:=NEW.id;
   IF NOT EXISTS(SELECT FROM crm.event_waiting_schedule WHERE event_id=eid) THEN RETURN NEW; END IF;
 END IF;
 sid:=crm.prepare_won_team(eid);
 IF sid IS NOT NULL THEN
  INSERT INTO crm.event_comm_jobs(kind,payload,dedupe_key)
   SELECT 'group',jsonb_build_object('staffingEventId',sid,'subject',
      crm.event_group_name(coalesce(nullif(p.snapshot->>'tipoEvento',''),s.name),s.starts_at)),
      'group:'||sid
   FROM crm.staffing_events s JOIN crm.deal_event_links l ON l.event_id=eid
   LEFT JOIN crm.deal_proposals p ON p.id=l.proposal_id
   WHERE s.id=sid AND s.starts_at>now() AND s.group_url=''
    AND NOT EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=l.deal_id)
   ON CONFLICT DO NOTHING;
  DELETE FROM crm.event_waiting_schedule WHERE event_id=eid;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS event_team_on_win ON crm.deal_event_links;
CREATE TRIGGER event_team_on_win AFTER INSERT ON crm.deal_event_links FOR EACH ROW EXECUTE FUNCTION crm.event_team_on_win();
DROP TRIGGER IF EXISTS event_team_after_schedule ON crm.operation_events;
CREATE TRIGGER event_team_after_schedule AFTER UPDATE OF starts_at,ends_at,status ON crm.operation_events
 FOR EACH ROW WHEN (NEW.status='confirmed' AND NEW.starts_at IS NOT NULL AND NEW.ends_at IS NOT NULL)
 EXECUTE FUNCTION crm.event_team_on_win();

CREATE OR REPLACE FUNCTION crm.event_mail(aid integer,addr text,body text,category text,unique_key text)
 RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE jid bigint;
BEGIN
 INSERT INTO crm.event_comm_jobs(kind,payload,dedupe_key)
 VALUES('email',jsonb_build_object('to',addr,'text',body,'assignmentId',aid,'kind',category,
  'replyKey',gen_random_uuid(),'subject',
  (CASE category WHEN 'invite' THEN 'Convite para a equipe' WHEN 'group' THEN 'Participação confirmada' ELSE 'Resposta ao convite' END)
   ||' · Apito de Mestre #'||aid),unique_key)
 ON CONFLICT(dedupe_key) DO NOTHING RETURNING id INTO jid;
 RETURN jid;
END $$;

-- Nunca envia para o grupo, sessão secundária, ou conversa de outro profissional.
CREATE OR REPLACE FUNCTION crm.event_wa(cid integer,number_key text,body text,actor text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE acct text; chat integer; outbound integer;
BEGIN
 IF EXISTS(SELECT FROM pg_trigger WHERE tgrelid='crm.whatsapp_outbox'::regclass
    AND tgname IN ('hold_commercial_enqueue','hold_commercial_dispatch') AND tgenabled<>'D') THEN RETURN NULL; END IF;
 SELECT connected_account_id INTO acct FROM crm.whatsapp_connection WHERE id=1 AND state='connected'
  AND updated_at>=now()-interval '90 seconds' AND connected_account_id ~ '^[0-9]{10,15}$';
 IF acct IS NULL OR number_key IS NULL OR number_key!~'^[1-9][0-9]{7,14}$' THEN RETURN NULL; END IF;
 INSERT INTO crm.whatsapp_conversations(account_id,chat_id,phone,contact_id,last_message_at)
  VALUES (acct,number_key||'@s.whatsapp.net',number_key,cid,now()) ON CONFLICT(account_id,chat_id) DO NOTHING;
 SELECT id INTO chat FROM crm.whatsapp_conversations WHERE account_id=acct
  AND chat_id=number_key||'@s.whatsapp.net' AND phone=number_key AND (contact_id IS NULL OR contact_id=cid);
 IF chat IS NULL THEN RETURN NULL; END IF;
 INSERT INTO crm.whatsapp_outbox(request_id,conversation_id,text,author)
  VALUES(gen_random_uuid(),chat,body,left(actor,254)) RETURNING id INTO outbound;
 RETURN outbound;
END $$;

CREATE OR REPLACE FUNCTION crm.event_invite(eid int,rid int,cid int,price numeric,wa boolean,mail boolean,
 body text,actor text) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE slot record; aid int; old_delivery text; tel text; addr text; wa_id int; mail_id bigint;
BEGIN
 IF price IS NULL OR price<0 OR price>99999999.99 OR round(price,2)<>price OR NOT (wa OR mail)
   OR length(btrim(body)) NOT BETWEEN 10 AND 3800 OR body ~* '(https?://|www\.|wa\.me/|chat\.whatsapp\.com|[[:alnum:]-]+\.(com|net|br|app|org|io)([^[:alnum:]]|$))'
   OR body !~* '\mconfirmo\M' OR body !~* '\mrecuso\M' THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='Confira o cachê e o texto do convite, sem links.'; END IF;
 PERFORM pg_advisory_xact_lock(1735611759,rid);
 PERFORM pg_advisory_xact_lock(1735611760,cid);
 SELECT r.capacity,r.event_id,s.starts_at,s.ends_at INTO slot
 FROM crm.operation_events e JOIN crm.staffing_events s ON s.id=e.staffing_event_id
 JOIN crm.staffing_roles r ON r.event_id=s.id JOIN crm.deal_event_links l ON l.event_id=e.id
 WHERE e.id=eid AND e.status='confirmed' AND r.id=rid AND s.starts_at>now()
  AND s.starts_at=e.starts_at AND s.ends_at=e.ends_at FOR UPDATE OF e;
 IF NOT FOUND THEN RAISE EXCEPTION 'Confira a data e a escala do evento ganho.'; END IF;
 SELECT CASE WHEN wa THEN crm.event_phone(c.phone) END,CASE WHEN mail THEN lower(btrim(c.email)) END
  INTO tel,addr FROM crm.staffing_cast m JOIN brain.contacts c ON c.id=m.contact_id
  WHERE m.active AND c.id=cid AND c.merged_into IS NULL FOR SHARE OF m;
 IF NOT FOUND OR (wa AND tel IS NULL) OR (mail AND (addr IS NULL OR addr !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'))
 THEN RAISE EXCEPTION 'Confira os canais de contato desse profissional ativo.'; END IF;
 IF NOT EXISTS(SELECT FROM crm.event_comm_state WHERE id=1 AND ready_at>now()-interval '90 seconds'
   AND (NOT mail OR email) AND (NOT wa OR evolution)) THEN RAISE EXCEPTION 'Canal de resposta indisponível. Confira a conexão.'; END IF;
 IF (SELECT count(*) FROM crm.staffing_assignments a LEFT JOIN crm.event_team_delivery v ON v.assignment_id=a.id
  WHERE a.role_id=rid AND (a.status='confirmed' OR (a.status='invited' AND (v.delivery IN ('pending','sent','unknown') OR a.shared_at IS NOT NULL))))>=slot.capacity
   THEN RAISE EXCEPTION 'Todas as vagas já têm confirmação ou convite em aberto.'; END IF;
 IF EXISTS(SELECT FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
    JOIN crm.staffing_events s ON s.id=r.event_id LEFT JOIN crm.event_team_delivery v ON v.assignment_id=a.id
    WHERE a.contact_id=cid AND ((a.status='confirmed' AND s.starts_at<slot.ends_at AND s.ends_at>slot.starts_at)
      OR (s.id=slot.event_id AND a.status='invited' AND (v.delivery IN ('sent','pending','unknown') OR a.shared_at IS NOT NULL))))
    THEN RAISE EXCEPTION 'O profissional já recebeu um convite ou tem conflito de horário.'; END IF;
 SELECT a.id,v.delivery INTO aid,old_delivery FROM crm.staffing_assignments a LEFT JOIN crm.event_team_delivery v ON v.assignment_id=a.id
 WHERE a.role_id=rid AND a.contact_id=cid AND a.status='invited' FOR UPDATE OF a;
 IF aid IS NULL THEN
  INSERT INTO crm.staffing_assignments(role_id,contact_id) VALUES(rid,cid) ON CONFLICT DO NOTHING RETURNING id INTO aid;
  IF aid IS NULL THEN RAISE EXCEPTION 'Já existe uma resposta deste profissional.'; END IF;
 ELSIF old_delivery='failed' THEN
  DELETE FROM crm.event_invitations WHERE assignment_id=aid;
 END IF;
 UPDATE crm.staffing_assignments SET invite_hash=NULL,link_prepared_at=NULL WHERE id=aid;
 body:=btrim(body)||E'\n\nConvite #'||aid;
 IF wa THEN
  wa_id:=crm.event_wa(cid,tel,body,actor);
  IF wa_id IS NULL THEN RAISE EXCEPTION 'Confira o WhatsApp conectado e o telefone vinculado ao contato.'; END IF;
 END IF;
 IF mail THEN mail_id:=crm.event_mail(aid,addr,body,'invite','invite:'||aid||':'||gen_random_uuid()); END IF;
 INSERT INTO crm.event_invitations(assignment_id,fee,created_by,phone,email,invite_text,wa_invite,mail_invite)
 VALUES(aid,price,actor,tel,addr,body,wa_id,mail_id);
 RETURN aid;
END $$;


-- Revalidar no último instante, inclusive depois de uma parada do serviço.
CREATE OR REPLACE FUNCTION crm.event_comm_validate(job_key bigint) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j record;
BEGIN
 SELECT * INTO j FROM crm.event_comm_jobs WHERE id=job_key AND status='processing';
 IF NOT FOUND THEN RETURN false; END IF;
 IF j.kind='group' THEN
   RETURN EXISTS(SELECT FROM crm.staffing_events s JOIN crm.operation_events e ON e.staffing_event_id=s.id
    JOIN crm.deal_event_links l ON l.event_id=e.id LEFT JOIN crm.deal_proposals p ON p.id=l.proposal_id
    WHERE s.id=(j.payload->>'staffingEventId')::int AND s.starts_at>now() AND e.status='confirmed'
      AND e.starts_at=s.starts_at AND s.ends_at=e.ends_at
      AND j.payload->>'subject'=crm.event_group_name(coalesce(nullif(p.snapshot->>'tipoEvento',''),s.name),s.starts_at));
 END IF;
 RETURN EXISTS(SELECT FROM crm.event_invitations i JOIN crm.staffing_assignments a ON a.id=i.assignment_id
   JOIN crm.staffing_roles r ON r.id=a.role_id JOIN crm.operation_events e ON e.staffing_event_id=r.event_id
   JOIN crm.staffing_events s ON s.id=r.event_id JOIN crm.staffing_cast m ON m.contact_id=a.contact_id
   JOIN brain.contacts c ON c.id=a.contact_id
   WHERE i.assignment_id=(j.payload->>'assignmentId')::int AND m.active AND e.status='confirmed'
    AND e.starts_at>now() AND s.starts_at=e.starts_at AND s.ends_at=e.ends_at
    AND lower(btrim(c.email))=i.email AND i.email=j.payload->>'to'
    AND CASE j.payload->>'kind'
      WHEN 'invite' THEN a.status='invited' AND i.mail_invite=j.id AND j.created_at>now()-interval '30 minutes'
      WHEN 'notice' THEN a.status='invited' AND j.created_at>now()-interval '30 minutes'
      WHEN 'group' THEN a.status='confirmed' AND i.mail_group=j.id AND s.group_url<>'' AND strpos(j.payload->>'text',s.group_url)>0
      ELSE false END);
END $$;

CREATE OR REPLACE FUNCTION crm.event_share_group(aid integer) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v record; body text; mid bigint; wid integer;
BEGIN
 SELECT i.*,a.contact_id,s.name,s.group_url,c.phone AS current_phone,c.email AS current_email,z.wa_sent,z.mail_sent
 INTO v FROM crm.event_invitations i JOIN crm.staffing_assignments a ON a.id=i.assignment_id
 JOIN crm.staffing_roles r ON r.id=a.role_id JOIN crm.staffing_events s ON s.id=r.event_id
 JOIN crm.operation_events e ON e.staffing_event_id=s.id JOIN crm.staffing_cast m ON m.contact_id=a.contact_id
 JOIN brain.contacts c ON c.id=a.contact_id JOIN crm.event_team_delivery z ON z.assignment_id=i.assignment_id
 WHERE i.assignment_id=aid AND a.status='confirmed' AND a.responded_at IS NOT NULL AND m.active
  AND e.status='confirmed' AND e.starts_at>now() AND s.starts_at=e.starts_at AND e.ends_at=s.ends_at
  AND s.group_url ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]{10,40}/?$' FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN; END IF;
 body:='Participação confirmada em '||v.name||E'! 😊\nEntre no grupo da equipe pelo link abaixo.\n'||v.group_url;
 IF v.wa_group IS NULL AND v.wa_sent IS NOT NULL AND v.phone=crm.event_phone(v.current_phone) THEN
   wid:=crm.event_wa(v.contact_id,v.phone,body,'Produção Apito');
 END IF;
 IF v.mail_group IS NULL AND v.mail_sent IS NOT NULL AND v.email=lower(btrim(v.current_email)) THEN
   mid:=crm.event_mail(aid,v.email,body,'group','group-mail:'||aid);
 END IF;
 IF mid IS NOT NULL OR wid IS NOT NULL THEN
   UPDATE crm.event_invitations SET wa_group=coalesce(wid,wa_group),mail_group=coalesce(mid,mail_group) WHERE assignment_id=aid;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION crm.event_comm_tick(email_ready boolean,group_ready boolean) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE aid integer;
BEGIN
 INSERT INTO crm.event_comm_state(id,ready_at,email,evolution) VALUES(1,clock_timestamp(),email_ready,group_ready)
 ON CONFLICT(id) DO UPDATE SET ready_at=excluded.ready_at,email=excluded.email,evolution=excluded.evolution;
 UPDATE crm.staffing_assignments a SET shared_at=coalesce(v.wa_sent,v.mail_sent)
  FROM crm.event_team_delivery v WHERE a.id=v.assignment_id AND a.shared_at IS NULL AND v.delivery='sent'
    AND coalesce(v.wa_sent,v.mail_sent) IS NOT NULL;
 FOR aid IN SELECT i.assignment_id FROM crm.event_invitations i JOIN crm.staffing_assignments a ON a.id=i.assignment_id
  JOIN crm.staffing_roles r ON r.id=a.role_id JOIN crm.staffing_events s ON s.id=r.event_id
  JOIN crm.event_team_delivery v ON v.assignment_id=a.id
  WHERE a.status='confirmed' AND s.starts_at>now() AND s.group_url<>''
    AND ((i.wa_group IS NULL AND v.wa_sent IS NOT NULL AND group_ready)
      OR (i.mail_group IS NULL AND v.mail_sent IS NOT NULL AND email_ready))
 LOOP
    PERFORM crm.event_share_group(aid);
 END LOOP;
END $$;

-- O aceite é a mensagem enviada pelo destinatário, nunca um clique ou a palavra "confirmo".
CREATE OR REPLACE FUNCTION crm.event_accept(ref text,sender_key text,received timestamptz) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p record; did integer;
BEGIN
 SELECT d.id INTO did FROM crm.deals d JOIN crm.deal_proposals prop ON prop.deal_id=d.id
 WHERE prop.code=ref AND d.stage IN ('Prospecção','Em contato','Proposta') FOR UPDATE OF d;
 IF NOT FOUND OR EXISTS(SELECT FROM crm.deal_event_links WHERE deal_id=did)
  OR EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=did) THEN RETURN NULL; END IF;
 SELECT x.id,x.snapshot INTO p FROM crm.deal_proposals x
 JOIN crm.deal_proposal_deliveries d ON d.proposal_id=x.id AND d.channel='whatsapp' AND d.status='sent'
 JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id AND w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL
 JOIN crm.whatsapp_conversations c ON c.id=w.conversation_id JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
 WHERE x.deal_id=did AND x.code=ref AND x.decision IS NULL AND x.sent_at IS NOT NULL
   AND sender_key=crm.event_phone(d.destination) AND sender_key=crm.event_phone(c.phone)
   AND received>=date_trunc('second',least(w.updated_at,x.sent_at)) AND x.valid_until>=(greatest(received,now()) AT TIME ZONE 'America/Sao_Paulo')::date
   AND NOT EXISTS (SELECT FROM crm.deal_proposals newer WHERE newer.deal_id=did AND newer.version>x.version AND newer.sent_at IS NOT NULL)
   FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE crm.deal_proposals SET decision='approved',decided_at=received,decided_by='cliente' WHERE id=p.id;
 UPDATE crm.deals SET stage='Ganho',amount=(p.snapshot->>'total')::numeric WHERE id=did;
 RETURN p.id;
END $$;

CREATE OR REPLACE FUNCTION crm.event_reply(channel_key text,sender text,body text,receipt_key text,received timestamptz,p_invite integer DEFAULT NULL)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE normalized text; sender_key text; code text; decision text; reference text; ids integer[];
 aid integer; pid int; slot record; answer text; response text; k record;
BEGIN
 IF channel_key NOT IN ('whatsapp','email') OR received IS NULL OR received>now()+interval '5 minutes'
    OR nullif(btrim(body),'') IS NULL OR receipt_key IS NULL OR length(receipt_key) NOT BETWEEN 1 AND 500
    OR (channel_key='email' AND p_invite IS NULL) THEN RETURN 'ignored'; END IF;
 normalized:=upper(btrim(regexp_replace(body,'[[:space:]]+',' ','g')));
 sender_key:=CASE channel_key WHEN 'whatsapp' THEN crm.event_phone(sender) ELSE lower(btrim(sender)) END;
 IF sender_key IS NULL THEN RETURN 'ignored'; END IF;
 code:=substring(normalized from '^ACEITO A PROPOSTA (AP-[0-9]{1,16})[.!]?$');
 IF channel_key='whatsapp' AND code IS NOT NULL THEN
    -- O PDF pode ser aberto antes da próxima conciliação do Apitinho, que ocorre em outro processo.
    IF received>now()-interval '1 minute' AND EXISTS(
      SELECT FROM crm.apitinho_event_jobs j JOIN crm.whatsapp_conversations c ON c.id=j.conversation_id
      WHERE j.state='pending' AND 'AP-'||j.last_msg=code AND crm.event_phone(c.phone)=sender_key)
      THEN RETURN 'retry'; END IF;
    INSERT INTO crm.event_replies(receipt,channel,received_at) VALUES(receipt_key,channel_key,received)
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 'duplicate'; END IF;
    pid:=crm.event_accept(code,sender_key,received);
    answer:=CASE WHEN pid IS NULL THEN 'ignored' ELSE 'won' END;
    UPDATE crm.event_replies SET proposal_id=pid,result=answer WHERE receipt=receipt_key;
    RETURN answer;
 END IF;
 reference:=substring(normalized from ' #?([0-9]{1,10})[.!]?$');
 decision:=CASE
   WHEN normalized ~ '^(CONFIRMO|CONFIRM|I CONFIRM)( #?[0-9]{1,10})?[.!]?$' THEN 'confirmed'
   WHEN normalized ~ '^(RECUSO|DECLINE|I DECLINE)( #?[0-9]{1,10})?[.!]?$' THEN 'declined' END;
 SELECT array_agg(i.assignment_id ORDER BY i.assignment_id) INTO ids
 FROM crm.event_invitations i JOIN crm.event_team_delivery v ON v.assignment_id=i.assignment_id
 JOIN crm.staffing_assignments a ON a.id=i.assignment_id JOIN crm.staffing_roles r ON r.id=a.role_id
 JOIN crm.operation_events e ON e.staffing_event_id=r.event_id JOIN crm.staffing_events s ON s.id=r.event_id
 JOIN crm.staffing_cast m ON m.contact_id=a.contact_id JOIN brain.contacts c ON c.id=a.contact_id
 WHERE a.status='invited' AND m.active AND c.merged_into IS NULL AND e.status='confirmed'
  AND e.starts_at>greatest(received,now()) AND s.starts_at=e.starts_at AND s.ends_at=e.ends_at
  AND ((channel_key='whatsapp' AND i.phone=sender_key AND crm.event_phone(c.phone)=sender_key AND date_trunc('second',v.wa_sent)<=received)
    OR (channel_key='email' AND i.assignment_id=p_invite AND i.email=sender_key AND lower(btrim(c.email))=sender_key
        AND date_trunc('second',v.mail_sent)<=received));
 IF ids IS NULL THEN RETURN 'ignored'; END IF;
 INSERT INTO crm.event_replies(receipt,channel,received_at) VALUES(receipt_key,channel_key,received) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN 'duplicate'; END IF;
 IF reference IS NOT NULL AND decision IS NOT NULL THEN
   SELECT n INTO aid FROM unnest(ids) n WHERE n::text=reference;
   IF aid IS NULL THEN decision:=NULL; END IF;
 ELSIF cardinality(ids)=1 THEN aid:=ids[1]; END IF;
 IF aid IS NULL THEN
    aid:=ids[1]; decision:=NULL;
    response:='Qual convite? Responda CONFIRMO ou RECUSO com o número ao final do convite. Exemplo: CONFIRMO '||aid||'.';
 END IF;
 SELECT role_id,contact_id INTO k FROM crm.staffing_assignments WHERE id=aid;
 PERFORM pg_advisory_xact_lock(1735611759,k.role_id);
 PERFORM pg_advisory_xact_lock(1735611760,k.contact_id);
 SELECT a.contact_id,a.role_id,r.capacity,s.starts_at,s.ends_at,i.email,i.phone,i.last_notice INTO slot
  FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
  JOIN crm.staffing_events s ON s.id=r.event_id JOIN crm.operation_events e ON e.staffing_event_id=s.id
  JOIN crm.event_invitations i ON i.assignment_id=a.id
  WHERE a.id=aid AND a.status='invited' AND e.status='confirmed' AND e.starts_at>clock_timestamp()
    AND s.starts_at=e.starts_at AND s.ends_at=e.ends_at FOR UPDATE OF a,e,i;
 IF NOT FOUND THEN RETURN 'ignored'; END IF;
 IF decision='confirmed' AND (
   (SELECT count(*) FROM crm.staffing_assignments WHERE role_id=slot.role_id AND status='confirmed')>=slot.capacity OR
   EXISTS(SELECT FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
    JOIN crm.staffing_events s ON s.id=r.event_id WHERE a.contact_id=slot.contact_id
      AND a.status='confirmed' AND s.starts_at<slot.ends_at AND s.ends_at>slot.starts_at)) THEN
    decision:=NULL; response:='A produção precisa conferir a vaga ou o horário com você antes da confirmação.';
    answer:='conflict';
 END IF;
 IF decision IS NULL THEN
    answer:=coalesce(answer,CASE WHEN response IS NULL THEN 'clarify' ELSE 'ambiguous' END);
    IF slot.last_notice IS NULL OR slot.last_notice<now()-interval '2 minutes' THEN
      response:=coalesce(response,'Por favor, responda CONFIRMO ou RECUSO para o convite #'||aid||'. 😊');
      IF channel_key='email' THEN
        PERFORM crm.event_mail(aid,slot.email,response,'notice','notice:'||receipt_key);
      ELSE
        PERFORM crm.event_wa(slot.contact_id,slot.phone,response,'Produção Apito');
      END IF;
      UPDATE crm.event_invitations SET last_notice=now() WHERE assignment_id=aid;
    END IF;
 ELSE
    UPDATE crm.event_replies SET result=decision,assignment_id=aid WHERE receipt=receipt_key;
    UPDATE crm.staffing_assignments SET status=decision,responded_at=received,invite_hash=NULL WHERE id=aid;
    IF decision='confirmed' THEN PERFORM crm.event_share_group(aid); END IF;
    answer:=decision;
 END IF;
 UPDATE crm.event_replies SET result=answer,assignment_id=aid WHERE receipt=receipt_key;
 RETURN answer;
END $$;


-- O fluxo antigo por link não pode substituir uma resposta aguardada pelo canal do convite.
CREATE OR REPLACE FUNCTION crm.event_lock_invite() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.invite_hash IS NOT NULL OR NEW.status IS DISTINCT FROM OLD.status)
  AND EXISTS(SELECT FROM crm.event_invitations WHERE assignment_id=OLD.id)
  AND NOT (OLD.status='invited' AND NEW.status IN ('confirmed','declined')
    AND NEW.invite_hash IS NULL AND pg_trigger_depth()=1
    AND EXISTS(SELECT FROM crm.event_replies WHERE assignment_id=OLD.id AND result=NEW.status AND received_at=NEW.responded_at))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A resposta deve ser enviada no canal do convite.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS event_lock_invite ON crm.staffing_assignments;
CREATE TRIGGER event_lock_invite BEFORE UPDATE OF invite_hash,status ON crm.staffing_assignments
 FOR EACH ROW EXECUTE FUNCTION crm.event_lock_invite();

-- Não reativar trabalho cancelado quando o serviço voltar.
CREATE OR REPLACE FUNCTION crm.event_cancel_jobs() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.staffing_event_id IS NULL OR
   (NEW.status='confirmed' AND (NEW.starts_at,NEW.ends_at,NEW.staffing_event_id) IS NOT DISTINCT FROM
   (OLD.starts_at,OLD.ends_at,OLD.staffing_event_id)) THEN RETURN NEW; END IF;
 UPDATE crm.event_comm_jobs j SET status='failed',updated_at=now()
 WHERE status IN ('pending','link_pending') AND
  ((kind='group' AND payload->>'staffingEventId'=OLD.staffing_event_id::text) OR
   (kind='email' AND EXISTS(SELECT FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
     WHERE r.event_id=OLD.staffing_event_id AND a.id::text=j.payload->>'assignmentId')));
 UPDATE crm.whatsapp_outbox o SET status='failed',updated_at=now()
  FROM crm.event_invitations i JOIN crm.staffing_assignments a ON a.id=i.assignment_id JOIN crm.staffing_roles r ON r.id=a.role_id
  WHERE r.event_id=OLD.staffing_event_id AND o.id IN (i.wa_invite,i.wa_group) AND o.status='queued';
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS event_cancel_jobs ON crm.operation_events;
CREATE TRIGGER event_cancel_jobs AFTER UPDATE OF status,staffing_event_id,starts_at,ends_at ON crm.operation_events
 FOR EACH ROW EXECUTE FUNCTION crm.event_cancel_jobs();

REVOKE ALL ON FUNCTION crm.event_team_on_win(),crm.event_lock_invite(),crm.event_cancel_jobs(),
 crm.event_mail(int,text,text,text,text),crm.event_wa(int,text,text,text),
 crm.event_invite(int,int,int,numeric,boolean,boolean,text,text),crm.event_comm_validate(bigint),
 crm.event_share_group(int),crm.event_comm_tick(boolean,boolean),crm.event_accept(text,text,timestamptz),
 crm.event_reply(text,text,text,text,timestamptz,int) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
   GRANT SELECT ON crm.event_group_status,crm.event_team_delivery TO brain_crm;
   GRANT EXECUTE ON FUNCTION crm.event_invite(int,int,int,numeric,boolean,boolean,text,text) TO brain_crm;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='event_comm_worker') THEN
   GRANT SELECT(assignment_id,mail_invite) ON crm.event_invitations TO event_comm_worker;
   GRANT EXECUTE ON FUNCTION crm.event_comm_validate(bigint),crm.event_comm_tick(boolean,boolean),
     crm.event_reply(text,text,text,text,timestamptz,int) TO event_comm_worker;
 END IF;
END $$;
COMMIT;
