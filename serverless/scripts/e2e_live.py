"""Live E2E for the Phase 9B auth slice: phase9-development ONLY.

Drives http://localhost:8788 (wrangler pages dev: the real proxy and claim
Worker), or with --app a named Pages *preview* (https://<branch>.finance-psu-guide.pages.dev;
the production hostname is refused), against the real Neon Auth, Neon Postgres and
Neon Data API of `phase9-development`, with throwaway `psu9b-e2e-*@example.com` accounts.

Honesty rules:
  * Anything this script cannot do like a real user is labelled SIMULATED:
    email verification (Neon's link token is signed, not stored) is simulated by
    setting emailVerified on TEST accounts only; the password-reset token is read
    from neon_auth.verification instead of an inbox. The real inbox checks (E3, E6)
    and Google consent (E7) are MANUAL.
  * SECURITY checks abort the run at the first failure (exit 2).
  * No credential, cookie, JWT, nonce or connection string is printed.

    python serverless/scripts/e2e_live.py            # run, then delete the test accounts
    python serverless/scripts/e2e_live.py --keep     # keep the test accounts for inspection
    python serverless/scripts/e2e_live.py --app https://cms-dev.finance-psu-guide.pages.dev
"""
import argparse
import base64
import json
import re
import secrets
import sys
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
import neon_dev  # noqa: E402

APP = "http://localhost:8788"
PREVIEW_APP = re.compile(r"https://[a-z0-9-]+\.finance-psu-guide\.pages\.dev")  # previews only, never production
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
RUN = secrets.token_hex(3)
PASSWORD = "E2e-" + secrets.token_urlsafe(12)
NEW_PASSWORD = "E2e-new-" + secrets.token_urlsafe(12)


class SecurityFailure(SystemExit):
    pass


RESULTS = []


def record(check, status, detail=""):
    RESULTS.append((check, status, detail))
    print(f"[{status:^9}] {check}{' — ' + detail if detail else ''}", flush=True)


def security(check, ok, detail=""):
    record(check, "PASS" if ok else "SEC-FAIL", detail)
    if not ok:
        raise SecurityFailure(2)


def functional(check, ok, detail=""):
    record(check, "PASS" if ok else "FAIL", detail)
    return ok


# ------------------------------------------------------------------ minimal browser
class Browser:
    """Cookie jar at header level (like a browser on localhost, which accepts Secure cookies)."""

    def __init__(self, name):
        self.name, self.cookies, self.nonce, self.jwt = name, {}, None, None

    def request(self, method, url, body=None, headers=None):
        h = {"User-Agent": UA, **(headers or {})}  # Cloudflare answers 1010 to urllib's default UA
        if url.startswith(APP):
            if self.cookies:
                h["Cookie"] = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
            if method != "GET":
                h["Origin"] = APP  # browsers send Origin on same-origin POST
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, method=method, headers=h)
        opener = urllib.request.build_opener(NoRedirect)
        try:
            res = opener.open(req, timeout=30)
            status, headers_, raw = res.status, res.headers, res.read()
        except urllib.error.HTTPError as e:
            status, headers_, raw = e.code, e.headers, e.read()
        if url.startswith(APP):
            for c in headers_.get_all("Set-Cookie") or []:
                nv = c.split(";", 1)[0]
                k, _, v = nv.partition("=")
                if re.search(r"(?i)max-age=0|expires=thu, 01 jan 1970", c):
                    self.cookies.pop(k, None)
                else:
                    self.cookies[k] = v
        try:
            payload = json.loads(raw) if raw else None
        except ValueError:
            payload = raw.decode(errors="replace")[:200]
        return status, payload, headers_

    def auth(self, path, body=None, method="POST"):
        return self.request(method, f"{APP}/api/auth/{path}", body)

    def claim(self):
        status, data, _ = self.request("POST", f"{APP}/api/session/claim", {})
        if status == 200:
            self.nonce, self.jwt = data.get("nonce"), data.get("token")
        return status, data


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def data_api(url_base, name, jwt=None, nonce=None, args=None, header_name="x-psu-session"):
    h = {"Origin": APP}
    if jwt:
        h["Authorization"] = f"Bearer {jwt}"
    if nonce:
        h[header_name] = nonce
    b = Browser("data-api")
    return b.request("POST", f"{url_base}/rpc/{name}", args or {}, h)


