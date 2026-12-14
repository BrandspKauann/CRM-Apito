-- Execute inside a transaction. Keep originals for a reversible consolidation.
SET LOCAL lock_timeout='5s';
ALTER TABLE brain.contacts ADD COLUMN IF NOT EXISTS phones text[],
  ADD COLUMN IF NOT EXISTS emails text[],
  ADD COLUMN IF NOT EXISTS merged_into integer REFERENCES brain.contacts(id);
CREATE INDEX IF NOT EXISTS contacts_merged_into ON brain.contacts(merged_into) WHERE merged_into IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbox_kommo_lead ON crm.commercial_inbox ((attribution->>'kommo_lead_id')) WHERE source='kommo';
CREATE INDEX IF NOT EXISTS inbox_by_deal ON crm.commercial_inbox (converted_deal_id) WHERE converted_deal_id IS NOT NULL;
CREATE OR REPLACE FUNCTION brain.phone_key(raw text) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
DECLARE digits text := regexp_replace(raw,'[^0-9]','','g');
BEGIN
  IF raw !~ '^[[:space:]+0-9().\[\]-]+$' OR digits ~ '^([0-9])\1+$' THEN RETURN NULL; END IF;
  IF digits LIKE '00%' THEN digits:=substr(digits,3);
  ELSIF btrim(raw) NOT LIKE '+%' THEN
    IF digits ~ '^0[1-9][0-9]{9,10}$' THEN digits:=substr(digits,2); END IF;
    IF digits ~ '^[1-9][0-9]{9,10}$' THEN digits:='55'||digits; END IF;
  END IF;
  IF digits LIKE '55%' AND digits !~ '^55[1-9][0-9]{9,10}$' THEN RETURN NULL; END IF;
  IF digits ~ '^[1-9][0-9]{7,14}$' THEN RETURN digits; END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION brain.method_key(kind text, raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN kind='phone' THEN brain.phone_key(raw)
    WHEN kind='email' AND btrim(raw) ~ '^[^@ ,;]+@[^@ ,;]+\.[^@ ,;]+$' THEN lower(btrim(raw)) END
$$;
CREATE OR REPLACE FUNCTION brain.method_list(kind text, first_value text, extras text[]) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $$
  SELECT array_agg(val ORDER BY pos) FROM (
    SELECT DISTINCT ON (k) val,pos FROM (
      SELECT btrim(raw) val,coalesce(brain.method_key(kind,raw),lower(btrim(raw))) k,pos
      FROM unnest(array_prepend(first_value,extras)) WITH ORDINALITY t(raw,pos)
      WHERE nullif(btrim(raw),'') IS NOT NULL
    ) x ORDER BY k,pos
  ) y
$$;

CREATE TABLE IF NOT EXISTS brain.contact_identities (
  contact_id int NOT NULL REFERENCES brain.contacts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('phone','email')), key text NOT NULL,
  shared boolean NOT NULL DEFAULT false, PRIMARY KEY(contact_id,kind,key)
);
CREATE INDEX IF NOT EXISTS contact_method_lookup ON brain.contact_identities(kind,key);
CREATE UNIQUE INDEX IF NOT EXISTS contact_identity_unique ON brain.contact_identities(kind,key) WHERE NOT shared;

CREATE OR REPLACE VIEW brain.contact_phones AS SELECT contact_id,key FROM brain.contact_identities WHERE kind='phone';
CREATE OR REPLACE VIEW brain.contact_keys AS
 SELECT id AS contact_id,kind,brain.method_key(kind,val) AS key
 FROM brain.contacts c CROSS JOIN LATERAL (
   SELECT 'phone' kind,unnest(coalesce(c.phones,ARRAY[c.phone])) val
   UNION ALL SELECT 'email',unnest(coalesce(c.emails,ARRAY[c.email]))
 ) v WHERE merged_into IS NULL AND brain.method_key(kind,val) IS NOT NULL;

