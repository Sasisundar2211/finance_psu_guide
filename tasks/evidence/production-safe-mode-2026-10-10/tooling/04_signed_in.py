"""Safe-mode release (D38-13) PRODUCTION signed-in checks on https://financepsuguide.com — OPERATOR-RUN with `!`.

    python 04_signed_in.py                  # student + owner
    python 04_signed_in.py --student-only   # student part only (password-login student; a Google-only account cannot be used)

Masked prompts for a PRODUCTION student and the PRODUCTION owner (never printed or stored; not the dev passwords).
D20: signing in here ends any other open session of the same account (newest login wins).

Student: sign-in 200; D20 claim 200; /api/admin/analytics 403; the opted-in beacon is refused (404 COLLECTION_OFF);
the three D38 collection RPCs are refused by the DATABASE with "permission denied for function" — each is called with
an INVALID value, so if the gate were missing the function's own validation refuses it (23514) and nothing is written
either way.
Owner: sign-in 200; D20 200; /api/admin/analytics 200 with every section; collectionEnabled false; no usage event
stored (collection.hasEvents false, visitors 0 — the UI shows "—" and the activation notice); existing-data metrics are
real numbers; the student's e-mail does not appear; /admin/ serves the Analytics tab.
"""
import getpass
import http.cookiejar
import json
import re
import sys
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

SITE = "https://financepsuguide.com"
TODAY = datetime.now(timezone(timedelta(hours=5, minutes=30))).date()
RANGE = f"from={TODAY - timedelta(days=29)}&to={TODAY}"
ok = True


def check(cond, label, detail=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""), flush=True)


def opener():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(op, method, url, body=None, headers=None):
    h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-safe-mode-signed-in", "Accept": "application/json, text/html", **(headers or {})}
    if body is not None:
        h["Content-Type"] = "application/json"
    if method != "GET":
        h["Origin"] = SITE
    url = url if url.startswith("https://") else SITE + url
    req = urllib.request.Request(url, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        r = op.open(req, timeout=30)
        return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def sign_in(who):
    op = opener()
    email = getpass.getpass(f"PRODUCTION {who} e-mail (masked): ").strip()
    s, _ = call(op, "POST", "/api/auth/sign-in/email", {"email": email, "password": getpass.getpass(f"{who} password (masked): ").strip()})
    check(s == 200, f"{who}: sign-in", f"HTTP {s}")
    s, raw = call(op, "POST", "/api/session/claim", {})
    nonce = (json.loads(raw or b"{}") or {}).get("nonce") if s == 200 else None
    check(bool(nonce), f"{who}: session claim (D20)", f"HTTP {s}")
    return op, nonce or "", email


beacon = {"sid": str(uuid.uuid4()), "events": [{"t": "page_view", "p": "/"}], "dev": "desktop", "ref": "direct", "auth": True, "active": True}
s, _ = call(opener(), "GET", f"/api/admin/analytics?{RANGE}")
check(s == 401, "anonymous /api/admin/analytics -> 401", f"HTTP {s}")
m = re.search(rb'"dataApiUrl":"(https://[^"]+)"', call(opener(), "GET", "/static/js/config.js")[1])
DATA_API = m.group(1).decode() if m else ""
check(DATA_API.startswith("https://") and "ep-twilight-voice" not in DATA_API, "production config.js names the production Data API")

op, nonce, st_email = sign_in("STUDENT")
h = {"x-psu-session": nonce}
s, _ = call(op, "GET", f"/api/admin/analytics?{RANGE}", headers=h)
check(s == 403, "student /api/admin/analytics -> 403", f"HTTP {s}")
s, raw = call(op, "POST", "/api/analytics/collect", beacon, headers=h)
check(s == 404 and b"COLLECTION_OFF" in raw, "signed-in beacon refused: 404 COLLECTION_OFF", f"HTTP {s}")
s, raw = call(op, "GET", "/api/auth/token", headers=h)
jwt = (json.loads(raw or b"{}") or {}).get("token") if s == 200 else None
check(bool(jwt), "student Data API token", f"HTTP {s}")
for fn, args in (("set_my_demographics", {"p_age": "AGE_99", "p_employment": None, "p_exam": None}),
                 ("submit_review", {"p_course": "00000000-0000-4000-8000-000000000000", "p_rating": 9, "p_body": ""}),
                 ("submit_feedback", {"p_category": "NOT_A_CATEGORY", "p_message": ""})):
    s, raw = call(op, "POST", f"{DATA_API}/rpc/{fn}", args, headers={**h, "Authorization": f"Bearer {jwt or ''}"})
    body = json.loads(raw or b"{}") if raw[:1] in (b"{", b"[") else {}
    check(s in (401, 403) and body.get("code") == "42501" and "permission denied for function" in str(body.get("message")),
          f"D38-13: database refuses {fn} (permission denied)", f"HTTP {s} {body.get('code')} {str(body.get('message'))[:60]}")
call(op, "POST", "/api/auth/sign-out", {})
if "--student-only" in sys.argv:   # owner part already PASSED in an earlier run
    print("SAFE-MODE SIGNED-IN CHECKS (student only):", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)

op, nonce, _ = sign_in("OWNER")
h = {"x-psu-session": nonce}
s, raw = call(op, "GET", f"/api/admin/analytics?{RANGE}", headers=h)
d = json.loads(raw or b"{}") if s == 200 else {}
check(s == 200, "owner /api/admin/analytics -> 200", f"HTTP {s}")
want = {"range", "collection", "kpis", "series", "traffic", "users", "content", "learning", "payments", "reviews",
        "feedback", "demographics", "collectionEnabled"}
check(want <= set(d), "every dashboard section present", ", ".join(sorted(want - set(d))))
check(d.get("collectionEnabled") is False, "production reports collection OFF")
check((d.get("collection") or {}).get("hasEvents") is False, "no usage event stored in production")
k = d.get("kpis") or {}
check(k.get("visitorsToday") == 0 and k.get("activeToday") == 0, "visitor/active counts are 0 (shown as — with the notice)",
      f"{k.get('visitorsToday')}/{k.get('activeToday')}")
check(isinstance(k.get("verifiedStudents"), int) and k.get("verifiedStudents") >= 1, "existing data: verified students is a real count",
      str(k.get("verifiedStudents")))
check(len(d.get("series") or []) == 30, "30 daily buckets for the 30-day range", str(len(d.get("series") or [])))
print("   existing-data KPIs:", json.dumps({x: k.get(x) for x in sorted(k) if not x.startswith(("visitors", "active"))}))
check(st_email.lower() not in json.dumps(d).lower(), "the student's e-mail does not appear in owner analytics")
s, raw = call(op, "GET", "/admin/")
check(s == 200 and b'data-tab="analytics"' in raw, "/admin/ serves the Analytics tab", f"HTTP {s}")
call(op, "POST", "/api/auth/sign-out", {})
print("SAFE-MODE SIGNED-IN CHECKS:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
