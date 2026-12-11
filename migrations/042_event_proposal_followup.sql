BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS crm.proposal_commercial_activity (
 proposal_id integer REFERENCES crm.event_proposals(id),
 action text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(proposal_id,action)
);
CREATE OR REPLACE FUNCTION crm.sync_event_proposal_activity() RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE rec record; action_name text; title_text text; changed integer:=0; today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
 IF NOT pg_try_advisory_xact_lock(718200,42) THEN RETURN 0; END IF;
 FOR rec IN
  SELECT p.id,p.code,e.id AS event_id,e.deal_id,e.name,p.contact_id,p.created_by,p.decision,p.valid_until,
         least(30,greatest(1,coalesce((p.snapshot->>'followUpDays')::int,2))) AS follow_days,
         first_send.at AS sent_at
  FROM crm.event_proposals p
  JOIN crm.operation_events e ON e.id=p.event_id
  LEFT JOIN LATERAL (
    SELECT min(coalesce(w.updated_at,d.created_at)) AS at FROM crm.event_proposal_deliveries d
    LEFT JOIN crm.whatsapp_outbox w ON w.id=d.outbox_id
    WHERE d.proposal_id=p.id AND (d.status='sent' OR w.status='accepted')
  ) first_send ON true
  WHERE e.status IN ('draft','quoted') AND coalesce((p.snapshot->>'commercialTracking')::boolean,true)
    AND (p.decision IS NOT NULL OR first_send.at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM crm.event_proposals n WHERE n.event_id=p.event_id AND n.version>p.version)
 LOOP
  FOREACH action_name IN ARRAY ARRAY['sent',coalesce(rec.decision,'pending')] LOOP
   title_text:=null;
   IF action_name='sent' AND rec.sent_at IS NULL THEN CONTINUE; END IF;
   IF action_name='pending' THEN
    IF rec.valid_until < today THEN action_name:='expired';
    ELSIF rec.sent_at IS NOT NULL AND (rec.sent_at AT TIME ZONE 'America/Sao_Paulo')::date+rec.follow_days <= today THEN action_name:='followup';
    ELSE CONTINUE; END IF;
   END IF;
   INSERT INTO crm.proposal_commercial_activity(proposal_id,action) VALUES(rec.id,action_name) ON CONFLICT DO NOTHING;
   IF NOT FOUND THEN CONTINUE; END IF;
   changed:=changed+1;
   IF action_name='sent' THEN
    UPDATE crm.operation_events SET status='quoted' WHERE id=rec.event_id AND status='draft';
    UPDATE crm.deals SET stage='Proposta' WHERE id=rec.deal_id AND stage IN ('Prospecção','Em contato') AND (contact IS NOT NULL OR company IS NOT NULL);
   ELSIF action_name='changes' THEN
    UPDATE crm.deals SET stage='Em contato' WHERE id=rec.deal_id AND stage='Proposta';
    title_text:='Revisar proposta';
   ELSIF action_name='declined' THEN
    UPDATE crm.deals SET stage='Perdido' WHERE id=rec.deal_id AND stage IN ('Prospecção','Em contato','Proposta');
    title_text:='Registrar motivo da recusa';
   ELSIF action_name='approved' THEN title_text:='Confirmar venda aprovada';
   ELSIF action_name='expired' THEN title_text:='Revisar proposta vencida';
   ELSIF action_name='followup' THEN title_text:='Acompanhar proposta';
   END IF;
   IF title_text IS NOT NULL THEN
    INSERT INTO crm.commercial_tasks(title,kind,responsible,due_on,deal_id,contact_id,created_by,assignee_username,notes)
    VALUES(left(title_text||' · '||rec.name,200),'followup',left(rec.created_by,140),today,rec.deal_id,rec.contact_id,rec.created_by,rec.created_by,rec.code);
   END IF;
  END LOOP;
 END LOOP;
 RETURN changed;
END;
$function$;
REVOKE ALL ON FUNCTION crm.sync_event_proposal_activity() FROM PUBLIC;
GRANT SELECT,INSERT ON crm.proposal_commercial_activity TO brain_crm;
GRANT EXECUTE ON FUNCTION crm.sync_event_proposal_activity() TO brain_crm;
COMMIT;
