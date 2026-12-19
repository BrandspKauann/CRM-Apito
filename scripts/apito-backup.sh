#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${RESTIC_REPOSITORY:?Configure o repositório externo}"
: "${RESTIC_PASSWORD_FILE:?Configure o arquivo de senha protegido}"
case "$RESTIC_REPOSITORY" in s3:https://*|sftp:*|rest:https://*|b2:*|azure:*|gs:*) ;; *) echo 'Destino externo obrigatório' >&2;exit 2;; esac
exec 9>/run/apito-backup.lock
flock -n 9 || exit 1
db=apito-crm-postgres
case "${1:-backup}" in
backup)
 restic backup --stdin-from-command --stdin-filename brain_apito.dump --tag apito-crm -- docker exec "$db" pg_dump -U apito_admin --format=custom --no-owner brain_apito
 restic check
 restic forget --tag apito-crm --keep-daily 30 --keep-weekly 13 --dry-run
 ;;
restore-test)
 # No link or published port to the live database.
 instance=$(docker run -d --network none --rm --name "restore-apito-$$" -e POSTGRES_HOST_AUTH_METHOD=trust "$(docker inspect -f '{{.Image}}' "$db")")
 trap 'docker stop "$instance" >/dev/null' EXIT
 for i in {1..60}; do docker exec "$instance" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1 && break; sleep 1; done
 restic dump --tag apito-crm latest /brain_apito.dump |
 docker exec -i "$instance" pg_restore -U postgres --exit-on-error --no-owner --no-privileges -d postgres
 docker exec "$instance" psql -U postgres -v ON_ERROR_STOP=1 -c 'SELECT count(*) FROM crm.deals; SELECT count(*) FROM brain.contacts;' >/dev/null
 ;;
*) exit 2;;
esac
