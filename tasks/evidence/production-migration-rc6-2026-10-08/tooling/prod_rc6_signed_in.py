"""RC6 production signed-in smoke on https://financepsuguide.com — OPERATOR-RUN with `!` (masked prompts).

    python prod_rc6_signed_in.py

Credentials are typed into masked prompts and never printed, stored or logged. Read-only except: ONE new account
created by the email/password sign-up check (one request, no flood; skip it by leaving the e-mail prompt blank).
Checks:
  signup   POST /api/auth/sign-up/email for a NEW address -> 200 (verification e-mail sent by Neon Auth/Brevo)
  student  sign-in, session claim (D20), /api/admin/catalog 403, /api/admin/announcements 403 -> routes to /dashboard/
  owner    sign-in, session claim, /api/admin/catalog 200, /api/admin/announcements 200 (list, read-only) -> /admin/
           /admin/ serves the Announcements tab button; admin JS carries the original-price / exam-pattern /
           highlights / category fields
No CMS write, no order, no payment.
"""
import getpass
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

SITE = "https://financepsuguide.com"
OWNER_EMAIL = "financepsuguide@gmail.com"
results = []


def client():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(op, method, path, body=None, headers=None):
    h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-rc6-smoke", "Accept": "application/json, text/html", **(headers or {})}
    if body is not None:
        h["Content-Type"] = "application/json"
    if method != "GET":
        h["Origin"] = SITE
    req = urllib.request.Request(SITE + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        r = op.open(req, timeout=30)
        return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def check(cond, label, detail=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""))


def sign_in(email, password, who):
    op = client()
    s, _ = call(op, "POST", "/api/auth/sign-in/email", {"email": email, "password": password})
    check(s == 200, f"{who}: email/password sign-in", f"HTTP {s}")
    s, raw = call(op, "POST", "/api/session/claim", {})
    nonce = (json.loads(raw or b"{}") or {}).get("nonce") if s == 200 else None
    check(s == 200 and nonce, f"{who}: session claim -> nonce (D20)", f"HTTP {s}")
    return op, nonce


def main():
    new_email = getpass.getpass("NEW e-mail for the sign-up check (masked; blank = skip): ").strip()
    if new_email:
        if new_email.lower() == OWNER_EMAIL:
            sys.exit("STOP: the sign-up address must be new, not the owner")
        pw = getpass.getpass("password for that new account (masked, 8+ chars): ").strip()
        s, raw = call(client(), "POST", "/api/auth/sign-up/email",
                      {"email": new_email, "password": pw, "name": "rc6smoke", "callbackURL": f"{SITE}/accounts/verify-email/"})
        check(s == 200, "email/password sign-up (new account; verification e-mail requested)", f"HTTP {s}")
    else:
        print("SKIP email/password sign-up (no address given)")

    st_email = getpass.getpass("ordinary STUDENT e-mail (masked): ").strip()
    if st_email.lower() == OWNER_EMAIL:
        sys.exit("STOP: the student account must not be the owner")
    op, nonce = sign_in(st_email, getpass.getpass("student password (masked): ").strip(), "student")
    for path in ("/api/admin/catalog", "/api/admin/announcements"):
        s, _ = call(op, "GET", path, headers={"x-psu-session": nonce or ""})
        check(s == 403, f"student {path} -> 403 (so the site routes the student to /dashboard/)", f"HTTP {s}")
    call(op, "POST", "/api/auth/sign-out", {})

    op, nonce = sign_in(OWNER_EMAIL, getpass.getpass(f"OWNER ({OWNER_EMAIL}) password (masked): ").strip(), "owner")
    s, raw = call(op, "GET", "/api/admin/catalog", headers={"x-psu-session": nonce or ""})
    cat = json.loads(raw or b"{}") if s == 200 else {}
    check(s == 200 and all(isinstance(cat.get(k), list) for k in ("courses", "subjects", "chapters", "assets")),
          "owner /api/admin/catalog -> 200 (so the site routes the owner to /admin/)",
          f"HTTP {s}; " + ", ".join(f"{k}={len(cat.get(k) or [])}" for k in ("courses", "subjects", "chapters", "assets")))
    s, raw = call(op, "GET", "/api/admin/announcements", headers={"x-psu-session": nonce or ""})
    ann = json.loads(raw or b"null") if s == 200 else None
    check(s == 200 and isinstance(ann, list), "owner /api/admin/announcements -> 200 (list)",
          f"HTTP {s}; {len(ann) if isinstance(ann, list) else '?'} announcements")
    s, raw = call(op, "GET", "/admin/")
    html = raw.decode("utf-8", "replace")
    check(s == 200 and 'data-tab="announcements"' in html, "owner /admin/ serves the Announcements tab", f"HTTP {s}")
    for path, needles in (("/admin/ui/announcements.js", ["Save as unpublished", "datetime-local"]),
                          ("/admin/ui/course-plans.js", ["Original price"]),
                          ("/admin/ui/mocks.js", ["examPattern", "highlights"]),
                          ("/admin/ui/blog.js", ["category"])):
        s, raw = call(op, "GET", path)
        body = raw.decode("utf-8", "replace")
        check(s == 200 and all(n in body for n in needles), f"{path} carries {', '.join(needles)}", f"HTTP {s}")
    call(op, "POST", "/api/auth/sign-out", {})
    print("RC6 SIGNED-IN SMOKE:", "PASS" if all(results) else "FAIL", f"({sum(results)}/{len(results)})")


if __name__ == "__main__":
    main()