-- Preserve old shared company numbers. No new profile may claim a used key,
-- including simultaneous requests and secondary methods.
CREATE OR REPLACE FUNCTION brain.contact_normalize() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.merged_into IS NOT NULL THEN
    IF TG_OP='UPDATE' AND OLD.merged_into IS NULL AND NEW.merged_into<>NEW.id THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Contato consolidado' USING ERRCODE='23505',CONSTRAINT='contact_identity_unique';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.phone IS DISTINCT FROM OLD.phone AND NEW.phones IS NOT DISTINCT FROM OLD.phones THEN
      NEW.phones:=array_remove(OLD.phones,OLD.phone);
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email AND NEW.emails IS NOT DISTINCT FROM OLD.emails THEN
      NEW.emails:=array_remove(OLD.emails,OLD.email);
    END IF;
  END IF;
  NEW.phones:=brain.method_list('phone',NEW.phone,NEW.phones);
  NEW.emails:=brain.method_list('email',NEW.email,NEW.emails);
  NEW.phone:=coalesce(NEW.phones[1],''); NEW.email:=coalesce(NEW.emails[1],'');
  IF coalesce(cardinality(NEW.phones),0)<2 THEN NEW.phones:=NULL; END IF;
  IF coalesce(cardinality(NEW.emails),0)<2 THEN NEW.emails:=NULL; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION brain.contact_index_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE entry record;
BEGIN
  DELETE FROM brain.contact_identities i WHERE i.contact_id=NEW.id
    AND NOT EXISTS (SELECT FROM brain.contact_keys ck WHERE ck.contact_id=NEW.id AND ck.kind=i.kind AND ck.key=i.key);
  FOR entry IN SELECT kind,key FROM brain.contact_keys WHERE contact_id=NEW.id ORDER BY kind,key LOOP
    IF EXISTS (SELECT FROM brain.contact_identities i WHERE i.contact_id=NEW.id AND i.kind=entry.kind AND i.key=entry.key) THEN CONTINUE; END IF;
    IF EXISTS (SELECT FROM brain.contact_identities i WHERE i.kind=entry.kind AND i.key=entry.key) THEN
      RAISE EXCEPTION 'Contato já cadastrado' USING ERRCODE='23505',CONSTRAINT='contact_identity_unique';
    END IF;
    INSERT INTO brain.contact_identities(contact_id,kind,key) VALUES(NEW.id,entry.kind,entry.key);
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION brain.contact_index_update() FROM PUBLIC;
CREATE OR REPLACE TRIGGER normalize_contact BEFORE INSERT OR UPDATE ON brain.contacts
FOR EACH ROW EXECUTE FUNCTION brain.contact_normalize();
CREATE OR REPLACE TRIGGER index_contact AFTER INSERT OR UPDATE OF phone,phones,email,emails,merged_into ON brain.contacts
FOR EACH ROW EXECUTE FUNCTION brain.contact_index_update();
INSERT INTO brain.contact_identities (contact_id,kind,key,shared)
SELECT contact_id,kind,key,count(*) OVER(PARTITION BY kind,key)>1 FROM brain.contact_keys
ON CONFLICT(contact_id,kind,key) DO NOTHING;
GRANT SELECT ON brain.contact_identities TO brain_crm,brain_owner,crm_web_vps;
GRANT SELECT ON brain.contact_phones TO apito_whatsapp,brain_crm,brain_owner,crm_web_vps;
GRANT EXECUTE ON FUNCTION brain.phone_key(text) TO apito_whatsapp,brain_crm,brain_owner,crm_web_vps;

-- Resolve verified identities in the running reader too, without a session restart.
CREATE OR REPLACE FUNCTION crm.resolve_whatsapp_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE matched int;
BEGIN
  IF NEW.contact_manually_linked OR NEW.chat_id LIKE 'group:%' THEN RETURN NEW; END IF;
  IF NEW.contact_id IS NOT NULL THEN
    SELECT coalesce(merged_into,id) INTO matched FROM brain.contacts WHERE id=NEW.contact_id;
    NEW.contact_id:=matched;
  ELSIF NEW.phone<>'' THEN
    SELECT min(contact_id) INTO matched FROM brain.contact_phones WHERE key=brain.phone_key(NEW.phone) HAVING count(*)=1;
    NEW.contact_id:=matched;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.resolve_whatsapp_contact() FROM PUBLIC;
