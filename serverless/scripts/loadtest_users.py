"""Throwaway, pre-verified users for LOCAL k6 contract runs (phase9-development ONLY).

    python serverless/scripts/loadtest_users.py create <n> <out.json> [--app http://localhost:8788]
    python serverless/scripts/loadtest_users.py cleanup
    --http: same SQL over Neon's HTTPS SQL endpoint (port 443; lib/neon-http.js wire format) for networks
    that block 5432. Same branch guard, same two statements.

- `create` signs each user up through the REAL /api/auth/sign-up/email of the given app (a local
  `wrangler pages dev`), then marks exactly those accounts verified. That is SIMULATED e-mail
  verification, as in e2e_live.py, and applies only to `psu9b-k6-*@example.com`.
- Passwords are random per run and written only to <out.json>, which must be outside the repository.
  They are never printed.
- `cleanup` deletes every `psu9b-k6-*@example.com` account; profiles go with the FK cascade.
- Refuses to run unless neon_dev.py confirms the branch is phase9-development, and refuses a small n
  cap breach (at most 50 users: this is for contract checks, not load).
"""
import json
import re
import secrets
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

PATTERN = "psu9b-k6-%@example.com"
ROOT = Path(__file__).resolve().parents[2]


def post(app, path, body):
    req = urllib.request.Request(f"{app}{path}", data=json.dumps(body).encode(), method="POST",
                                 headers={"content-type": "application/json", "origin": app,
                                          # Cloudflare answers 1010 to urllib's default UA on *.pages.dev
                                          "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                                        "(KHTML, like Gecko) Chrome/140.0 Safari/537.36"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as exc:
        return exc.code


class HttpDb:
    """psycopg-shaped minimum (execute -> .rowcount) over Neon SQL-over-HTTP; never prints the URL."""

    def __init__(self, url):
        host = urllib.parse.urlsplit(url).hostname
        self.endpoint = f"https://api.{host.split('.', 1)[1]}/sql"
        self.url = url

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params):
        n = iter(range(1, 100))
        text = re.sub(r"%s", lambda _: f"${next(n)}", sql)
        args = ["{" + ",".join(f'"{x}"' for x in p) + "}" if isinstance(p, list) else p for p in params]
        req = urllib.request.Request(self.endpoint, method="POST", data=json.dumps({"query": text, "params": args}).encode(),
                                     headers={"Neon-Connection-String": self.url, "content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return type("R", (), {"rowcount": json.load(r).get("rowCount")})()


def main():
    env = neon_dev.load_env()
    neon_dev.verify_branch(env)  # UNSAFE-exits unless phase9-development
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    url = env["NEON_MIGRATION_DATABASE_URL"]
    with (HttpDb(url) if "--http" in sys.argv else psycopg.connect(url)) as db:
        if cmd == "cleanup":
            n = db.execute('DELETE FROM neon_auth."user" WHERE email LIKE %s', (PATTERN,)).rowcount
            print(f"deleted {n} psu9b-k6 account(s)")
            return
        if cmd != "create" or len(sys.argv) < 4:
            sys.exit(__doc__)
        n, out = int(sys.argv[2]), Path(sys.argv[3]).resolve()
        app = sys.argv[sys.argv.index("--app") + 1] if "--app" in sys.argv else "http://localhost:8788"
        if not 1 <= n <= 50:
            sys.exit("n must be 1..50 (contract checks, not load)")
        if ROOT in out.parents:
            sys.exit("out.json must be outside the repository")
        run = secrets.token_hex(3)
        users = []
        for i in range(n):
            email = f"psu9b-k6-{run}-{i}@example.com"
            password = "K6-" + secrets.token_urlsafe(14)
            status = post(app, "/api/auth/sign-up/email",
                          {"email": email, "password": password, "name": f"k6_{run}_{i}",
                           "callbackURL": f"{app}/accounts/verify-email/"})
            if status != 200:
                sys.exit(f"sign-up {i} returned HTTP {status}; stopping")
            users.append({"email": email, "password": password})
        emails = [u["email"] for u in users]
        v = db.execute('UPDATE neon_auth."user" SET "emailVerified" = true WHERE email = ANY(%s) AND email LIKE %s',
                       (emails, PATTERN)).rowcount
        out.write_text(json.dumps(users), encoding="utf-8")
        print(f"created {len(users)} users (run {run}); SIMULATED verification on {v}; credentials in {out.name}")


if __name__ == "__main__":
    main()
