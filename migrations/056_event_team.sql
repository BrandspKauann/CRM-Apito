BEGIN;
SET LOCAL lock_timeout='5s';

-- Um cadastro ativo só autoriza a seleção. Presença, resposta e convite são fatos distintos.
CREATE TABLE IF NOT EXISTS crm.event_role_fees (
  role_id integer PRIMARY KEY REFERENCES crm.staffing_roles(id) ON DELETE CASCADE,
  fee numeric(12,2) CHECK (fee>=0)
);
CREATE TABLE IF NOT EXISTS crm.event_invitations (
  assignment_id integer PRIMARY KEY REFERENCES crm.staffing_assignments(id) ON DELETE CASCADE,
  fee numeric(12,2) NOT NULL CHECK (fee>=0),
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  phone text, email text, invite_text text NOT NULL,
  wa_invite integer REFERENCES crm.whatsapp_outbox(id), mail_invite bigint,
  wa_group integer REFERENCES crm.whatsapp_outbox(id), mail_group bigint,
  last_notice timestamptz,
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS event_invitation_phone ON crm.event_invitations(phone);
CREATE INDEX IF NOT EXISTS event_invitation_email ON crm.event_invitations(email);
CREATE TABLE IF NOT EXISTS crm.event_presence (
  assignment_id integer PRIMARY KEY REFERENCES crm.staffing_assignments(id) ON DELETE CASCADE,
  attended boolean NOT NULL, attended_by text NOT NULL, attended_at timestamptz NOT NULL
);
REVOKE ALL ON crm.event_presence FROM PUBLIC;
CREATE TABLE IF NOT EXISTS crm.event_comm_state (
 id integer PRIMARY KEY CHECK(id=1), ready_at timestamptz, email boolean, evolution boolean
);
CREATE TABLE IF NOT EXISTS crm.event_replies (
 receipt text PRIMARY KEY, received_at timestamptz NOT NULL, channel text NOT NULL,
 assignment_id integer, proposal_id integer, result text
);

CREATE OR REPLACE FUNCTION crm.event_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT CASE WHEN n ~ '^[1-9][0-9][2-9][0-9]{7,8}$' AND btrim(value) NOT LIKE '+%' THEN '55'||n
             WHEN n ~ '^55[1-9][0-9][2-9][0-9]{7,8}$' THEN n
             WHEN btrim(value) LIKE '+%' AND n ~ '^[1-9][0-9]{7,14}$' THEN n
             WHEN n ~ '^[1-9][0-9]{11,14}$' THEN n END
 FROM (SELECT regexp_replace(value,'[^0-9]','','g') n WHERE btrim(value) ~ '^[+]?[0-9() .-]+$') t
$$;
CREATE OR REPLACE FUNCTION crm.event_group_name(event_name text,starts timestamptz) RETURNS text
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
 SELECT 'Evento '||left(btrim(regexp_replace(regexp_replace(event_name,'[[:space:]]+',' ','g'),'^Evento +','','i')),72)
  ||' '||extract(day from d)::int||' de '||
   (ARRAY['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'])[extract(month from d)::int]
 FROM (SELECT starts AT TIME ZONE 'America/Sao_Paulo' d) t
$$;

-- Sem data, o ganho continua válido e a produção pode preparar a escala depois.
CREATE OR REPLACE FUNCTION crm.prepare_won_team(event_key integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ev record; sid int; rid int; r record;
BEGIN
 SELECT e.*,p.production,p.snapshot,v.name AS venue INTO ev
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
 FOR r IN
    SELECT role_name, sum(qty)::int AS slots,
           CASE WHEN min(unit)=max(unit) AND count(unit)=count(*) THEN min(unit) END AS fee
    FROM (
     SELECT left(btrim(regexp_replace(x->>'name','^.* — ','')),120) AS role_name,
       CASE WHEN x->>'quantity' ~ '^[0-9]{1,3}(\.0+)?$' THEN (x->>'quantity')::numeric END qty,
       CASE WHEN x->>'unitCost' ~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' THEN (x->>'unitCost')::numeric END unit
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ev.production->'lines')='array'
       THEN ev.production->'lines' ELSE '[]'::jsonb END) x WHERE x->>'category' IN ('staff','cast')
    ) lines WHERE qty>0 AND role_name<>'' GROUP BY role_name HAVING sum(qty)<=999 ORDER BY role_name
 LOOP
   INSERT INTO crm.staffing_roles(event_id,name,capacity) VALUES(sid,r.role_name,r.slots)
    ON CONFLICT(event_id,name) DO UPDATE SET capacity=greatest(crm.staffing_roles.capacity,excluded.capacity) RETURNING id INTO rid;
   INSERT INTO crm.event_role_fees(role_id,fee) VALUES(rid,r.fee) ON CONFLICT DO NOTHING;
 END LOOP;
 RETURN sid;
END $$;
REVOKE ALL ON FUNCTION crm.prepare_won_team(integer) FROM PUBLIC;
REVOKE ALL ON crm.event_role_fees,crm.event_invitations,crm.event_comm_state,crm.event_replies FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
  GRANT EXECUTE ON FUNCTION crm.prepare_won_team(integer) TO brain_crm;
  GRANT SELECT ON crm.event_role_fees,crm.event_comm_state,crm.event_invitations TO brain_crm;
  GRANT SELECT,INSERT,UPDATE ON crm.event_presence TO brain_crm;
 END IF;
END $$;
COMMIT;
