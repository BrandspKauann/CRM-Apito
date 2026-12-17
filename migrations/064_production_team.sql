BEGIN;
SET LOCAL lock_timeout='5s';
-- Retirar da lista de vagas sem eliminar o histórico de convites recusados.
ALTER TABLE crm.event_role_fees ADD COLUMN IF NOT EXISTS retired boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION crm.prepare_won_team(event_key integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ev record; sid int; rid int; r record; kept int[]:=ARRAY[]::int[];
BEGIN
 SELECT e.*,coalesce((SELECT h.production FROM crm.event_production h WHERE h.event_id=e.id
    ORDER BY h.version DESC LIMIT 1),p.production) AS production,p.snapshot,v.name AS venue INTO ev
 FROM crm.operation_events e JOIN crm.deal_event_links l ON l.event_id=e.id
 JOIN crm.deals d ON d.id=l.deal_id AND d.stage='Ganho'
 LEFT JOIN crm.deal_proposals p ON p.id=l.proposal_id AND p.decision='approved'
 LEFT JOIN crm.operation_venues v ON v.id=e.venue_id
 WHERE e.id=event_key AND e.status='confirmed' FOR UPDATE OF e;
 IF NOT FOUND OR ev.starts_at IS NULL OR ev.ends_at IS NULL OR ev.ends_at<=ev.starts_at THEN RETURN NULL; END IF;
 sid:=ev.staffing_event_id;
 IF sid IS NULL THEN
   INSERT INTO crm.staffing_events(name,starts_at,ends_at,location)
     VALUES(ev.name,ev.starts_at,ev.ends_at,coalesce(ev.venue,ev.snapshot->>'venue','')) RETURNING id INTO sid;
   UPDATE crm.operation_events SET staffing_event_id=sid WHERE id=ev.id;
 END IF;
 IF jsonb_typeof(ev.production->'lines') IS DISTINCT FROM 'array' THEN RETURN sid; END IF;
 FOR r IN
   WITH lines AS (
    SELECT coalesce(pr.name,left(btrim(regexp_replace(x->>'name','^.* — ','')),120)) AS role_name,
      CASE WHEN pr.id IS NOT NULL THEN 1
           WHEN x->>'quantity' ~ '^[0-9]+(\.0+)?$' THEN (x->>'quantity')::numeric END AS qty,
      CASE WHEN x->>'unitCost' ~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' THEN (x->>'unitCost')::numeric END AS unit,
      pr.id IS NULL AS open_slot
    FROM jsonb_array_elements(ev.production->'lines') x
    LEFT JOIN crm.staffing_assignments a ON 'convite-'||a.id=x->>'id' AND a.status='confirmed'
    LEFT JOIN crm.staffing_roles pr ON pr.id=a.role_id AND pr.event_id=sid
    WHERE x->>'category' IN ('staff','cast') AND (coalesce(x->>'id','') !~ '^convite-' OR pr.id IS NOT NULL)
   )
   SELECT role_name,sum(qty) AS slots, bool_or(open_slot) AS has_open,
     CASE WHEN count(DISTINCT unit) FILTER(WHERE open_slot)=1
      AND bool_and(unit IS NOT NULL) FILTER(WHERE open_slot) THEN min(unit) FILTER(WHERE open_slot) END AS fee
   FROM lines WHERE qty>0 AND role_name<>'' GROUP BY role_name ORDER BY role_name
 LOOP
   IF r.slots>999 THEN RAISE EXCEPTION 'Confira a quantidade de profissionais por função. Limite de 999.'; END IF;
   INSERT INTO crm.staffing_roles(event_id,name,capacity) VALUES(sid,r.role_name,r.slots::int)
     ON CONFLICT(event_id,name) DO UPDATE SET capacity=excluded.capacity RETURNING id INTO rid;
   INSERT INTO crm.event_role_fees(role_id,fee) VALUES(rid,r.fee)
     ON CONFLICT(role_id) DO UPDATE SET retired=false,
      fee=CASE WHEN r.has_open THEN excluded.fee ELSE crm.event_role_fees.fee END;
   kept:=array_append(kept,rid);
 END LOOP;
 UPDATE crm.event_role_fees f SET retired=true FROM crm.staffing_roles p
  WHERE f.role_id=p.id AND p.event_id=sid AND NOT (p.id=ANY(kept)) AND NOT f.retired;
 SELECT p.name INTO r FROM crm.staffing_roles p JOIN crm.event_role_fees f ON f.role_id=p.id
 WHERE p.event_id=sid AND (SELECT count(*) FROM crm.staffing_assignments a
   LEFT JOIN crm.event_team_delivery d ON d.assignment_id=a.id
   WHERE a.role_id=p.id AND (a.status='confirmed' OR
    (a.status='invited' AND (a.shared_at IS NOT NULL OR d.delivery IN ('pending','sent','unknown')))))
     >CASE WHEN f.retired THEN 0 ELSE p.capacity END LIMIT 1;
 IF FOUND THEN RAISE EXCEPTION 'Há mais convites em andamento ou confirmações que vagas em %. Revise a equipe antes de reduzir.',r.name; END IF;
 RETURN sid;
END $$;
REVOKE ALL ON FUNCTION crm.prepare_won_team(integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION crm.sync_production_team() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM crm.prepare_won_team(NEW.event_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.sync_production_team() FROM PUBLIC;
DROP TRIGGER IF EXISTS sync_production_team ON crm.event_production;
CREATE TRIGGER sync_production_team AFTER INSERT ON crm.event_production
 FOR EACH ROW WHEN (NEW.action IN ('issue','save')) EXECUTE FUNCTION crm.sync_production_team();
-- Revalida também convites de telas abertas antes de uma redução de vagas.
CREATE OR REPLACE FUNCTION crm.guard_role_invite() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE slot record;
BEGIN
 SELECT r.id,r.capacity,coalesce(f.retired,false) AS retired INTO slot
 FROM crm.staffing_assignments a JOIN crm.staffing_roles r ON r.id=a.role_id
 LEFT JOIN crm.event_role_fees f ON f.role_id=r.id
 WHERE a.id=NEW.assignment_id FOR UPDATE OF r;
 IF slot.retired OR (SELECT count(*) FROM crm.staffing_assignments a
   LEFT JOIN crm.event_team_delivery d ON d.assignment_id=a.id
   WHERE a.role_id=slot.id AND a.id<>NEW.assignment_id AND (a.status='confirmed' OR
    (a.status='invited' AND (a.shared_at IS NOT NULL OR d.delivery IN ('pending','sent','unknown')))))>=slot.capacity
 THEN RAISE EXCEPTION 'Vaga indisponível. Atualize a equipe do evento.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.guard_role_invite() FROM PUBLIC;
DROP TRIGGER IF EXISTS guard_role_invite ON crm.event_invitations;
CREATE TRIGGER guard_role_invite BEFORE INSERT OR UPDATE OF invite_text ON crm.event_invitations
 FOR EACH ROW EXECUTE FUNCTION crm.guard_role_invite();
COMMIT;
