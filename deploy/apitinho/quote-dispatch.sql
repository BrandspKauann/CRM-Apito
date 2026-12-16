-- Only allow a current, recorded test proposal through the existing commercial hold.
-- Keep the trigger ownership, restricted login, connection guard and all other fences.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $migration$
DECLARE
  before_def text:=pg_get_functiondef('crm.hold_commercial_dispatch()'::regprocedure);
  next_def text;
BEGIN
  IF strpos(before_def,'/* apitinho-test-proposal-v1 */')>0 THEN RETURN; END IF;
  IF md5(before_def)<>'e5a804d0e0c821266c942841ac182f3e' THEN
    RAISE EXCEPTION 'Trava comercial alterada. Reavalie antes de aplicar.';
  END IF;
  next_def:=replace(before_def, 'AND NEW.document_content IS NULL AND EXISTS(', 'AND EXISTS(');
  next_def:=replace(next_def, 'AND m.sent_at>=a.since', $guard$
    AND (NEW.document_content IS NULL OR ( /* apitinho-test-proposal-v1 */
       TG_OP='UPDATE' AND OLD.status='queued' AND NEW.status='sending'
       AND a.state='ai' AND a.cursor_id=l.last_id AND l.intent='qualificado'
       AND l.actor='Apitinho' AND m.direction='inbound' AND a.since<=l.happened_at
       AND NEW.provider_id IS NULL AND NEW.request_id=OLD.request_id
       AND NEW.document_name='Proposta-Apito-'||l.last_id||'.pdf'
       AND NEW.document_mime_type='application/pdf'
       AND octet_length(NEW.document_content) BETWEEN 500 AND 2000000
       AND substring(NEW.document_content from 1 for 5)=convert_to('%PDF-','UTF8')
       AND NEW.document_content=OLD.document_content
       AND NEW.created_at>clock_timestamp()-interval '90 seconds'
       AND EXISTS (SELECT FROM crm.apitinho_status WHERE mode='test' AND enabled AND suffix='8267' AND connected)
    )) AND m.sent_at>=a.since$guard$);
  IF strpos(next_def,'/* apitinho-test-proposal-v1 */')=0 OR next_def=before_def THEN
    RAISE EXCEPTION 'Falha ao validar exceção de PDF';
  END IF;
  EXECUTE next_def;
END $migration$;
COMMIT;
