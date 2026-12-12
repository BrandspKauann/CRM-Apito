#!/bin/sh
# Invoke only for the reviewed batch. The fixed SQL takes no external input.
set -eu
exec docker exec -i apito-crm-postgres sh -c 'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d brain_apito' <<'SQL'
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='2s';
SELECT wa_notices.tick('canais-oficiais-202612');
COMMIT;
SQL
