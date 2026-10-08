"""Production smoke B (signed-in, ordinary student) on https://financepsuguide.com — operator-run with `!`.

Masked prompt for the student's e-mail/password; nothing secret is printed or stored. Follows the site's own client
flow (psu-auth.js): sign-in/email -> /api/session/claim (nonce + JWT) -> Data API RPCs with Bearer + x-psu-session.
Writes caused: one login session (single-session D20: it displaces the student's browser session) and, for the
Google check, one OAuth state row; set_username is called on an account whose username is already set, so it
returns 'already_set' and changes nothing. Signs out at the end. No owner, order, payment or entitlement is created.
"""
import getpass
import http.cookiejar
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

SITE = "https://financepsuguide.com"
DATA_API = "https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1"
AUTH_CALLBACK = "https://ep-odd-hill-azmr9yq0.neonauth.c-3.ap-southeast-1.aws.neon.tech/neondb/auth/callback/google"
DEV_GOOGLE_CLIENT_ID = "991285154441-4vqr6sujk2apkmso86v3vsb5nu119th2.apps.googleusercontent.com"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
results = []


def call(method, url, body=None, headers=None, use_jar=True):
    h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-smoke-b", "Accept": "application/json", **(headers or {})}
    if body is not None:
        h["Content-Type"] = "application/json"
    if url.startswith(SITE) and method != "GET":
        h["Origin"] = SITE
    req = urllib.request.Request(url, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        r = (opener if use_jar else urllib.request.build_opener()).open(req, timeout=30)
        status, raw = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    try:
        data = json.loads(raw) if raw else None
    except ValueError:
        data = None
    return status, data


def check(cond, label, detail=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""))


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def google_checks():
    """Neon Auth answers sign-in/social with ITS OWN /sign-in/social/init?token=… URL, which 302s to Google.
    Follow exactly that one hop (no further redirects) and inspect the Google authorization URL."""
    s, g = call("POST", f"{SITE}/api/auth/sign-in/social", {"provider": "google", "callbackURL": f"{SITE}/accounts/google/done/",
                                                          "errorCallbackURL": f"{SITE}/accounts/login/?error=google"})
    init = (g or {}).get("url", "")
    auth_host = urllib.parse.urlsplit(AUTH_CALLBACK).netloc
    check(s == 200 and urllib.parse.urlsplit(init).netloc == auth_host and urllib.parse.urlsplit(init).path.endswith("/sign-in/social/init"),
          "sign-in/social returns the production Neon Auth init URL", urllib.parse.urlsplit(init).netloc)
    loc = ""
    try:
        urllib.request.build_opener(_NoRedirect).open(urllib.request.Request(init, headers={"User-Agent": "psu-smoke-b"}), timeout=30)
    except urllib.error.HTTPError as e:
        loc = e.headers.get("location", "") if e.code in (301, 302, 303, 307, 308) else ""
    p = urllib.parse.urlsplit(loc)
    q = urllib.parse.parse_qs(p.query)
    one = lambda k: (q.get(k) or [""])[0]
    check(p.netloc == "accounts.google.com", "init redirects to accounts.google.com", f"{p.scheme}://{p.netloc}{p.path}")
    check(one("redirect_uri") == AUTH_CALLBACK, "Google redirect_uri = production Neon Auth callback", one("redirect_uri"))
    check(one("client_id").endswith(".apps.googleusercontent.com") and one("client_id") != DEV_GOOGLE_CLIENT_ID,
          "Google client_id = the production client (not the dev client)", one("client_id"))
    scopes = set(one("scope").split())
    check(scopes and scopes <= {"openid", "email", "profile"}, "Google scopes identity-only (non-empty)", one("scope"))
    check(one("response_type") == "code" and one("state") and one("code_challenge"), "authorization-code flow with state + PKCE")


def main():
    if "--google-only" in sys.argv[1:]:
        google_checks()
        print("GOOGLE CHECKS:", "PASS" if all(results) else "FAIL", f"({sum(results)}/{len(results)})")
        return
    email = getpass.getpass("student e-mail (masked): ").strip()
    password = getpass.getpass("student password (masked): ").strip()

    s, _ = call("POST", f"{SITE}/api/auth/sign-in/email", {"email": email, "password": password})
    check(s == 200, "email/password sign-in through production Neon Auth", f"HTTP {s}")
    if s != 200:
        sys.exit("STOP: sign-in failed; nothing else attempted")
    s, claim = call("POST", f"{SITE}/api/session/claim", {})
    nonce, jwt = (claim or {}).get("nonce"), (claim or {}).get("token")
    check(s == 200 and nonce and jwt, "session claim -> nonce + JWT (D20)", f"HTTP {s}")
    if not (nonce and jwt):
        sys.exit("STOP: no session claim")
    s, tok = call("GET", f"{SITE}/api/auth/token")
    check(s == 200 and (tok or {}).get("token"), "/api/auth/token for the signed-in session", f"HTTP {s}")

    auth = {"Authorization": f"Bearer {jwt}", "x-psu-session": nonce}
    s, prof = call("POST", f"{DATA_API}/rpc/my_profile", {}, auth, use_jar=False)
    row = prof[0] if isinstance(prof, list) and prof else prof if isinstance(prof, dict) else {}
    check(s == 200 and row, "authenticated Data API: rpc/my_profile", f"HTTP {s}; fields {sorted(row) if isinstance(row, dict) else '?'}")
    username = (row or {}).get("username")
    s, r = call("POST", f"{DATA_API}/rpc/set_username", {"p_username": username or "x"}, auth, use_jar=False)
    check(s == 200 and r == ("already_set" if username else "ok"), "rpc/set_username as the signed-in user",
          f"HTTP {s} -> {r!r} (username already set: no change)")
    s, _ = call("POST", f"{DATA_API}/rpc/set_username", {"p_username": "nobody"}, None, use_jar=False)
    check(s in (400, 401, 403), "rpc/set_username without a token is refused", f"HTTP {s}")
    s, r = call("POST", f"{DATA_API}/rpc/my_profile", {}, {"Authorization": f"Bearer {jwt}"}, use_jar=False)
    check(s >= 400, "rpc/my_profile without the session nonce is refused (D20)", f"HTTP {s}")
    s, r = call("POST", f"{DATA_API}/rpc/my_courses", {}, auth, use_jar=False)
    check(s == 200 and r == [], "rpc/my_courses (signed-in dashboard data): empty, no entitlements", f"HTTP {s} -> {r!r}")
    s, r = call("POST", f"{DATA_API}/rpc/my_mock_tests", {}, auth, use_jar=False)
    check(s == 200 and r == [], "rpc/my_mock_tests: empty", f"HTTP {s} -> {r!r}")
    s, r = call("GET", f"{SITE}/api/admin/catalog", None, {"x-psu-session": nonce})
    check(s == 403, "ordinary student -> /api/admin/catalog 403", f"HTTP {s}")

    google_checks()

    s, _ = call("POST", f"{SITE}/api/auth/sign-out", {})
    check(s == 200, "sign-out", f"HTTP {s}")
    s, _ = call("GET", f"{SITE}/api/auth/token")
    check(s == 401, "after sign-out /api/auth/token is 401", f"HTTP {s}")
    print("SMOKE B (scripted part):", "PASS" if all(results) else "FAIL", f"({sum(results)}/{len(results)})")


if __name__ == "__main__":
    main()
