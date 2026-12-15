CREATE OR REPLACE FUNCTION crm.guard_venue_postal_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cep text := regexp_replace(coalesce(NEW.postal_code,''),'[^0-9]','','g');
BEGIN
  IF TG_OP='UPDATE' AND NEW.postal_code IS NOT DISTINCT FROM OLD.postal_code THEN RETURN NEW; END IF;
  IF cep='' THEN RETURN NEW; END IF;
  IF cep !~ '^[0-9]{8}$' THEN
    RAISE EXCEPTION 'CEP inválido' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(18841,hashtext(cep));
  IF EXISTS (SELECT FROM crm.operation_venues WHERE id<>coalesce(NEW.id,0)
    AND regexp_replace(coalesce(postal_code,''),'[^0-9]','','g')=cep) THEN
    RAISE EXCEPTION 'CEP já cadastrado' USING ERRCODE='23505',CONSTRAINT='operation_venues_postal_unique';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.guard_venue_postal_code() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_venue_postal_code BEFORE INSERT OR UPDATE OF postal_code ON crm.operation_venues
FOR EACH ROW EXECUTE FUNCTION crm.guard_venue_postal_code();
