BEGIN;
SET LOCAL lock_timeout = '5s';

-- A equipe cadastra as competências verificadas, sem inferir funções pelo nome.
ALTER TABLE crm.staffing_cast ADD COLUMN IF NOT EXISTS skills text[] NOT NULL DEFAULT '{}';

COMMIT;
