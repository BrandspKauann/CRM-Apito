BEGIN;
SET LOCAL lock_timeout='3s';
-- Guarda o orçamento no mesmo commit do PDF. Apenas o worker consome confirmações;
-- nenhum gatilho adicional no conector nem reprocessamento do histórico.
CREATE TABLE IF NOT EXISTS crm.apitinho_event_jobs (
 outbox_id int PRIMARY KEY REFERENCES crm.whatsapp_outbox(id),
 journey uuid NOT NULL, last_msg bigint NOT NULL UNIQUE,
 conversation_id int NOT NULL, contact_id int, company_id int,
 signature text NOT NULL, plan jsonb NOT NULL,
 proposal_id int REFERENCES crm.deal_proposals(id),
 event_id int REFERENCES crm.operation_events(id), items_hash text,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done','review','duplicate','failed')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS apitinho_event_journey ON crm.apitinho_event_jobs(conversation_id,journey,last_msg);
CREATE INDEX IF NOT EXISTS apitinho_event_pending ON crm.apitinho_event_jobs(outbox_id) WHERE state='pending';
REVOKE ALL ON crm.apitinho_event_jobs FROM PUBLIC,apitinho_worker;
CREATE OR REPLACE FUNCTION crm.apitinho_pricing(names text[])
RETURNS TABLE(model jsonb,"catalogId" int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT composition, (SELECT min(id) FROM crm.operation_catalog WHERE source_id=composition->'productIds'->>0)
 FROM crm.production_models WHERE composition->>'source'='upper' AND composition->>'name'=ANY(names)
 AND cardinality(names) BETWEEN 1 AND 2 AND EXISTS (SELECT FROM crm.apitinho_target)
$$;

CREATE OR REPLACE FUNCTION crm.apitinho_stage_event(rev bigint,last_msg bigint,answer text,details jsonb,brief text,usage_count integer,pdf bytea,plan jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result text;
BEGIN
 IF plan IS NULL OR (plan->'snapshot'->>'source') IS DISTINCT FROM 'apitinho'
    OR (plan->'snapshot'->>'title') IS DISTINCT FROM details->>'evento'
    OR coalesce(jsonb_array_length(plan->'snapshot'->'items'),0) NOT BETWEEN 1 AND 2
    OR coalesce((plan->'snapshot'->>'total')::numeric,0)<=0
    OR coalesce(jsonb_array_length(plan->'production'->'lines'),0)<1 THEN
   RAISE EXCEPTION 'Planejamento de proposta inválido';
 END IF;
 result:=crm.apitinho_quote(rev,last_msg,answer,details,brief,usage_count,pdf);
 IF result<>'processed' THEN RETURN result; END IF;
 INSERT INTO crm.apitinho_event_jobs(outbox_id,journey,last_msg,conversation_id,contact_id,company_id,signature,plan)
 SELECT o.id,(details->>'quoteJourney')::uuid,last_msg,c.id,c.contact_id,c.company_id,details->>'sentQuote',plan
 FROM crm.whatsapp_outbox o JOIN crm.apitinho_log l USING(request_id)
 JOIN crm.whatsapp_conversations c ON c.id=o.conversation_id
 JOIN crm.apitinho a ON a.conversation_id=c.id AND a.id=1
 WHERE l.last_id=last_msg AND l.intent='qualificado' AND l.actor='Apitinho'
   AND o.author='Apitinho' AND o.status='queued' AND o.document_content=pdf
   AND o.document_name='Proposta-Apito-'||last_msg||'.pdf'
 ORDER BY l.id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Faltou vínculo do PDF ao planejamento'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION crm.apitinho_apply_event()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 j crm.apitinho_event_jobs%ROWTYPE; prev crm.apitinho_event_jobs%ROWTYPE;
 o crm.whatsapp_outbox%ROWTYPE; d crm.deals%ROWTYPE; ev crm.operation_events%ROWTYPE;
 doc jsonb; prod jsonb; proposal int; version_no int; ref text; issued date; cid int; coid int;
 notes_text text; old_hash text; change_items boolean:=false; prior_doc jsonb; prior_notes text;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtext('crm.apitinho_apply_event'),1) THEN RETURN 'busy'; END IF;
 SELECT q.* INTO j FROM crm.apitinho_event_jobs q
 JOIN crm.whatsapp_outbox w ON w.id=q.outbox_id AND w.conversation_id=q.conversation_id
 WHERE q.state='pending' AND w.author='Apitinho'
   AND (w.status='failed' OR (w.status='accepted' AND nullif(w.provider_id,'') IS NOT NULL))
 ORDER BY q.outbox_id LIMIT 1 FOR UPDATE OF q;
 IF NOT FOUND THEN RETURN 'idle'; END IF;
 SELECT * INTO STRICT o FROM crm.whatsapp_outbox WHERE id=j.outbox_id FOR SHARE;
 IF o.status='failed' THEN
    UPDATE crm.apitinho_event_jobs SET state='failed' WHERE outbox_id=o.id;
    RETURN 'failed';
 END IF;
 IF o.status<>'accepted' OR nullif(o.provider_id,'') IS NULL THEN RETURN 'idle'; END IF;
 IF o.document_name IS DISTINCT FROM 'Proposta-Apito-'||j.last_msg||'.pdf'
    OR o.document_mime_type IS DISTINCT FROM 'application/pdf' OR o.document_content IS NULL
    OR NOT EXISTS(SELECT FROM crm.apitinho_log WHERE request_id=o.request_id AND last_id=j.last_msg
          AND intent='qualificado' AND actor='Apitinho') THEN
   UPDATE crm.apitinho_event_jobs SET state='review' WHERE outbox_id=o.id;
   RETURN 'review';
 END IF;
 doc:=j.plan->'snapshot'; prod:=j.plan->'production';
 SELECT * INTO prev FROM crm.apitinho_event_jobs WHERE conversation_id=j.conversation_id AND journey=j.journey
 AND state='done' ORDER BY last_msg DESC LIMIT 1;
 IF prev.last_msg>j.last_msg THEN
    UPDATE crm.apitinho_event_jobs SET state='review' WHERE outbox_id=o.id;
    RETURN 'review';
 END IF;
 IF prev.signature=j.signature THEN
    UPDATE crm.apitinho_event_jobs SET state='duplicate',proposal_id=prev.proposal_id,event_id=prev.event_id WHERE outbox_id=o.id;
    RETURN 'duplicate';
 END IF;
 SELECT coalesce(b.merged_into,b.id),coalesce(j.company_id,c.company_id,b.company) INTO cid,coid
 FROM crm.whatsapp_conversations c LEFT JOIN brain.contacts b ON b.id=coalesce(j.contact_id,c.contact_id)
 WHERE c.id=j.conversation_id;
 IF cid IS NULL AND coid IS NULL THEN
    UPDATE crm.apitinho_event_jobs SET state='review' WHERE outbox_id=o.id;
    RETURN 'review';
 END IF;
 IF prev.proposal_id IS NOT NULL THEN
    SELECT * INTO STRICT d FROM crm.deals WHERE id=(SELECT deal_id FROM crm.deal_proposals WHERE id=prev.proposal_id) FOR UPDATE;
    IF d.stage NOT IN ('Prospecção','Em contato','Proposta') OR d.contact IS DISTINCT FROM cid
       OR EXISTS(SELECT FROM crm.deal_proposals WHERE deal_id=d.id AND id>prev.proposal_id)
       OR EXISTS(SELECT FROM crm.deal_event_links WHERE deal_id=d.id) THEN
      UPDATE crm.apitinho_event_jobs SET state='review' WHERE outbox_id=o.id;
      RETURN 'review';
    END IF;
 ELSE
    -- Só reutiliza uma oportunidade de entrada inequívoca e sem orçamento anterior.
    SELECT * INTO d FROM crm.deals WHERE id=(
      SELECT min(x.id) FROM crm.deals x WHERE x.contact=cid AND x.stage IN ('Prospecção','Em contato')
      AND (x.company IS NULL OR x.company=coid)
      AND NOT EXISTS(SELECT FROM crm.deal_proposals WHERE deal_id=x.id)
      AND NOT EXISTS(SELECT FROM crm.operation_events WHERE deal_id=x.id)
      AND (x.lead_origin_override ILIKE '%whatsapp%' OR lower(x.name)=lower(doc->>'title'))
      HAVING count(*)=1) FOR UPDATE;
    IF d.id IS NULL THEN
      INSERT INTO crm.deals(name,contact,company,amount,stage,notes,lead_origin_override)
        VALUES(doc->>'title',cid,coid,(doc->>'total')::numeric,'Em contato','Teste do Apitinho · proposta pelo WhatsApp','Mensagem no WhatsApp')
        RETURNING * INTO d;
      INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id)
        SELECT d.id,id FROM crm.commercial_pipelines WHERE is_main ON CONFLICT DO NOTHING;
    END IF;
 END IF;
 SELECT coalesce(max(version),0)+1 INTO version_no FROM crm.deal_proposals WHERE deal_id=d.id;
 ref:='AP-'||j.last_msg; issued:=(o.created_at AT TIME ZONE 'America/Sao_Paulo')::date;
 doc:=doc||jsonb_build_object('contactId',cid,'dealId',d.id,'code',ref,'issuedOn',issued,
   'validUntil',issued+15,'phone',(SELECT phone FROM crm.whatsapp_conversations WHERE id=j.conversation_id),'email','');
 INSERT INTO crm.deal_proposals(deal_id,contact_id,version,code,request_id,created_by,valid_until,snapshot,production,document,token_hash)
 VALUES(d.id,cid,version_no,ref,o.request_id,'Apitinho',issued+15,doc,prod,o.document_content,
   encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex')) RETURNING id INTO proposal;
 INSERT INTO crm.deal_proposal_deliveries(request_id,proposal_id,channel,destination,author,status,outbox_id)
 VALUES(o.request_id,proposal,'whatsapp',doc->>'phone','Apitinho','sent',o.id);
 notes_text:=left(concat_ws(E'\n','Simulação do Apitinho · '||ref,doc->>'company',doc->>'client',doc->>'venue',
   doc->>'date',doc->>'scope',doc->>'conditions'),3000);
 SELECT * INTO ev FROM crm.operation_events WHERE deal_id=d.id FOR UPDATE;
 IF ev.id IS NULL THEN
   INSERT INTO crm.operation_events(name,deal_id,contact_id,starts_at,ends_at,status,notes,proposal_price,tax_percent,commission_percent)
   VALUES(doc->>'title',d.id,cid,(doc->>'startsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo',
     (doc->>'endsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo','quoted',notes_text,(doc->>'total')::numeric,
     coalesce((prod->'rates'->>'tax')::numeric,0),coalesce((prod->'rates'->>'commission')::numeric,0))
   RETURNING * INTO ev;
   change_items:=true;
 ELSIF ev.id=prev.event_id AND ev.status IN ('draft','quoted') THEN
   prior_doc:=prev.plan->'snapshot';
   prior_notes:=left(concat_ws(E'\n','Simulação do Apitinho · AP-'||prev.last_msg,prior_doc->>'company',prior_doc->>'client',
      prior_doc->>'venue',prior_doc->>'date',prior_doc->>'scope',prior_doc->>'conditions'),3000);
   UPDATE crm.operation_events SET name=CASE WHEN name=prev.plan->'snapshot'->>'title' THEN doc->>'title' ELSE name END,
     proposal_price=(doc->>'total')::numeric,
     notes=CASE WHEN notes=prior_notes THEN notes_text ELSE left(replace(notes,'Simulação do Apitinho · AP-'||prev.last_msg,'Simulação do Apitinho · '||ref),3000) END,
     starts_at=CASE WHEN (starts_at,ends_at) IS NOT DISTINCT FROM
       ((prior_doc->>'startsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo',(prior_doc->>'endsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo')
       THEN (doc->>'startsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo' ELSE starts_at END,
     ends_at=CASE WHEN (starts_at,ends_at) IS NOT DISTINCT FROM
       ((prior_doc->>'startsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo',(prior_doc->>'endsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo')
       THEN (doc->>'endsAt')::timestamp AT TIME ZONE 'America/Sao_Paulo' ELSE ends_at END
   WHERE id=ev.id;
   SELECT md5(jsonb_agg(to_jsonb(i) ORDER BY i.id)::text) INTO old_hash FROM crm.operation_items i WHERE event_id=ev.id;
   IF prev.items_hash=old_hash THEN
     DELETE FROM crm.operation_items WHERE event_id=ev.id;
     change_items:=true;
   END IF;
 ELSE
   RAISE EXCEPTION 'Evento não corresponde à negociação';
 END IF;
 IF change_items THEN
   INSERT INTO crm.operation_items(event_id,name,catalog_id,quantity,unit_cost,unit_price)
   SELECT ev.id,item->>'name',c.id,(item->>'quantity')::numeric,
     coalesce((prod->'itemCosts'->>(idx::int-1))::numeric,0),(item->>'unitPrice')::numeric
   FROM jsonb_array_elements(doc->'items') WITH ORDINALITY AS lines(item,idx)
   LEFT JOIN crm.operation_catalog c ON c.id=(item->>'catalogId')::int ORDER BY idx;
 END IF;
 UPDATE crm.apitinho_event_jobs SET state='done',event_id=ev.id,proposal_id=proposal,
   items_hash=CASE WHEN change_items THEN (SELECT md5(jsonb_agg(to_jsonb(i) ORDER BY i.id)::text) FROM crm.operation_items i WHERE event_id=ev.id) END
 WHERE outbox_id=o.id;
 RETURN 'done';
END $$;
REVOKE ALL ON FUNCTION crm.apitinho_pricing(text[]),crm.apitinho_stage_event(bigint,bigint,text,jsonb,text,int,bytea,jsonb),crm.apitinho_apply_event() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.apitinho_pricing(text[]),crm.apitinho_stage_event(bigint,bigint,text,jsonb,text,int,bytea,jsonb),crm.apitinho_apply_event() TO apitinho_worker;
COMMIT;
