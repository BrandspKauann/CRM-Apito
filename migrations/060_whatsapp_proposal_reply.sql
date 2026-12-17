BEGIN;
SET LOCAL lock_timeout='5s';

-- A mensagem tem de ser do próprio destinatário. Sem código, vale somente
-- o último PDF entregue, inclusive quando já foi respondido ou venceu.
DO $$ BEGIN
 IF to_regprocedure('crm.event_reply_059(text,text,text,text,timestamptz,integer)') IS NULL THEN
   ALTER FUNCTION crm.event_reply(text,text,text,text,timestamptz,integer) RENAME TO event_reply_059;
 END IF;
END $$;
REVOKE ALL ON FUNCTION crm.event_reply_059(text,text,text,text,timestamptz,integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION crm.event_reply(channel_key text,sender text,body text,receipt_key text,received timestamptz,p_invite integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE msg text; phone_key text; ref text; change_requested boolean; pid integer; answer text;
BEGIN
 IF channel_key IS DISTINCT FROM 'whatsapp' OR p_invite IS NOT NULL THEN
   RETURN crm.event_reply_059(channel_key,sender,body,receipt_key,received,p_invite);
 END IF;
 msg:=btrim(regexp_replace(upper(body),'[[:space:]]+',' ','g'));
 msg:=regexp_replace(msg,'[.!]+$','');
 change_requested:=msg ~ '^(ALTERAÇÃO|ALTERACAO|ALTERAR|QUERO ALTERAR|SOLICITAR ALTERAÇÃO|PEDIR ALTERAÇÃO)( A PROPOSTA)?( AP-[0-9]{1,16})?$';
 IF NOT change_requested AND msg !~ '^(SIM,? )?(EU )?ACEITO( A PROPOSTA)?( AP-[0-9]{1,16})?$' THEN
   RETURN crm.event_reply_059(channel_key,sender,body,receipt_key,received,p_invite);
 END IF;
 phone_key:=crm.event_phone(sender);
 IF phone_key IS NULL OR received IS NULL OR received>now()+interval '5 minutes' OR msg IS NULL
    OR receipt_key IS NULL OR length(receipt_key) NOT BETWEEN 1 AND 500 THEN RETURN 'ignored'; END IF;
 ref:=substring(msg from '(AP-[0-9]{1,16})$');
 IF ref IS NULL THEN
   IF received>now()-interval '1 minute' AND EXISTS (
     SELECT FROM crm.apitinho_event_jobs j JOIN crm.whatsapp_conversations c ON c.id=j.conversation_id
      WHERE j.state='pending' AND crm.event_phone(c.phone)=phone_key
   ) THEN RETURN 'retry'; END IF;
   SELECT x.code INTO ref FROM crm.deal_proposals x
    JOIN crm.deal_proposal_deliveries d ON d.proposal_id=x.id AND d.channel='whatsapp' AND d.status='sent'
    JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id AND w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL
    JOIN crm.whatsapp_conversations c ON c.id=w.conversation_id
    JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
    WHERE crm.event_phone(c.phone)=phone_key AND crm.event_phone(d.destination)=phone_key
    ORDER BY w.updated_at DESC,w.id DESC LIMIT 1;
 END IF;
 IF ref IS NULL THEN RETURN 'ignored'; END IF;
 IF NOT change_requested THEN
   RETURN crm.event_reply_059('whatsapp',sender,'ACEITO A PROPOSTA '||ref,receipt_key,received,NULL);
 END IF;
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
   AND NOT EXISTS (SELECT FROM crm.deal_event_links WHERE deal_id=op.id)
   AND NOT EXISTS (SELECT FROM crm.deal_archives WHERE deal_id=op.id)
   AND NOT EXISTS (SELECT FROM crm.deal_proposals newer WHERE newer.deal_id=op.id AND newer.version>x.version AND newer.sent_at IS NOT NULL)
   FOR UPDATE OF op,x;
 IF pid IS NOT NULL THEN
    UPDATE crm.deal_proposals SET decision='changes',decided_at=received,decided_by='cliente' WHERE id=pid;
 END IF;
 answer:=CASE WHEN pid IS NULL THEN 'ignored' ELSE 'changes' END;
 UPDATE crm.event_replies SET proposal_id=pid,result=answer WHERE receipt=receipt_key;
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION crm.event_reply(text,text,text,text,timestamptz,integer) FROM PUBLIC;
-- Só o resultado da própria mensagem nova fica disponível ao assistente.
CREATE OR REPLACE VIEW crm.apitinho_sale_replies AS
 SELECT m.id,r.result FROM crm.event_replies r
 JOIN crm.whatsapp_messages m ON r.receipt='wa:'||m.id::text
 JOIN crm.apitinho_target t ON t.conversation_id=m.conversation_id AND m.sent_at>=t.memory_from
 JOIN crm.whatsapp_conversations c ON c.id=m.conversation_id
 JOIN crm.whatsapp_connection conn ON conn.id=1 AND conn.connected_account_id=c.account_id
 WHERE r.channel='whatsapp' AND r.result IN ('won','changes') AND m.direction='inbound';
REVOKE ALL ON crm.apitinho_sale_replies FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='event_comm_worker') THEN
   REVOKE EXECUTE ON FUNCTION crm.event_reply_059(text,text,text,text,timestamptz,int) FROM event_comm_worker;
   GRANT EXECUTE ON FUNCTION crm.event_reply(text,text,text,text,timestamptz,int) TO event_comm_worker;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='apitinho_worker') THEN
   GRANT SELECT ON crm.apitinho_sale_replies TO apitinho_worker;
 END IF;
END $$;
COMMIT;