def jwt_claims(token):
    part = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def forge(token, **changes):
    """Tamper with the JWT payload but keep the original signature."""
    h, p, s = token.split(".")
    claims = jwt_claims(token)
    claims.update(changes)
    p2 = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    return f"{h}.{p2}.{s}"


def is_psu01(status, data):
    return status >= 400 and isinstance(data, dict) and data.get("code") == "PSU01"


# ------------------------------------------------------------------ main
def run_e8(db, data_base, signup_verified, user_row, rounds):
    """E8: Data API authorization after migration 0002 (priority suite)."""
    a, email_a = signup_verified("a", f"E8a_{RUN}")
    b, email_b = signup_verified("b", f"E8b_{RUN}")
    id_a, id_b = str(user_row(email_a)[0]), str(user_row(email_b)[0])

    def rows_for(st, data):
        return st == 200 and isinstance(data, list) and len(data) == 1

    st, data, _ = data_api(data_base, "my_profile", a.jwt, a.nonce)
    security("E8 legitimate: A's JWT + A's nonce → A's own row only",
             rows_for(st, data) and data[0].get("email") == email_a, f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", b.jwt, b.nonce)
    security("E8 legitimate: B's JWT + B's nonce → B's own row only",
             rows_for(st, data) and data[0].get("email") == email_b, f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", a.jwt, a.nonce, header_name="X-PSU-Session")
    functional("E8 header name is case-insensitive", rows_for(st, data), f"HTTP {st}")

    # Missing / forged session keys
    st, data, _ = data_api(data_base, "my_profile", a.jwt, None)
    security("E8 JWT without session key → PSU01", is_psu01(st, data), f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", a.jwt, str(uuid.uuid4()))
    security("E8 forged random session key → PSU01", is_psu01(st, data), f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", a.jwt, "not-a-uuid'; select 1; --")
    security("E8 malformed session key → PSU01", is_psu01(st, data), f"HTTP {st}")

    # Cross-user
    st, data, _ = data_api(data_base, "my_profile", a.jwt, b.nonce)
    security("E8 A's JWT + B's session key → PSU01", is_psu01(st, data), f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", b.jwt, a.nonce)
    security("E8 B's JWT + A's session key → PSU01", is_psu01(st, data), f"HTTP {st}")
    st, data, _ = data_api(data_base, "set_username", a.jwt, b.nonce, {"p_username": f"Hijack_{RUN}"})
    security("E8 cross-user set_username refused", is_psu01(st, data), f"HTTP {st}")

    # Tampered / missing JWTs
    for label, tok in (("sub → B, original signature", forge(a.jwt, sub=id_b)),
                       ("exp extended, original signature", forge(a.jwt, exp=jwt_claims(a.jwt)["exp"] + 86400)),
                       ("role → service_role, original signature", forge(a.jwt, role="service_role")),
                       ("signature stripped", a.jwt.rsplit(".", 1)[0] + "."),
                       ("garbage token", "a.b.c")):
        nonce = b.nonce if "sub" in label else a.nonce
        st, data, _ = data_api(data_base, "my_profile", tok, nonce)
        security(f"E8 tampered JWT rejected ({label})", st in (400, 401, 403) and not isinstance(data, list),
                 f"HTTP {st}")
    st, data, _ = data_api(data_base, "my_profile", None, a.nonce)
    security("E8 no JWT → refused", st in (400, 401, 403) and not isinstance(data, list), f"HTTP {st}")

    # Direct access paths that must stay closed
    h = {"Origin": APP, "Authorization": f"Bearer {a.jwt}", "x-psu-session": a.nonce}
    st, data, _ = Browser("x").request("GET", f"{data_base}/profiles?select=*", None, h)
    security("E8 direct profiles table read refused", st >= 400 and not isinstance(data, list), f"HTTP {st}")
    for fn, body in (("request_uid", {}), ("session_ok", {}),
                     ("claim_session", {"p_user_id": id_a, "p_session_id": id_a, "p_username": None})):
        st, data, _ = data_api(data_base, fn, a.jwt, a.nonce, body)
        security(f"E8 internal {fn} not callable via Data API", st >= 400, f"HTTP {st}")

    # CORS preflight exactly as a browser sends it for these calls
    req = urllib.request.Request(f"{data_base}/rpc/my_profile", method="OPTIONS", headers={
        "Origin": APP, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type,x-psu-session"})
    with urllib.request.urlopen(req, timeout=30) as r:
        allow = (r.headers.get("Access-Control-Allow-Headers") or "").lower()
        functional("E8 CORS preflight allows authorization + x-psu-session from the app origin",
                   r.status in (200, 204) and "x-psu-session" in allow and "authorization" in allow
                   and r.headers.get("Access-Control-Allow-Origin") in ("*", APP),
                   f"HTTP {r.status}; allow-origin={r.headers.get('Access-Control-Allow-Origin')}")

    # >= 20 legitimate requests across fresh and reused Data API connections (the E8 root cause)
    ok = fresh = 0
    for i in range(rounds):
        if i % 3 == 0:
            db.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                       "WHERE usename = 'authenticator' AND pid <> pg_backend_pid()")
            time.sleep(1)
            fresh += 1
        who = (a, email_a) if i % 2 == 0 else (b, email_b)
        st, data, _ = data_api(data_base, "my_profile", who[0].jwt, who[0].nonce)
        if rows_for(st, data) and data[0].get("email") == who[1]:
            ok += 1
        else:
            security(f"E8 connection round {i + 1} ({'fresh' if i % 3 == 0 else 'reused'}) → own row", False,
                     f"HTTP {st} {data.get('code') if isinstance(data, dict) else ''}")
    security(f"E8 {rounds} legitimate requests, {fresh} after resetting connections: all returned the caller's own row",
             ok == rounds, f"{ok}/{rounds}")


def main():
    global APP
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", action="store_true")
    ap.add_argument("--e8-only", action="store_true", help="run only the E8 authorization suite")
    ap.add_argument("--connection-rounds", type=int, default=24)
    ap.add_argument("--app", default=APP, help="http://localhost:8788 or a named Pages preview URL")
    args = ap.parse_args()
    app = args.app.rstrip("/")
    if app != APP and not PREVIEW_APP.fullmatch(app):
        sys.exit(f"UNSAFE: --app must be {APP} or https://<preview>.finance-psu-guide.pages.dev, not {app!r}")
    APP = app

    env = neon_dev.load_env()
    neon_dev.verify_branch(env)  # UNSAFE-exits unless phase9-development
    auth_base = env["NEON_AUTH_BASE_URL"].rstrip("/")
    data_base = re.sub(r"/auth$", "/rest/v1", auth_base.replace(".neonauth.", ".apirest.", 1))
    db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30)

    emails = []

    def new_email(tag):
        e = f"psu9b-e2e-{RUN}-{tag}@example.com"
        emails.append(e)
        return e

    def user_row(email):
        return db.execute('SELECT id, "emailVerified", name FROM neon_auth."user" WHERE email=%s', (email,)).fetchone()

    def simulate_verification(email):
        assert email.startswith("psu9b-e2e-") and email.endswith("@example.com")
        db.execute('UPDATE neon_auth."user" SET "emailVerified"=true WHERE email=%s', (email,))

    def signup_verified(tag, username):
        b = Browser(tag)
        email = new_email(tag)
        st, _, _ = b.auth("sign-up/email", {"email": email, "password": PASSWORD, "name": username,
                                             "callbackURL": f"{APP}/accounts/verify-email/"})
        assert st == 200, f"signup {tag} -> {st}"
        simulate_verification(email)
        st, _, _ = b.auth("sign-in/email", {"email": email, "password": PASSWORD})
        assert st == 200, f"login {tag} -> {st}"
        st, _ = b.claim()
        assert st == 200, f"claim {tag} -> {st}"
        return b, email

    try:
        print(f"run {RUN}: app {APP}, branch phase9-development (verified), test accounts psu9b-e2e-{RUN}-*@example.com\n")
        if args.e8_only:
            run_e8(db, data_base, signup_verified, user_row, args.connection_rounds)
            return
        # ---------------------------------------------------------------- E1 sign up
        a = Browser("A")
        email_a = new_email("a")
        user_a_name = f"E2e_{RUN}"
        st, data, _ = a.auth("sign-up/email", {"email": email_a, "password": PASSWORD, "name": user_a_name,
                                                "callbackURL": f"{APP}/accounts/verify-email/"})
        row = user_row(email_a)
        functional("E1 sign up with username/email/password", st == 200 and row is not None and row[1] is False,
                   f"HTTP {st}; neon_auth.user row exists={row is not None}, emailVerified={row and row[1]}")

        # ---------------------------------------------------------------- E2 unverified login
        st, data, _ = a.auth("sign-in/email", {"email": email_a, "password": PASSWORD})
        code = isinstance(data, dict) and data.get("code")
        security("E2 login before verification is refused", st in (401, 403) and code == "EMAIL_NOT_VERIFIED",
                 f"HTTP {st} {code}")
        st, _ = a.claim()
        security("E2 no session → claim refused, no nonce", st == 401 and a.nonce is None, f"HTTP {st}")

        # ---------------------------------------------------------------- E3 (simulated) + E4
        simulate_verification(email_a)
        record("E3 verification link from a real inbox", "MANUAL", "SIMULATED here via emailVerified=true on the test account")
        st, data, _ = a.auth("sign-in/email", {"email": email_a, "password": PASSWORD})
        functional("E4 login after verification", st == 200 and any(k.endswith("session_token") for k in a.cookies),
                   f"HTTP {st}; first-party session cookie set={any(k.endswith('session_token') for k in a.cookies)}")
        st, data = a.claim()
        functional("E4 claim issues nonce (+ Data API JWT)", st == 200 and bool(a.nonce),
                   f"HTTP {st}; nonce={'yes' if a.nonce else 'no'}; JWT returned by claim={'yes' if a.jwt else 'no'}")
        if not a.jwt:
            st, data, _ = a.auth("token", method="GET")
            a.jwt = isinstance(data, dict) and data.get("token")
        claims = jwt_claims(a.jwt)
        record("E4 JWT facts", "INFO", f"alg/claims present: {sorted(claims)}; lifetime {claims.get('exp', 0) - claims.get('iat', 0)} s")
        row_a = user_row(email_a)
        security("E4 JWT sub is the logged-in user", claims.get("sub") == str(row_a[0]), "sub matches neon_auth.user.id")

        # ---------------------------------------------------------------- E8 priority: Data API + x-psu-session
        st, data, _ = data_api(data_base, "my_profile", a.jwt, a.nonce)
        ok = st == 200 and isinstance(data, list) and len(data) == 1 and data[0].get("email") == email_a
        security("E8 Data API forwards x-psu-session into request.headers (correct JWT + nonce → own row)", ok,
                 f"HTTP {st}; rows={len(data) if isinstance(data, list) else data}")
        functional("E4 dashboard data shows username + email",
                   ok and data[0].get("username") == user_a_name, f"username={'set' if ok and data[0].get('username') else 'missing'}")
        st, data, _ = data_api(data_base, "my_profile", a.jwt, a.nonce, header_name="X-PSU-Session")
        functional("E8 header name is case-insensitive", st == 200, f"HTTP {st}")
        st, data, _ = data_api(data_base, "my_profile", None, a.nonce)
        security("E8 no JWT → refused", st in (400, 401, 403) and not isinstance(data, list), f"HTTP {st}")
        st, data, _ = data_api(data_base, "my_profile", a.jwt, None)
        security("E8 JWT without nonce → PSU01", is_psu01(st, data), f"HTTP {st} {data.get('code') if isinstance(data, dict) else ''}")
        st, data, _ = data_api(data_base, "my_profile", a.jwt, str(uuid.uuid4()))
        security("E8 forged random nonce → PSU01", is_psu01(st, data), f"HTTP {st}")

        b_browser, email_b = signup_verified("b", f"E2e_b_{RUN}")
        st, data, _ = data_api(data_base, "my_profile", a.jwt, b_browser.nonce)
        security("E8 A's JWT + B's nonce → PSU01 (identity bound)", is_psu01(st, data), f"HTTP {st}")
        st, data, _ = data_api(data_base, "my_profile", b_browser.jwt, a.nonce)
        security("E8 B's JWT + A's nonce → PSU01", is_psu01(st, data), f"HTTP {st}")
        row_b = user_row(email_b)
        st, data, _ = data_api(data_base, "my_profile", forge(a.jwt, sub=str(row_b[0])), b_browser.nonce)
        security("E8 tampered JWT (sub → B, original signature) rejected", st in (400, 401, 403) and not isinstance(data, list),
                 f"HTTP {st}")
        h = {"Origin": APP, "Authorization": f"Bearer {a.jwt}", "x-psu-session": a.nonce}
        st, data, _ = Browser("x").request("GET", f"{data_base}/profiles?select=*", None, h)
        security("E8 direct table read of profiles refused", st >= 400 and not isinstance(data, list), f"HTTP {st}")
        st, data, _ = data_api(data_base, "claim_session", a.jwt, a.nonce,
                               {"p_user_id": str(row_a[0]), "p_session_id": str(row_a[0]), "p_username": None})
        security("E8 internal claim_session not callable via Data API", st >= 400 and not isinstance(data, list), f"HTTP {st}")
        forged = Browser("forged")
        forged.cookies["__Secure-neon-auth.session_token"] = "forged.value"
        st, _ = forged.claim()
        security("E8 forged session cookie → claim refused", st == 401 and forged.nonce is None, f"HTTP {st}")

        # CORS preflight exactly as a browser sends it for this call
        req = urllib.request.Request(f"{data_base}/rpc/my_profile", method="OPTIONS", headers={
            "Origin": APP, "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type,x-psu-session"})
        with urllib.request.urlopen(req, timeout=30) as r:
            allow = (r.headers.get("Access-Control-Allow-Headers") or "").lower()
            functional(f"E8 CORS preflight allows x-psu-session from {APP}",
                       r.status in (200, 204) and "x-psu-session" in allow and r.headers.get("Access-Control-Allow-Origin") in ("*", APP),
                       f"HTTP {r.status}; allow-origin={r.headers.get('Access-Control-Allow-Origin')}")

        # ---------------------------------------------------------------- E5 displacement
        a2 = Browser("A-second-device")
        st, _, _ = a2.auth("sign-in/email", {"email": email_a, "password": PASSWORD})
        st2, _ = a2.claim()
        functional("E5 second device logs in as A and claims", st == 200 and st2 == 200, f"login {st}, claim {st2}")
        st, data, _ = data_api(data_base, "my_profile", a.jwt, a.nonce)
        security("E5 first device's next protected request → PSU01 (session_conflict)", is_psu01(st, data), f"HTTP {st}")
        st, _ = a.claim()
        security("E5 displaced device cannot re-claim", st in (401, 409) and a.nonce is not None,
                 f"HTTP {st} ({'session revoked by revoke-other-sessions' if st == 401 else 'session_conflict'})")
        st, data, _ = data_api(data_base, "my_profile", a2.jwt, a2.nonce)
        security("E5 newest device keeps access", st == 200 and isinstance(data, list) and len(data) == 1, f"HTTP {st}")

        # ---------------------------------------------------------------- E6 password reset
        st, _, _ = a2.auth("request-password-reset", {"email": email_a, "redirectTo": f"{APP}/accounts/password/reset/key/"})
        functional("E6 reset request accepted", st == 200, f"HTTP {st}")
        tok = None
        for _ in range(10):
            row = db.execute("""SELECT identifier FROM neon_auth.verification
                                WHERE value = %s AND identifier LIKE 'reset-password:%%' ORDER BY "createdAt" DESC LIMIT 1""",
                             (str(row_a[0]),)).fetchone()
            if row:
                tok = row[0].split(":", 1)[1]
                break
            time.sleep(1)
        record("E6 reset email in a real inbox", "MANUAL", "SIMULATED here: token read from neon_auth.verification")
        if functional("E6 reset token found for the test account", tok is not None):
            r = Browser("reset")
            st, _, _ = r.auth("reset-password", {"token": tok, "newPassword": NEW_PASSWORD})
            functional("E6 new password set", st == 200, f"HTTP {st}")
            st_old, _, _ = Browser("old").auth("sign-in/email", {"email": email_a, "password": PASSWORD})
            security("E6 old password refused", st_old in (400, 401), f"HTTP {st_old}")
            st_new, _, _ = Browser("new").auth("sign-in/email", {"email": email_a, "password": NEW_PASSWORD})
            functional("E6 new password works", st_new == 200, f"HTTP {st_new}")
            st, _, _ = r.auth("reset-password", {"token": tok, "newPassword": PASSWORD})
            security("E6 reset token is single-use", st >= 400, f"HTTP {st}")

        # ---------------------------------------------------------------- E7 Google (start only)
        g = Browser("google")
        st, data, _ = g.auth("sign-in/social", {"provider": "google", "callbackURL": f"{APP}/accounts/google/done/",
                                                  "errorCallbackURL": f"{APP}/accounts/login/?error=google"})
        url = isinstance(data, dict) and data.get("url") or ""
        # Neon Auth returns its own /sign-in/social/init step; the browser navigates there
        # (top-level, Neon's domain) and is redirected to Google. Follow that one hop only.
        functional("E7 Google start returns Neon's own init step", st == 200 and url.startswith(f"{auth_base}/sign-in/social/init"),
                   f"HTTP {st}; challenge cookie set={any('challenge' in k for k in g.cookies)}")
        st2, _, h2 = Browser("top-level").request("GET", url) if url.startswith(auth_base) else (0, None, {})
        google = (h2.get("Location") if h2 else "") or ""
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(google).query)
        functional("E7 init redirects to accounts.google.com with client_id, Neon callback, identity scopes and PKCE",
                   st2 in (302, 303, 307) and google.startswith("https://accounts.google.com/") and "client_id" in q
                   and q.get("redirect_uri", [""])[0] == f"{auth_base}/callback/google"
                   and q.get("code_challenge_method", [""])[0] == "S256" and "state" in q,
                   f"HTTP {st2}; scope={q.get('scope', ['?'])[0]}; code_challenge_method={q.get('code_challenge_method', ['?'])[0]}")
        record("E7 complete Google consent → dashboard", "MANUAL", "needs a human at Google's consent screen")

        # ---------------------------------------------------------------- E9 duplicate username
        c, email_c = signup_verified("c", user_a_name.upper())
        st, data, _ = data_api(data_base, "my_profile", c.jwt, c.nonce)
        functional("E9 case-only duplicate username → account works, username empty",
                   st == 200 and isinstance(data, list) and data[0].get("username") is None, f"HTTP {st}")
        st, data, _ = data_api(data_base, "set_username", c.jwt, c.nonce, {"p_username": user_a_name.lower()})
        functional("E9 choosing the taken name → 'taken'", st == 200 and data == "taken", f"HTTP {st} {data}")
        st, data, _ = data_api(data_base, "set_username", c.jwt, c.nonce, {"p_username": f"E2e_c_{RUN}"})
        functional("E9 choosing a free name → 'ok'", st == 200 and data == "ok", f"HTTP {st} {data}")
        st, data, _ = data_api(data_base, "set_username", None, None, {"p_username": "x"})
        security("E9 set_username without JWT refused", st >= 400, f"HTTP {st}")
        st, data, _ = data_api(data_base, "set_username", c.jwt, None, {"p_username": "y"})
        security("E9 set_username without current nonce → PSU01", is_psu01(st, data), f"HTTP {st}")
    except SecurityFailure:
        print("\nSECURITY FAILURE — run stopped. Nothing further was attempted.")
        raise
    finally:
        if not args.keep and emails:
            n = db.execute('DELETE FROM neon_auth."user" WHERE email = ANY(%s) AND email LIKE %s',
                           (emails, "psu9b-e2e-%@example.com")).rowcount
            print(f"\ncleanup: deleted {n} test account(s) (profiles removed by the FK cascade)")
        db.close()
        counts = {}
        for _, s, _ in RESULTS:
            counts[s] = counts.get(s, 0) + 1
        print("summary:", counts)


if __name__ == "__main__":
    main()
