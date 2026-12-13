-- One explicitly scheduled batch, with the default policy retained on other dates.
CREATE TABLE wa_notices.schedule (
  campaign text PRIMARY KEY REFERENCES wa_notices.campaign,
  local_day date NOT NULL,
  max_attempts integer NOT NULL CHECK (max_attempts BETWEEN 1 AND 540),
  content_hash text NOT NULL,
  sender text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

DO $migration$
DECLARE
  source text := pg_get_functiondef('wa_notices.tick(text)'::regprocedure);
  old_rule text := $old$IF day_total>=50 OR last_attempt>moment-interval '5 minutes' THEN RETURN 'interval'; END IF;$old$;
  new_rule text := $new$
  IF batch.phase='running' AND EXISTS(SELECT FROM wa_notices.schedule WHERE campaign=key) THEN
    IF NOT EXISTS(SELECT FROM wa_notices.schedule s WHERE s.campaign=key
        AND s.local_day=local_time::date AND s.content_hash=md5(batch.body)
        AND s.sender=batch.sender AND sent<s.max_attempts) THEN
      UPDATE wa_notices.campaign SET phase=CASE WHEN EXISTS(
        SELECT FROM wa_notices.audience WHERE campaign=key AND queued_at IS NULL
      ) THEN 'paused' ELSE 'finished' END WHERE id=key;
      RETURN 'schedule_end';
    END IF;
    IF EXISTS(SELECT FROM wa_notices.audience WHERE campaign=key
          AND queued_at>=date_trunc('minute',moment)) THEN RETURN 'interval'; END IF;
  ELSIF day_total>=50 OR last_attempt>moment-interval '5 minutes' THEN RETURN 'interval';
  END IF;$new$;
BEGIN
  IF strpos(source,old_rule)=0 THEN RAISE EXCEPTION 'Unexpected queue version'; END IF;
  EXECUTE replace(source,old_rule,new_rule);
END $migration$;
