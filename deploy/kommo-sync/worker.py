"""Advance the existing Kommo connection without handling its credentials."""

import argparse
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class DirectEndpoint(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def run(rounds, endpoint, secret):
    if not re.fullmatch(r"[a-f0-9]{64}", secret):
        raise ValueError("invalid_worker_configuration")
    opener = build_opener(DirectEndpoint())
    for attempt in range(1, rounds + 1):
        request = Request(
            endpoint,
            data=b"{}",
            method="POST",
            headers={
                "Authorization": "Bearer " + secret,
                "Content-Type": "application/json",
                "User-Agent": "Brain-Apito-Kommo-Sync/1.0",
            },
        )
        with opener.open(request, timeout=24) as response:
            data = json.loads(response.read(64 * 1024))
        status = data.get("status")
        if not isinstance(status, str) or not re.fullmatch(r"[a-z_]{2,40}", status):
            raise ValueError("invalid_sync_response")
        counters = {field: data[field] for field in ("processed", "changed") if type(data.get(field)) is int}
        print(json.dumps({"round": attempt, "status": status, **counters}), flush=True)
        if status == "error":
            raise ValueError("synchronization_not_configured")
        if status not in ("more", "running") and data.get("hasMore") is not True:
            break
        if attempt < rounds:
            time.sleep(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--rounds", type=int, choices=range(1, 31), default=3)
    parser.add_argument("--secret-file")
    args = parser.parse_args()
    try:
        credential = Path(args.secret_file or Path(os.environ["CREDENTIALS_DIRECTORY"]) / "worker_token")
        run(args.rounds, "https://crm-apito.vercel.app/api/internal/kommo-sync", credential.read_text().strip())
    except HTTPError as error:
        print(json.dumps({"status": "http_error", "code": error.code}), file=sys.stderr)
        return 1
    except (KeyError, OSError, ValueError, URLError) as error:
        print(json.dumps({"status": "worker_error", "type": type(error).__name__}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
