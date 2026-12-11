"""Supervisiona exclusivamente a sessão da Central de Suporte."""
import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from connection_policy import decide

INSTANCE = "central-suporte-apito"
API = "https://evolution.apitodemestre.com.br/instance"
SECRET = Path("/srv/apito-support-voice/private/connection")
STATE = Path("/var/lib/apito-support-connection/state.json")
DATABASE_SERVICE = "curso_evolution-api-db"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request(endpoint):
    token = json.loads(SECRET.read_text(encoding="utf-8-sig"))["instanceToken"]
    req = Request(f"{API}/{endpoint}/{INSTANCE}", headers={"apikey": token})
    opener = build_opener(NoRedirect())
    with opener.open(req, timeout=12) as response:
        body = response.read(65537)
        if len(body) > 65536:
            raise ValueError("Resposta acima do limite")
        return json.loads(body)


def connection():
    info = request("connectionState").get("instance") or {}
    if info.get("instanceName") == INSTANCE and info.get("state") in ("open", "close", "connecting"):
        return info["state"]
    return "unknown"


def evidence(live):
    if live == "close":
        return metadata()
    # A própria Evolution confirmou o vínculo atual. Em "connecting" a
    # autenticação ainda pode estar em curso e o resultado é indeterminado.
    return (True if live == "open" else None), None, None, False


# A consulta devolve apenas presença do vínculo, código e horário da queda.
# O campo creds pode conter um objeto ou uma string JSON com o mesmo objeto.
METADATA = """
WITH central AS (
    SELECT i."connectionStatus" AS status, i."disconnectionReasonCode" AS reason,
           EXTRACT(EPOCH FROM i."disconnectionAt" AT TIME ZONE 'UTC') AS disconnected,
           (s.creds::jsonb #>> '{}')::jsonb AS auth
      FROM "Instance" i LEFT JOIN "Session" s ON s."sessionId" = i.id
     WHERE i.name = 'central-suporte-apito'
)
SELECT json_build_object(
    'paired', COALESCE(status IN ('open', 'close')
        AND NULLIF(auth #>> '{me,id}', '') IS NOT NULL
        AND NULLIF(auth #>> '{account,details}', '') IS NOT NULL
        AND jsonb_typeof(auth -> 'signedIdentityKey') = 'object', false),
    'reason', reason, 'disconnected_at', disconnected, 'stored_open', status = 'open')
FROM central;
"""


def run(args, stdin=None):
    result = subprocess.run(args, input=stdin, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, check=True, timeout=8)
    return result.stdout.strip()


def metadata():
    db = run(["docker", "ps", "-q", "--filter",
              f"label=com.docker.swarm.service.name={DATABASE_SERVICE}"])
    if not re.fullmatch(r"[0-9a-f]{12,64}", db):
        raise ValueError("Banco indisponível")
    row = run(["docker", "exec", "-i", db, "sh", "-c",
               'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" '
               '-d "${POSTGRES_DB:-$POSTGRES_USER}" -qAt'], METADATA)
    data = json.loads(row)
    return data["paired"], data["reason"], data["disconnected_at"], data["stored_open"]


def persist(state):
    tmp = STATE.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as out:
        json.dump(state, out)
        out.flush()
        os.fsync(out.fileno())
    tmp.replace(STATE)


def needs_pairing(response):
    qr = response.get("qrcode")
    return bool(response.get("base64") or response.get("pairingCode") or response.get("code")
                or isinstance(qr, dict) and (qr.get("code") or qr.get("base64") or qr.get("pairingCode")))


def tick():
    previous = json.loads(STATE.read_text()) if STATE.exists() else {}
    live = connection()
    now = time.time()
    auth = evidence(live)
    state, action = decide(previous, now, live, *auth)
    if action == "reconnect":
        # Revalida a sessão logo antes da tentativa. Uma corrida com a reconexão
        # nativa, o pareamento manual ou a revogação deve cancelar esta tentativa.
        live = connection()
        current_auth = evidence(live)
        state, action = decide(previous, time.time(), live, *current_auth)
    old_status = previous.get("monitor_status")
    status = live if action == "observe" else action
    state["monitor_status"] = status
    persist(state)
    if action == "reconnect":
        print("Retomando a sessão salva da Central.", flush=True)
        response = request("connect")
        if needs_pairing(response):
            state["pairing_required"] = True
            state["monitor_status"] = "pairing"
            persist(state)
            print("O WhatsApp solicitou pareamento. Tentativas suspensas.")
    elif status != old_status:
        print({"open": "Central conectada.", "close": "Central desconectada, observando.",
               "connecting": "A Central está conectando.", "unknown": "Estado indeterminado.",
               "pairing": "A Central precisa de pareamento ou revisão."}.get(status, "Verificação concluída."))


if __name__ == "__main__":
    try:
        tick()
    except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError, HTTPError):
        # Não publicar dados da resposta, do QR, do banco ou do arquivo de conexão.
        print("Verificação indisponível. O monitor tentará novamente no próximo ciclo.")
        raise SystemExit(1)
