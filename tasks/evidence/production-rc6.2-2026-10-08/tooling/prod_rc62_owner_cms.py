"""RC6.2 owner CMS check on https://financepsuguide.com — OPERATOR-RUN with `!` (masked password). READ-ONLY.

    python prod_rc62_owner_cms.py

Signs in as the owner, reads GET /api/admin/catalog (no write), and checks: exactly 28 AAI resources, every one
MCQ_PDF and draft (none published), all in the AAI course's chapters, Topic 4 renamed, Topics 1/2/10 unchanged; the
served owner CMS labels MCQ_PDF "Chapter-wise MCQ e-book". Signs out. The password is never printed or stored.
"""
import getpass
import http.cookiejar
import json
import urllib.error
import urllib.request

SITE = "https://financepsuguide.com"
OWNER_EMAIL = "financepsuguide@gmail.com"
ok = True


def check(cond, label, detail=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""))


op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(method, path, body=None, headers=None):
    h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-rc6.2-owner", "Accept": "application/json, text/html", **(headers or {})}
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


s, _ = call("POST", "/api/auth/sign-in/email", {"email": OWNER_EMAIL, "password": getpass.getpass(f"OWNER ({OWNER_EMAIL}) password (masked): ").strip()})
check(s == 200, "owner sign-in", f"HTTP {s}")
s, raw = call("POST", "/api/session/claim", {})
nonce = (json.loads(raw or b"{}") or {}).get("nonce") if s == 200 else None
check(bool(nonce), "session claim (D20)", f"HTTP {s}")
s, raw = call("GET", "/api/admin/catalog", headers={"x-psu-session": nonce or ""})
cat = json.loads(raw or b"{}") if s == 200 else {}
check(s == 200, "owner /api/admin/catalog", f"HTTP {s}")
assets = cat.get("assets") or []
chapters = {c["id"]: c["title"] for c in cat.get("chapters") or []}
kinds = sorted({a.get("kind") for a in assets})
states = sorted({a.get("state") for a in assets})
check(len(assets) == 28, "owner CMS lists all 28 AAI resources", f"{len(assets)}")
check(kinds == ["MCQ_PDF"], "every resource is MCQ_PDF", str(kinds))
check(states == ["draft"], "every resource is still draft (none published)", str(states))
check(all(a.get("chapterId") in chapters for a in assets), "every resource sits in an AAI chapter")
titles = sorted(chapters.values())
check("Topic 4 — Auditing + Overheads" in titles and "Topic 4" not in titles, "Topic 4 renamed in the CMS")
check(all(f"Topic {n} — Not specified" in titles for n in (1, 2, 10)), "Topics 1, 2, 10 unchanged")
s, raw = call("GET", "/admin/model.js")
check(s == 200 and "{ kind: 'MCQ_PDF', label: 'Chapter-wise MCQ e-book', chapter: true }" in raw.decode("utf-8", "replace"),
      "owner CMS labels MCQ_PDF 'Chapter-wise MCQ e-book'", f"HTTP {s}")
call("POST", "/api/auth/sign-out", {})
print("RC6.2 OWNER CMS:", "PASS" if ok else "FAIL")
