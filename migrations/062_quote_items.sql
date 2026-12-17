BEGIN;
SET LOCAL lock_timeout='3s';
-- Duas atrações e a sonorização. Preserve os vínculos, as permissões e
-- qualquer alteração da rotina de segunda via instalada após a migração 054.
DO $migration$
DECLARE
 f regprocedure;
 old_definition text;
 updated text;
BEGIN
 FOREACH f IN ARRAY ARRAY[
  'crm.apitinho_pricing(text[])'::regprocedure,
  'crm.apitinho_stage_event(bigint,bigint,text,jsonb,text,integer,bytea,jsonb)'::regprocedure
 ] LOOP
   old_definition:=pg_get_functiondef(f);
   IF strpos(old_definition,'BETWEEN 1 AND 3')>0 AND strpos(old_definition,'BETWEEN 1 AND 2')=0 THEN CONTINUE; END IF;
   updated:=replace(old_definition,'BETWEEN 1 AND 2','BETWEEN 1 AND 3');
   IF old_definition=updated OR array_length(string_to_array(old_definition,'BETWEEN 1 AND 2'),1)<>2 THEN
     RAISE EXCEPTION 'Limite inesperado em %. Confira a versão instalada antes da alteração.',f;
   END IF;
   EXECUTE updated;
 END LOOP;
END
$migration$;
COMMIT;
