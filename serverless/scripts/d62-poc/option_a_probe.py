"""D62-3 Option A probe — DEVELOPMENT branch only (phase9-development). Changes NO Data API configuration.

Neon's PATCH /data-api accepts only `settings` (it silently ignores auth_provider/jwks_url, verified 2026-11-11), so
the provider is switched by the owner in the Neon Console (Data API > Settings > Other Provider, JWKS URL
<preview>/api/session/jwks, JWT audience psu-data-api) or by re-provisioning; this probe only MEASURES what is live:
    mode neon_auth : a Worker token must be rejected (today's state)
    mode external  : Worker token + nonce reads own data; isolation, unknown key, expiry, audience all refused
It creates two throwaway phone-only accounts (no SMS, fictitious numbers) and always deletes them.

    python option_a_probe.py <preview origin> <keyfile> <out file> <neon_auth|external>
"""
import json, subprocess, sys, time, os, urllib.request, urllib.error
from pathlib import Path
import psycopg

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import neon_dev  # noqa: E402

PREVIEW, KEYFILE, OUT, MODE = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3], sys.argv[4]
assert MODE in ("neon_auth", "external")
DEV_PROJECT, DEV_BRANCH, DEV_EP = "wandering-pine-77607644", "br-wild-voice-b3s29q3b", "ep-twilight-voice-b3jjivst"
env = neon_dev.load_env()
assert env["NEON_PROJECT_ID"] == DEV_PROJECT and DEV_EP in env["NEON_MIGRATION_DATABASE_URL"], "refusing: not the dev branch"
DATA = env["PUBLIC_NEON_DATA_API_URL"].rstrip("/")
assert DATA.startswith(f"https://{DEV_EP}.apirest."), "refusing: Data API URL is not the dev endpoint"
API = f"https://console.neon.tech/api/v2/projects/{DEV_PROJECT}/branches/{DEV_BRANCH}/data-api/neondb"
lines, fails = [], 0


def log(s):
    lines.append(s); print(s, flush=True)


def check(ok, what, detail=""):
    global fails
    fails += 0 if ok else 1
    log(f"{'PASS' if ok else 'FAIL'} {what}{f' ({detail})' if detail else ''}")


