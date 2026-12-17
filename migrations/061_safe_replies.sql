BEGIN;
SET LOCAL lock_timeout='5s';

-- A review stores only a reference to the existing CRM message, never a guessed identity.
CREATE TABLE IF NOT EXISTS crm.event_reply_review (
 message_id bigint PRIMARY KEY REFERENCES crm.whatsapp_messages(id),
 reason text NOT NULL CHECK(reason IN ('unresolved_identity','ambiguous_proposal','conditional_response')),
 created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
ALTER TABLE crm.event_reply_review ADD COLUMN IF NOT EXISTS reviewed_by text;
CREATE OR REPLACE FUNCTION crm.event_resolve_reply_review(message_key bigint, who text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF message_key IS NULL OR nullif(btrim(who),'') IS NULL OR length(who)>254 THEN RAISE EXCEPTION 'Revisão inválida'; END IF;
 UPDATE crm.event_reply_review SET reviewed_at=clock_timestamp(),reviewed_by=who
 WHERE message_id=message_key AND reviewed_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION crm.event_resolve_reply_review(bigint,text) FROM PUBLIC;
REVOKE ALL ON crm.event_reply_review FROM PUBLIC;
CREATE TABLE IF NOT EXISTS crm.event_reply_scanned (
 message_id bigint PRIMARY KEY REFERENCES crm.whatsapp_messages(id), scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crm.event_group_participant (
 job_id bigint PRIMARY KEY REFERENCES crm.event_comm_jobs(id), phone text NOT NULL CHECK(phone ~ '^[1-9][0-9]{9,14}$'),
 selected_by text NOT NULL CHECK(length(btrim(selected_by)) BETWEEN 1 AND 254), selected_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON crm.event_reply_scanned,crm.event_group_participant FROM PUBLIC;
CREATE OR REPLACE FUNCTION crm.event_select_group_participant(job_key bigint, number_value text, who text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE selected_sid integer; number_key text;
BEGIN
 number_key:=crm.event_phone(number_value);
 IF number_key IS NULL OR nullif(btrim(who),'') IS NULL THEN RAISE EXCEPTION 'Informe o participante inicial autorizado.'; END IF;
 SELECT (payload->>'staffingEventId')::int INTO selected_sid FROM crm.event_comm_jobs
  WHERE id=job_key AND kind='group' AND status='pending' AND group_jid IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Grupo indisponível para seleção.'; END IF;
 IF EXISTS(SELECT FROM brain.contact_phones p JOIN crm.staffing_cast c ON c.contact_id=p.contact_id AND c.active
   WHERE p.key=brain.phone_key(number_key) AND NOT EXISTS(
    SELECT FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
     WHERE a.contact_id=c.contact_id AND r.event_id=selected_sid AND a.status='confirmed'))
 THEN RAISE EXCEPTION 'Profissional ainda não confirmado na escala.'; END IF;
 INSERT INTO crm.event_group_participant(job_id,phone,selected_by) VALUES(job_key,number_key,left(btrim(who),254))
 ON CONFLICT(job_id) DO UPDATE SET phone=excluded.phone,selected_by=excluded.selected_by,selected_at=now();
END $$;
REVOKE ALL ON FUNCTION crm.event_select_group_participant(bigint,text,text) FROM PUBLIC;
CREATE OR REPLACE VIEW crm.event_group_selection AS
 SELECT j.id AS job_id,(j.payload->>'staffingEventId')::integer AS staffing_id,j.status,
   (p.job_id IS NOT NULL) AS participant_selected,
   (j.status='pending' AND j.group_jid IS NULL AND p.job_id IS NULL) AS waiting_participant
 FROM crm.event_comm_jobs j LEFT JOIN crm.event_group_participant p ON p.job_id=j.id WHERE j.kind='group';
REVOKE ALL ON crm.event_group_selection FROM PUBLIC;
CREATE OR REPLACE VIEW crm.apitinho_waiting_sale AS
 SELECT m.id AS message_id, m.sent_at<now()-interval '90 seconds' AS timed_out FROM crm.apitinho_target t JOIN crm.whatsapp_messages m
   ON m.conversation_id=t.conversation_id AND m.direction='inbound' AND m.sent_at>=t.memory_from
 JOIN crm.apitinho_messages a ON a.id=m.id AND a.fresh
 LEFT JOIN crm.event_reply_scanned s ON s.message_id=m.id
 WHERE s.message_id IS NULL AND m.kind='text' AND m.text ~* '(aceit|aprov|altera|alteração|ajust|proposta)';
REVOKE ALL ON crm.apitinho_waiting_sale FROM PUBLIC;
CREATE OR REPLACE VIEW crm.apitinho_review_replies AS
 SELECT m.id,r.reason AS result FROM crm.event_reply_review r
 JOIN crm.whatsapp_messages m ON m.id=r.message_id AND m.direction='inbound'
 JOIN crm.apitinho_target t ON t.conversation_id=m.conversation_id AND m.sent_at>=t.memory_from
 WHERE r.reviewed_at IS NULL;
REVOKE ALL ON crm.apitinho_review_replies FROM PUBLIC;
DO $$ BEGIN
 IF to_regprocedure('crm.event_reply_060(text,text,text,text,timestamptz,integer)') IS NULL THEN
   ALTER FUNCTION crm.event_reply(text,text,text,text,timestamptz,integer) RENAME TO event_reply_060;
 END IF;
END $$;
REVOKE ALL ON FUNCTION crm.event_reply_060(text,text,text,text,timestamptz,integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION crm.event_reply(channel_key text,sender text,body text,receipt_key text,received timestamptz,p_invite integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE msg text; ref text; phone_key text; mid bigint; pid integer; answer text; candidates integer;
BEGIN
 IF channel_key IS DISTINCT FROM 'whatsapp' OR p_invite IS NOT NULL THEN
  RETURN crm.event_reply_060(channel_key,sender,body,receipt_key,received,p_invite);
 END IF;
 IF body IS NULL OR receipt_key IS NULL OR received IS NULL OR received>now()+interval '5 minutes' OR length(receipt_key)>500 THEN RETURN 'ignored'; END IF;
 msg:=btrim(regexp_replace(upper(body),'[[:space:]]+',' ','g'));
 msg:=regexp_replace(msg,'[.!]+$','');
 IF receipt_key ~ '^wa:[0-9]{1,18}$' THEN mid:=substring(receipt_key from 4)::bigint; END IF;
 phone_key:=crm.event_phone(sender);
 IF phone_key IS NOT NULL AND msg ~ '^((SIM,? )?(EU )?(ACEITO|APROVO)( A PROPOSTA)?|(ALTERAÇÃO|ALTERACAO|ALTERAR|QUERO ALTERAR|SOLICITAR ALTERAÇÃO|PEDIR ALTERAÇÃO)( A PROPOSTA)?)$' THEN
  IF received>now()-interval '1 minute' AND EXISTS(SELECT FROM crm.apitinho_event_jobs j JOIN crm.whatsapp_conversations c ON c.id=j.conversation_id WHERE j.state='pending' AND crm.event_phone(c.phone)=phone_key) THEN RETURN 'retry'; END IF;
  SELECT count(DISTINCT x.id),min(x.code) INTO candidates,ref FROM crm.deal_proposals x
   JOIN crm.deals op ON op.id=x.deal_id AND op.stage IN ('Prospecção','Em contato','Proposta')
   JOIN crm.deal_proposal_deliveries d ON d.proposal_id=x.id AND d.channel='whatsapp' AND d.status='sent'
   JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id AND w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL
   JOIN crm.whatsapp_conversations c ON c.id=w.conversation_id
   JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
   WHERE crm.event_phone(c.phone)=phone_key AND crm.event_phone(d.destination)=phone_key
    AND x.decision IS NULL AND x.sent_at IS NOT NULL
    AND received>=date_trunc('second',least(w.updated_at,x.sent_at))
    AND x.valid_until>=(greatest(received,now()) AT TIME ZONE 'America/Sao_Paulo')::date
    AND NOT EXISTS(SELECT FROM crm.deal_event_links WHERE deal_id=op.id)
    AND NOT EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=op.id)
    AND NOT EXISTS(SELECT FROM crm.deal_proposals newer WHERE newer.deal_id=op.id AND newer.version>x.version AND newer.sent_at IS NOT NULL);
  IF candidates=0 THEN RETURN 'ignored'; END IF;
  -- Não volte a uma proposta mais antiga apenas porque a mais recente já foi respondida.
  IF candidates=1 AND ref=(
    SELECT x.code FROM crm.deal_proposals x
     JOIN crm.deal_proposal_deliveries d ON d.proposal_id=x.id AND d.channel='whatsapp' AND d.status='sent'
     JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id AND w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL
     JOIN crm.whatsapp_conversations c ON c.id=w.conversation_id
     JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
     WHERE crm.event_phone(c.phone)=phone_key AND crm.event_phone(d.destination)=phone_key
     ORDER BY w.updated_at DESC,w.id DESC LIMIT 1) THEN
   RETURN crm.event_reply(channel_key,sender,
    CASE WHEN msg ~ '^(SIM,? )?(EU )?(ACEITO|APROVO)' THEN 'ACEITO A PROPOSTA ' ELSE 'ALTERAÇÃO A PROPOSTA ' END||ref,
    receipt_key,received,p_invite);
  END IF;
  IF mid IS NOT NULL THEN INSERT INTO crm.event_reply_review(message_id,reason) SELECT mid,'ambiguous_proposal' WHERE EXISTS(SELECT FROM crm.whatsapp_messages WHERE id=mid) ON CONFLICT DO NOTHING; END IF;
  RETURN 'review';
 END IF;
 IF msg ~ '^(EU )?(NÃO|NAO) (ACEITO|APROVO)( A PROPOSTA)?( AP-[0-9-]+(V[0-9]+)?)?$' THEN RETURN 'ignored'; END IF;
 -- A condition or request for changes never counts as unconditional acceptance.
 IF msg ~ '(^|[^[:alnum:]_])(ACEITO|APROVO)([^[:alnum:]_]|$)' AND
    msg ~ '(^|[^[:alnum:]_])(SE|DESDE QUE|CONTANTO QUE|MAS|PORÉM|POREM|ALTERAR|ALTERAÇÃO|ALTERACAO|AJUSTAR)([^[:alnum:]_]|$)' THEN
  IF mid IS NOT NULL THEN INSERT INTO crm.event_reply_review(message_id,reason) SELECT mid,'conditional_response' WHERE EXISTS(SELECT FROM crm.whatsapp_messages WHERE id=mid) ON CONFLICT DO NOTHING; END IF;
  RETURN 'review';
 END IF;
 IF msg ~ '^(SIM,? )?(EU )?(ACEITO|APROVO)( A PROPOSTA)?( AP-[0-9]{1,16}(-[0-9]{1,10}-V[0-9]{1,6})?)?$' THEN
  ref:=substring(msg from '(AP-[0-9]{1,16}(-[0-9]{1,10}-V[0-9]{1,6})?)$');
  IF ref IS NULL THEN
   IF mid IS NOT NULL THEN INSERT INTO crm.event_reply_review(message_id,reason) SELECT mid,'ambiguous_proposal' WHERE EXISTS(SELECT FROM crm.whatsapp_messages WHERE id=mid) ON CONFLICT DO NOTHING; END IF;
   RETURN 'review';
  END IF;
  IF phone_key IS NULL THEN RETURN 'ignored'; END IF;
  IF received>now()-interval '1 minute' AND EXISTS(SELECT FROM crm.apitinho_event_jobs j JOIN crm.whatsapp_conversations c ON c.id=j.conversation_id WHERE j.state='pending' AND 'AP-'||j.last_msg=ref AND crm.event_phone(c.phone)=phone_key) THEN RETURN 'retry'; END IF;
  INSERT INTO crm.event_replies(receipt,channel,received_at) VALUES(receipt_key,channel_key,received) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  pid:=crm.event_accept(ref,phone_key,received);
  answer:=CASE WHEN pid IS NULL THEN 'ignored' ELSE 'won' END;
  UPDATE crm.event_replies SET proposal_id=pid,result=answer WHERE receipt=receipt_key;
  RETURN answer;
 END IF;
 IF msg ~ '^(ALTERAÇÃO|ALTERACAO|ALTERAR|QUERO ALTERAR|SOLICITAR ALTERAÇÃO|PEDIR ALTERAÇÃO)( A PROPOSTA)?$' THEN
  IF mid IS NOT NULL THEN INSERT INTO crm.event_reply_review(message_id,reason) SELECT mid,'ambiguous_proposal' WHERE EXISTS(SELECT FROM crm.whatsapp_messages WHERE id=mid) ON CONFLICT DO NOTHING; END IF;
  RETURN 'review';
 END IF;
 IF msg ~ '^(ALTERAÇÃO|ALTERACAO|ALTERAR|QUERO ALTERAR|SOLICITAR ALTERAÇÃO|PEDIR ALTERAÇÃO)( A PROPOSTA)? AP-[0-9]{1,16}$' THEN
  RETURN crm.event_reply_060(channel_key,sender,body,receipt_key,received,p_invite);
 END IF;
 IF msg ~ '^(ALTERAÇÃO|ALTERACAO|ALTERAR|QUERO ALTERAR|SOLICITAR ALTERAÇÃO|PEDIR ALTERAÇÃO)( A PROPOSTA)? AP-[0-9]{1,16}-[0-9]{1,10}-V[0-9]{1,6}$' THEN
  ref:=substring(msg from '(AP-[0-9]{1,16}-[0-9]{1,10}-V[0-9]{1,6})$');
  IF phone_key IS NULL THEN RETURN 'ignored'; END IF;
  INSERT INTO crm.event_replies(receipt,channel,received_at) VALUES(receipt_key,channel_key,received) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  SELECT x.id INTO pid FROM crm.deal_proposals x
   JOIN crm.deals op ON op.id=x.deal_id AND op.stage IN ('Prospecção','Em contato','Proposta')
   JOIN crm.deal_proposal_deliveries d ON d.proposal_id=x.id AND d.channel='whatsapp' AND d.status='sent'
   JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id AND w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL
   JOIN crm.whatsapp_conversations c ON c.id=w.conversation_id
   JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
   WHERE x.code=ref AND x.decision IS NULL AND x.sent_at IS NOT NULL
    AND crm.event_phone(c.phone)=phone_key AND crm.event_phone(d.destination)=phone_key
    AND received>=date_trunc('second',least(w.updated_at,x.sent_at))
    AND x.valid_until>=(greatest(received,now()) AT TIME ZONE 'America/Sao_Paulo')::date
    AND NOT EXISTS(SELECT FROM crm.deal_event_links WHERE deal_id=op.id)
    AND NOT EXISTS(SELECT FROM crm.deal_archives WHERE deal_id=op.id)
    AND NOT EXISTS(SELECT FROM crm.deal_proposals newer WHERE newer.deal_id=op.id AND newer.version>x.version AND newer.sent_at IS NOT NULL)
   FOR UPDATE OF op,x;
  IF pid IS NOT NULL THEN UPDATE crm.deal_proposals SET decision='changes',decided_at=received,decided_by='cliente' WHERE id=pid; END IF;
  answer:=CASE WHEN pid IS NULL THEN 'ignored' ELSE 'changes' END;
  UPDATE crm.event_replies SET proposal_id=pid,result=answer WHERE receipt=receipt_key;
  RETURN answer;
 END IF;
 -- Unrecognized statements involving acceptance or changes require human review.
 IF msg ~ '(^|[^[:alnum:]_])(ACEITO|APROVO|ALTERAR|ALTERAÇÃO|ALTERACAO|AJUSTAR)([^[:alnum:]_]|$)' THEN
  IF mid IS NOT NULL THEN INSERT INTO crm.event_reply_review(message_id,reason) SELECT mid,'conditional_response' WHERE EXISTS(SELECT FROM crm.whatsapp_messages WHERE id=mid) ON CONFLICT DO NOTHING; END IF;
  RETURN 'review';
 END IF;
 RETURN crm.event_reply_060(channel_key,sender,body,receipt_key,received,p_invite);
END $$;
REVOKE ALL ON FUNCTION crm.event_reply(text,text,text,text,timestamptz,integer) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='event_comm_worker') THEN
  REVOKE EXECUTE ON FUNCTION crm.event_reply_060(text,text,text,text,timestamptz,integer) FROM event_comm_worker;
  GRANT EXECUTE ON FUNCTION crm.event_reply(text,text,text,text,timestamptz,integer) TO event_comm_worker;
  GRANT SELECT,INSERT ON crm.event_reply_review,crm.event_reply_scanned TO event_comm_worker;
  GRANT SELECT ON crm.event_group_participant TO event_comm_worker;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
  GRANT SELECT ON crm.event_reply_review,crm.event_group_selection TO brain_crm;
  GRANT EXECUTE ON FUNCTION crm.event_select_group_participant(bigint,text,text) TO brain_crm;
  GRANT EXECUTE ON FUNCTION crm.event_resolve_reply_review(bigint,text) TO brain_crm;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='apitinho_worker') THEN GRANT SELECT ON crm.apitinho_waiting_sale,crm.apitinho_review_replies TO apitinho_worker; END IF;
END $$;
COMMIT;
