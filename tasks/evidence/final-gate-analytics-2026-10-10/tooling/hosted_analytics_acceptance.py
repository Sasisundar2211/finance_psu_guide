"""Hosted owner-analytics acceptance on the cms-dev PREVIEW (REQ-ANALYTICS-01, D38) — OPERATOR-RUN with `!`.

    python hosted_analytics_acceptance.py [--app https://cms-dev.finance-psu-guide.pages.dev]

Masked prompts for a development STUDENT and the development OWNER (never printed or stored). Writes on the
development database only: one opted-in beacon and one active mark (test data).
Checks: anonymous /api/admin/analytics 401; student 403; owner 200 with every dashboard section; the student's
opted-in beacon and verified active mark are counted (visitors today, DAU); the
/admin/ page serves the Analytics tab; nothing about the student's identity appears in the owner's analytics.
"""
import argparse
import getpass
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

ap = argparse.ArgumentParser()
ap.add_argument("--app", default="https://cms-dev.finance-psu-guide.pages.dev")
APP = ap.parse_args().app.rstrip("/")
IST = timezone(timedelta(hours=5, minutes=30))
TODAY = datetime.now(IST).date()
RANGE = f"from={TODAY - timedelta(days=6)}&to={TODAY}"
ok = True


def check(cond, label, detail=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""), flush=True)


def opener():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(op, method, path, body=None, headers=None):
    h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-analytics-acceptance", "Accept": "application/json, text/html", **(headers or {})}
    if body is not None:
        h["Content-Type"] = "application/json"
    if method != "GET":
        h["Origin"] = APP
    req = urllib.request.Request(APP + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        r = op.open(req, timeout=30)
        return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def sign_in(email, password, who):
    op = opener()
    s, _ = call(op, "POST", "/api/auth/sign-in/email", {"email": email, "password": password})
    check(s == 200, f"{who}: sign-in", f"HTTP {s}")
    s, raw = call(op, "POST", "/api/session/claim", {})
    nonce = (json.loads(raw or b"{}") or {}).get("nonce") if s == 200 else None
    check(bool(nonce), f"{who}: session claim (D20)", f"HTTP {s}")
    return op, nonce


s, _ = call(opener(), "GET", f"/api/admin/analytics?{RANGE}")
check(s == 401, "anonymous /api/admin/analytics -> 401", f"HTTP {s}")

st_email = getpass.getpass("development STUDENT e-mail (masked): ").strip()
op, nonce = sign_in(st_email, getpass.getpass("student password (masked): ").strip(), "student")
s, _ = call(op, "GET", f"/api/admin/analytics?{RANGE}", headers={"x-psu-session": nonce or ""})
check(s == 403, "student /api/admin/analytics -> 403", f"HTTP {s}")
sid = str(uuid.uuid4())
s, raw = call(op, "POST", "/api/analytics/collect", {"sid": sid, "events": [{"t": "page_view", "p": "/"}], "dev": "desktop",
                                                     "ref": "direct", "auth": True, "active": True},
              headers={"x-psu-session": nonce or ""})
check(s == 202, "opted-in beacon accepted (preview collection on) + active mark", f"HTTP {s}")
call(op, "POST", "/api/auth/sign-out", {})

op, nonce = sign_in(getpass.getpass("development OWNER e-mail (masked): ").strip(),
                    getpass.getpass("owner password (masked): ").strip(), "owner")
s, raw = call(op, "GET", f"/api/admin/analytics?{RANGE}", headers={"x-psu-session": nonce or ""})
d = json.loads(raw or b"{}") if s == 200 else {}
check(s == 200, "owner /api/admin/analytics -> 200", f"HTTP {s}")
want = {"range", "collection", "kpis", "series", "traffic", "users", "content", "learning", "payments", "reviews",
        "feedback", "demographics", "collectionEnabled"}
check(want <= set(d), "every dashboard section present", ", ".join(sorted(want - set(d))))
check(d.get("collectionEnabled") is True, "preview reports collection switched on")
check((d.get("kpis") or {}).get("visitorsToday", 0) >= 1, "visitors today counts the beacon", str((d.get("kpis") or {}).get("visitorsToday")))
check((d.get("users") or {}).get("dau", 0) >= 1, "DAU counts the verified active mark", str((d.get("users") or {}).get("dau")))
check(len(d.get("series") or []) == 7, "7 daily buckets for the 7-day range")
check(st_email.lower() not in json.dumps(d).lower(), "the student's e-mail does not appear in owner analytics")
s, raw = call(op, "GET", "/admin/")
check(s == 200 and b'data-tab="analytics"' in raw, "/admin/ serves the Analytics tab", f"HTTP {s}")
call(op, "POST", "/api/auth/sign-out", {})
print("HOSTED ANALYTICS ACCEPTANCE:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