def http(method, url, headers=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method, headers={"content-type": "application/json", "accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            raw = res.read().decode(); return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw[:200]
    except (urllib.error.URLError, ConnectionError, TimeoutError) as e:  # e.g. the Data API restarting after a config change
        return 0, type(e).__name__


def neon(method, body=None):
    return http(method, API, {"authorization": f"Bearer {env['NEON_API_KEY']}"}, body)


def token(sub=None, raw=None, kid=None):
    req = {"keyfile": KEYFILE, "iss": PREVIEW, "sub": sub, **({"raw": raw} if raw else {}), **({"kid": kid} if kid else {})}
    return subprocess.run(["node", str(HERE / "option_a_token.mjs")], input=json.dumps(req), capture_output=True, text=True, check=True).stdout


def rpc(name, tok, nonce=None, args=None):
    h = {"authorization": f"Bearer {tok}", **({"x-psu-session": str(nonce)} if nonce else {})}
    return http("POST", f"{DATA}/rpc/{name}", h, args or {})


def code(body):
    return body.get("code") if isinstance(body, dict) else None


db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True)
assert db.execute("SELECT to_regclass('public.principal') IS NOT NULL").fetchone()[0], "0026 is not on the dev branch"
made = []


def phone_account(n):
    st, uid, sid, nonce, _ = db.execute("SELECT * FROM app_private.a0_sign_in(%s, %s, %s)",
                                        (f"sms|optionaprobe{n}", f"+91999990062{n}", os.urandom(32))).fetchone()
    assert st == "ok", st
    made.append(uid); return str(uid), str(nonce)


status, cfg = neon("GET")
assert status == 200, f"cannot read the dev Data API config ({status})"
Path(OUT).with_suffix(".config.json").write_text(json.dumps(cfg, indent=1, sort_keys=True))  # no secrets in this config
log(f"mode under test: {MODE}; dev Data API status {cfg.get('status')}")
A = nA = None
try:
    A, nA = phone_account(1)
    B, nB = phone_account(2)
    tA = token(A)
    if MODE == "neon_auth":
        s, b = rpc("my_profile", tA, nA)
        check(s == 401, "Neon Auth provider live: a Worker token is rejected", f"HTTP {s}")
        raise SystemExit
    for i in range(36):  # propagation (the endpoint may drop connections while it restarts)
        s, b = rpc("my_profile", tA, nA)
        if s == 200: break
        time.sleep(5)
    check(s == 200 and isinstance(b, list) and len(b) == 1 and b[0].get("email") is None,
          "phone-only student: Worker token + nonce reads own my_profile (no e-mail)", f"HTTP {s} after {i * 5}s: {b if s != 200 else ''}")
    s, b = rpc("my_identity", tA, nA)
    check(s == 200 and b.get("phoneVerified") is True and b.get("methods") == ["phone-otp"], "my_identity: own verified mobile + method", f"HTTP {s}")
    s, b = rpc("my_courses", tA, nA)
    check(s == 200 and isinstance(b, list) and len(b) >= 1, "my_courses: the free course is visible", f"HTTP {s}, {len(b) if isinstance(b, list) else '-'} course(s)")
    s, b = http("GET", f"{DATA}/profiles?select=user_id", {"authorization": f"Bearer {tA}", "x-psu-session": str(nA)})
    check(s == 200 and [r["user_id"] for r in b] == [str(A)], "RLS: a direct table read returns only the student's own row", f"HTTP {s}, {len(b) if isinstance(b, list) else '-'} row(s)")
    s, b = rpc("my_profile", tA, nB)
    check(code(b) == "PSU01", "isolation: A's token with B's nonce is refused (PSU01)", f"HTTP {s}")
    s, b = rpc("my_profile", token(B), nA)
    check(code(b) == "PSU01", "isolation: B's token with A's nonce is refused (PSU01)", f"HTTP {s}")
    s, b = rpc("my_profile", tA)
    check(s != 200 or b == [], "no nonce: refused", f"HTTP {s} {code(b)}")
    s, b = rpc("my_profile", token(A, kid="psu-d62-unknown-key"), nA)
    check(s == 401, "a token with an unknown key id is rejected", f"HTTP {s}")
    now = int(time.time())
    s, b = rpc("my_profile", token(raw={"iss": PREVIEW, "aud": "psu-data-api", "sub": str(A), "role": "authenticated", "iat": now - 900, "exp": now - 600}), nA)
    check(s == 401, "an expired token is rejected", f"HTTP {s}")
    s, b = http("GET", f"{DATA}/profiles?select=user_id", {"authorization": f"Bearer {token(raw={'iss': PREVIEW, 'aud': 'psu-data-api', 'sub': str(A), 'role': 'neondb_owner', 'iat': now, 'exp': now + 60})}", "x-psu-session": str(nA)})
    rows = len(b) if isinstance(b, list) else 0
    log(f"INFO a correctly signed token claiming role neondb_owner: HTTP {s}, {rows} row(s) — the Worker never signs such a token (role is fixed in code)")
    s, b = rpc("my_profile", token(raw={"iss": PREVIEW, "aud": "someone-else", "sub": str(A), "role": "authenticated", "iat": now, "exp": now + 60}), nA)
    check(s == 401, "a token for another audience is rejected (requires JWT audience psu-data-api in the provider settings)", f"HTTP {s}")
finally:
    for uid in made:
        db.execute("DELETE FROM public.principal WHERE id = %s", (uid,))
    left = db.execute("SELECT count(*) FROM app_private.identity_link WHERE subject LIKE 'sms|optionaprobe%'").fetchone()[0]
    check(left == 0, "probe accounts deleted from the dev branch", f"{len(made)} removed")
    log(f"summary: {fails} FAIL")
    Path(OUT).write_text("\n".join(lines) + "\n")
