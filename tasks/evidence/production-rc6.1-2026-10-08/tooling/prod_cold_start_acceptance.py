"""RC6.1 production COLD-START auth acceptance (D32 limiter timeout 5 s). Never prints secrets.

    python prod_cold_start_acceptance.py <new e-mail address>

1. Read-only baseline (this query is the LAST database contact before the wait): users total / unverified, today's
   e-mail budget row.
2. Wait, touching ONLY the Neon management API (never the database), until the production endpoint reports
   `current_state = idle` (suspended naturally by Neon's default idle suspend). Nothing is changed in Neon.
3. Exactly ONE `POST https://financepsuguide.com/api/auth/sign-up/email` for the new address (random password,
   never printed), timed end to end.
4. Read-only after: the Neon operations show a `start_compute` caused by that request; users total / unverified;
   e-mail budget. PASS only if: the endpoint was idle right before the request, the response is 200 (not
   503 limiter_unavailable), the new user is unverified with no session token (verification enforced), exactly one
   user was added; or, if the sign-up failed downstream, no user was added (no partial account).
"""
import datetime
import json
import secrets
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_prod  # noqa: E402

SITE = "https://financepsuguide.com"
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
email = sys.argv[1]
env = neon_prod.load_env()
EP = f"/projects/{env['PRODUCTION_PROJECT_ID']}/endpoints/{env['PRODUCTION_ENDPOINT_ID']}"
ok = True


def now():
    return datetime.datetime.now(IST).strftime("%H:%M:%S IST")


def check(cond, label, detail=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""), flush=True)


def db_state():
    with neon_prod.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        users = c.execute('SELECT count(*), count(*) FILTER (WHERE NOT "emailVerified") FROM neon_auth."user"').fetchone()
        budget = c.execute("SELECT sent FROM app_private.auth_email_budget WHERE day = (now() AT TIME ZONE 'UTC')::date").fetchone()
        found = c.execute('SELECT "emailVerified" FROM neon_auth."user" WHERE lower(email) = lower(%s)', (email,)).fetchone()
        sessions = c.execute('SELECT count(*) FROM neon_auth.session s JOIN neon_auth."user" u ON u.id = s."userId" '
                             'WHERE lower(u.email) = lower(%s)', (email,)).fetchone()[0]
    return users, (budget[0] if budget else 0), found, sessions


users0, budget0, found0, _ = db_state()
print(f"{now()} baseline: users={users0[0]} unverified={users0[1]} budget_today={budget0}; address unused={found0 is None}", flush=True)
if found0 is not None:
    sys.exit("STOP: the address is already registered; choose a new one")

start = time.time()
while True:
    state = neon_prod.neon_api(env, EP, "GET")["endpoint"].get("current_state")
    if state == "idle":
        break
    if time.time() - start > 1800:
        sys.exit(f"STOP: the endpoint did not suspend within 30 min (state {state}); nothing sent")
    time.sleep(30)
idle_at = now()
print(f"{idle_at} endpoint current_state=idle after {int(time.time() - start)} s of waiting (no database contact)", flush=True)

body = json.dumps({"email": email, "password": secrets.token_urlsafe(24), "name": "rc61coldstart",
                   "callbackURL": f"{SITE}/accounts/verify-email/"}).encode()
req = urllib.request.Request(f"{SITE}/api/auth/sign-up/email", method="POST", data=body, headers={
    "Content-Type": "application/json", "Origin": SITE, "User-Agent": "Mozilla/5.0 Chrome/140 psu-rc6.1-coldstart"})
del body
sent_utc = datetime.datetime.now(datetime.timezone.utc)
t0 = time.time()
try:
    r = urllib.request.urlopen(req, timeout=60)
    status, raw, ray = r.status, r.read(), r.headers.get("cf-ray")
except urllib.error.HTTPError as e:
    status, raw, ray = e.code, e.read(), e.headers.get("cf-ray")
elapsed = int((time.time() - t0) * 1000)
data = json.loads(raw or b"null") if raw[:1] in (b"{", b"[") else None
print(f"{now()} POST /api/auth/sign-up/email -> HTTP {status} in {elapsed} ms (cf-ray {ray}); "
      f"error={(data or {}).get('error') if isinstance(data, dict) else None}", flush=True)

ops = neon_prod.neon_api(env, f"/projects/{env['PRODUCTION_PROJECT_ID']}/operations?limit=10", "GET")["operations"]
starts = [o for o in ops if o.get("endpoint_id") == env["PRODUCTION_ENDPOINT_ID"] and o["action"] == "start_compute"
          and datetime.datetime.fromisoformat(o["created_at"].replace("Z", "+00:00")) >= sent_utc - datetime.timedelta(seconds=5)]
cold = starts[0] if starts else None
check(cold is not None, "the request woke a suspended compute (start_compute at the request)",
      f"{cold['created_at']} {cold.get('total_duration_ms')} ms" if cold else "no start_compute found")
check(status != 503 or (data or {}).get("error") != "limiter_unavailable", "no 503 limiter_unavailable on the cold start")
users1, budget1, found1, sessions1 = db_state()
if status == 200:
    check(isinstance(data, dict) and data.get("token") is None and (data.get("user") or {}).get("emailVerified") is False,
          "sign-up 200: no session token, emailVerified=false (verification enforced)")
    check(found1 is not None and found1[0] is False and sessions1 == 0, "the new user exists, unverified, with no session")
    check(users1 == (users0[0] + 1, users0[1] + 1), "exactly one (unverified) user added", f"{users0} -> {users1}")
    check(budget1 == budget0 + 1, "counted once by D32 (e-mail budget +1)", f"{budget0} -> {budget1}")
    print(f"TEST ACCOUNT CREATED (not deleted): {email} id={(data.get('user') or {}).get('id')}")
else:
    check(False, "sign-up succeeded on the cold start", f"HTTP {status}")
    check(users1 == users0 and found1 is None, "no partial account after the failed sign-up", f"{users0} -> {users1}")
print("COLD-START ACCEPTANCE:", "PASS" if ok else "FAIL")
