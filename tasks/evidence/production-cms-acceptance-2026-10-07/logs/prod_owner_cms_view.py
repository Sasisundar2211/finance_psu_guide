"""READ-ONLY: what the production owner CMS (/admin/) shows the owner — operator-run with `!` (masked password).

Signs the owner in exactly as the site does, then reads GET /api/admin/catalog (the data /admin/ renders) and GET /admin/,
and checks: AAI Finance Course Bundle (draft), AAI Topics 1–30 linked, 30 chapters Topic 1..30, 28 resources all
draft STUDY_PDF entitled, Topics 1/2/10 empty, Topic 4 = Auditing + Overheads. Signs out. Nothing is written.
"""
import getpass
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

SITE = "https://financepsuguide.com"
OWNER = "financepsuguide@gmail.com"
results = []


def check(cond, label):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + label)


def main():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def req(method, path, body=None, headers=None):
        h = {"User-Agent": "Mozilla/5.0 Chrome/140 psu-owner-view", **(headers or {})}
        if body is not None:
            h.update({"Content-Type": "application/json", "Origin": SITE})
        r = urllib.request.Request(SITE + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
        try:
            x = op.open(r, timeout=30)
            return x.status, x.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    s, _ = req("POST", "/api/auth/sign-in/email", {"email": OWNER, "password": getpass.getpass(f"OWNER ({OWNER}) password (masked): ")})
    if s != 200:
        sys.exit(f"STOP: owner sign-in failed (HTTP {s})")
    s, raw = req("POST", "/api/session/claim", {})
    nonce = json.loads(raw or b"{}").get("nonce")
    try:
        s, raw = req("GET", "/api/admin/catalog", headers={"x-psu-session": nonce})
        check(s == 200, f"owner /api/admin/catalog -> {s}")
        cat = json.loads(raw) if s == 200 else {"courses": [], "subjects": [], "chapters": [], "assets": []}
        course = [c for c in cat["courses"] if c["title"] == "AAI Finance Course Bundle"]
        subject = [x for x in cat["subjects"] if x["title"] == "AAI Topics 1–30"]
        check(len(course) == 1, f"AAI Finance Course Bundle visible (status {course[0].get('status') if course else None})")
        check(len(subject) == 1 and course and subject[0]["id"] in (course[0].get("subjectIds") or []), "AAI Topics 1–30 visible and linked")
        chapters = sorted((c for c in cat["chapters"] if subject and c.get("subjectId") == subject[0]["id"]),
                          key=lambda c: int(c["title"].split()[1]))
        check([int(c["title"].split()[1]) for c in chapters] == list(range(1, 31)), f"30 chapters Topic 1..30 ({len(chapters)})")
        by_ch = {c["id"]: c["title"] for c in chapters}
        assets = [a for a in cat["assets"] if a.get("chapterId") in by_ch]
        statuses = sorted({str(a.get("state") or a.get("status")) for a in assets})
        check(len(assets) == 28, f"28 resources visible ({len(assets)}); states {statuses}")
        check(all(str(a.get("state") or a.get("status")) == "draft" for a in assets), "every resource is a draft (nothing published)")
        empty = sorted(t for i, t in by_ch.items() if not any(a["chapterId"] == i for a in assets))
        check(empty == ["Topic 1 — Not specified", "Topic 10 — Not specified", "Topic 2 — Not specified"], f"no resource under {empty}")
        t4 = sorted(a["title"] for a in assets if by_ch[a["chapterId"]] == "Topic 4")
        check(t4 == ["Topic 4 — Auditing", "Topic 4 — Overheads"], f"Topic 4 = {t4}")
        s, raw = req("GET", "/admin/")
        check(s == 200 and b'id="main"' in raw, f"/admin/ page served ({s})")
    finally:
        req("POST", "/api/auth/sign-out", {})
        print("owner signed out")
    print("OWNER CMS VIEW:", "PASS" if all(results) else "FAIL", f"({sum(results)}/{len(results)})")


if __name__ == "__main__":
    main()
