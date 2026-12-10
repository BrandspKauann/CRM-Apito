BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS crm.whatsapp_audio (
  conversation_id integer NOT NULL,
  provider_id text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN (
    'audio/aac','audio/amr','audio/mp4','audio/mpeg','audio/ogg','audio/wav','audio/webm'
  )),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 4194304),
  PRIMARY KEY (conversation_id, provider_id),
  FOREIGN KEY (conversation_id, provider_id)
    REFERENCES crm.whatsapp_messages(conversation_id, provider_id) ON DELETE CASCADE
);

CREATE OR REPLACE FUNCTION crm.register_whatsapp_opportunity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  thread_id integer := NEW.source_ref::integer;
  phone_aliases text[] := ARRAY[NEW.phone,'00'||NEW.phone];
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

  PERFORM pg_advisory_xact_lock(51482,hashtext(NEW.phone));
  IF NEW.phone ~ '^55[1-9][0-9]{9,10}$' THEN
    phone_aliases := array_append(phone_aliases,substr(NEW.phone,3));
  END IF;
  IF EXISTS (
    SELECT FROM brain.contacts p
    WHERE p.phone ~ '^[+]?[0-9 .() -]+$'
      AND regexp_replace(p.phone,'[^0-9]','','g')=ANY(phone_aliases)
  ) THEN
    RETURN NEW;
  END IF;

  INSERT INTO brain.contacts(name,email,phone)
  VALUES(coalesce(nullif(NEW.contact_name,''),NEW.phone),'',NEW.phone)
  RETURNING id INTO person_id;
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

DROP TRIGGER IF EXISTS register_whatsapp_opportunity ON crm.commercial_inbox;
CREATE TRIGGER register_whatsapp_opportunity AFTER INSERT ON crm.commercial_inbox
FOR EACH ROW WHEN (
  NEW.source='whatsapp' AND NEW.created_by='Integração WhatsApp' AND NEW.status='new'
  AND NEW.source_ref ~ '^[1-9][0-9]{0,8}$' AND NEW.phone ~ '^[1-9][0-9]{7,14}$'
)
EXECUTE FUNCTION crm.register_whatsapp_opportunity();

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='brain_crm') THEN
    GRANT SELECT ON crm.whatsapp_audio TO brain_crm;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='apito_whatsapp') THEN
    GRANT INSERT, SELECT (conversation_id,provider_id) ON crm.whatsapp_audio TO apito_whatsapp;
  END IF;
END
$grants$;

COMMIT;