CREATE OR REPLACE TRIGGER resolve_whatsapp_contact BEFORE INSERT OR UPDATE OF phone,contact_id ON crm.whatsapp_conversations
FOR EACH ROW EXECUTE FUNCTION crm.resolve_whatsapp_contact();
CREATE OR REPLACE FUNCTION crm.tag_whatsapp_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.status='new' AND NEW.created_by='Integração WhatsApp' AND EXISTS (
    SELECT FROM crm.whatsapp_outbox o WHERE o.conversation_id::text=NEW.source_ref
      AND o.status='accepted' AND o.author='Apito de Mestre / comunicado'
      AND o.created_at BETWEEN NEW.created_at-interval '72 hours' AND NEW.created_at
  ) THEN
    NEW.status:='archived';
    NEW.notes:=left(concat_ws(' · ',nullif(NEW.notes,''),'Conversa após comunicado'),3000);
  END IF;
  NEW.attribution:=coalesce(NEW.attribution,'{}'::jsonb)||'{"channel":"whatsapp"}'::jsonb;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.tag_whatsapp_entry() FROM PUBLIC;
CREATE OR REPLACE TRIGGER tag_whatsapp_entry BEFORE INSERT ON crm.commercial_inbox
FOR EACH ROW WHEN (NEW.source='whatsapp') EXECUTE FUNCTION crm.tag_whatsapp_entry();

CREATE OR REPLACE FUNCTION crm.register_whatsapp_opportunity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  thread_id integer := NEW.source_ref::integer;
  pipeline_id integer;
  first_stage text;
  person_id integer;
  opportunity_id integer;
BEGIN
  IF NOT EXISTS (
    SELECT FROM crm.whatsapp_conversations w
    WHERE w.id=thread_id AND w.phone=NEW.phone AND w.contact_id IS NULL
      AND w.chat_id NOT LIKE 'group:%'
      AND EXISTS (SELECT FROM crm.whatsapp_messages m WHERE m.conversation_id=w.id AND m.direction='inbound')
  ) THEN
    RETURN NEW;
  END IF;
  SELECT p.id,p.stages->0->>'key' INTO pipeline_id,first_stage
  FROM crm.commercial_pipelines p WHERE p.is_main;
  IF nullif(first_stage,'') IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(51482,hashtext(coalesce(brain.phone_key(NEW.phone),NEW.phone)));
  IF brain.phone_key(NEW.phone) IS NULL OR EXISTS (
    SELECT FROM brain.contact_phones WHERE key=brain.phone_key(NEW.phone)
  ) THEN
    RETURN NEW;
  END IF;
  BEGIN
    INSERT INTO brain.contacts(name,email,phone)
    VALUES(coalesce(nullif(NEW.contact_name,''),NEW.phone),'',NEW.phone)
    RETURNING id INTO person_id;
  EXCEPTION WHEN unique_violation THEN
    IF NOT EXISTS (SELECT FROM brain.contact_phones WHERE key=brain.phone_key(NEW.phone)) THEN RAISE; END IF;
    RETURN NEW;
  END;
  INSERT INTO crm.deals(name,contact,stage,amount,notes)
  VALUES(NEW.title,person_id,first_stage,0,NEW.notes)
  RETURNING id INTO opportunity_id;
  INSERT INTO crm.commercial_deal_pipelines(deal_id,pipeline_id)
  VALUES(opportunity_id,pipeline_id);
  UPDATE crm.whatsapp_conversations SET contact_id=person_id WHERE id=thread_id;
  UPDATE crm.commercial_inbox SET status='converted',converted_deal_id=opportunity_id WHERE id=NEW.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION crm.register_whatsapp_opportunity() FROM PUBLIC;
