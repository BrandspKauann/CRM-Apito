"""Monitor the existing commercial worker. No credentials or message data leave it."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import select
import subprocess as sp
import time

CONTAINER = "apito-whatsapp-whatsapp-1"
LEDGER = Path("/var/lib/apito-commercial-watch/recovery.json")
PROBE = Path(__file__).with_name("probe.mjs")


def run(*args):
    return sp.run(["docker", *args], timeout=6, check=True, stdout=sp.PIPE,
                  stderr=sp.STDOUT, text=True).stdout.strip()


def matches_close(lines, stamp):
    # Require the exact close event corresponding to the SQLite flag. A later
    # logout, new QR request, or ambiguous log must prevent this recovery.
    events = [line for line in lines.splitlines()
              if "encerrou a sessão" in line or "novo vínculo" in line]
    if len(events) != 1:
        return False
    match = re.fullmatch(r"(\S+) WhatsApp encerrou a sessão\. Código informado: 500", events[0])
    if not match:
        return False
    logged = dt.datetime.fromisoformat(re.sub(r"(\.\d{6})\d+", r"\1", match[1]).replace("Z", "+00:00")).timestamp()
    return -0.1 <= logged - stamp/1000 <= 2


def decision(report, ledger, now):
    if not report["supported"]:
        return "unsupported"
    if report["state"] != "disconnected":
        return report["state"]
    stamp = report["stamp"]
    if stamp is None:
        return "unpaired"
    if stamp == 0:
        return "native_retry"
    if type(stamp) is not int or stamp > now*1000 or stamp < 10**12:
        return "invalid"
    if stamp <= ledger.get("stamp", 0):
        return "already_attempted"
    history = [t for t in ledger.get("attempts", []) if t > now-3600]
    if len(history) >= 4 or (history and now-history[-1] < 60):
        return "cooldown"
    return "verify"


def ask(proc, command):
    proc.stdin.write(command+"\n")
    proc.stdin.flush()
    if not select.select([proc.stdout], [], [], 15)[0]:
        raise TimeoutError()
    return json.loads(proc.stdout.readline())


def supervise(proc, container):
    ledger = json.loads(LEDGER.read_text()) if LEDGER.exists() else {}
    previous, heartbeat, denied = None, 0, None
    while True:
        start = time.monotonic()
        check = ask(proc, "check")
        now = time.time()
        action = decision(check, ledger, now)
        stamp = check["stamp"]
        if action == "verify":
            if stamp == denied:
                action = "manual_review"
            else:
                lines = run("logs", "--timestamps", "--since", str(stamp//1000-1),
                            "--tail", "60", container)
                if not matches_close(lines, stamp):
                    action = "manual_review"
                    if now > stamp/1000+10:
                        denied = stamp
                else:
                    ledger = {"stamp": stamp, "attempts": [
                        t for t in ledger.get("attempts", []) if t > now-3600] + [now]}
                    tmp = LEDGER.with_suffix(".tmp")
                    tmp.write_text(json.dumps(ledger))
                    tmp.replace(LEDGER)
                    result = ask(proc, f"resume {stamp}")
                    action = "resuming" if result["resumed"] else "changed"
        counts = check["outcomes"]
        if "inbound" in check:
            print(json.dumps({"inbound": check["inbound"]}), flush=True)
        if previous != action or start >= heartbeat or any(counts.values()):
            print(json.dumps({"connection": action, "outbox": counts}), flush=True)
            if start >= heartbeat:
                heartbeat = start+55
            previous = action
        time.sleep(max(0, 2-(time.monotonic()-start)))


def main():
    sender = os.environ["COMMERCIAL_ACCOUNT"]
    if not re.fullmatch(r"55[0-9]{11}", sender):
        raise ValueError()
    container = run("inspect", "-f", "{{.Id}}", CONTAINER)
    if not re.fullmatch("[a-f0-9]{64}", container):
        raise ValueError()
    proc = sp.Popen(["docker", "exec", "-i", "--user", "node", container, "node",
                     "--disable-warning=ExperimentalWarning", "--input-type=module",
                     "-e", PROBE.read_text(), sender], stdin=sp.PIPE, stdout=sp.PIPE,
                    stderr=sp.DEVNULL, text=True)
    try:
        supervise(proc, container)
    finally:
        proc.stdin.close()
        proc.wait(timeout=5)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Monitor indisponível:", type(exc).__name__, flush=True)
        raise SystemExit(1)
