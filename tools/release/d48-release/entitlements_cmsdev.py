"""Hosted entitlement acceptance on cms-dev (phase9-development ONLY): unpaid / paid / expired / revoked students.

    python entitlements_cmsdev.py --app https://cms-dev.finance-psu-guide.pages.dev [--keep CREDFILE]
    python entitlements_cmsdev.py --cleanup <run>

Owner decision 2026-10-26: no production test student; paid, unpaid, expired and revoked access is proven on cms-dev.
Four disposable students sign up through the real Neon Auth proxy (`psu9b-e2e-<run>-*@example.com`; e-mail verification
simulated on those TEST rows only, as e2e_live.py does), sign in and claim a D20 session. Their course access is then
written as fixtures on the development database for the one published course that has course-linked documents:
  unpaid  = no entitlement row;
  paid    = active grant (source 'owner-grant', expires in 7 days) — the row a verified payment.captured webhook creates;
            the payment path itself is the separate Razorpay TEST acceptance, not this test;
  expired = grant that expired yesterday;  revoked = grant revoked today (row kept, revoke reason).
For every student and for anonymous: GET /api/assets/readable, GET /api/assets/<id>/pdf for the course's entitled and
public documents and for an unpublished draft, and the Data API `my_courses` RPC. The expected answer is never
hard-coded: it is the database's own decision (`app_private.cms_can_read`), and the HTTP result must match it AND the
policy (entitled document: only `paid`; draft: nobody; anonymous: only a Public-policy document). Finally each student signs out and the same
document request must answer 401. Prints statuses only — never a password, token, nonce or document byte.
--keep writes the paid and expired students' e-mail + password to CREDFILE (outside the repository) for the real-browser
part and keeps the accounts; --cleanup deletes the run's accounts (entitlement rows go with them, FK cascade).
"""
import argparse
import json
import sys

sys.path.insert(0, r"D:/financepsuguide-d48/serverless/scripts")
import e2e_live as E  # noqa: E402  (Browser, PREVIEW_APP, data_api; phase9-development guard via neon_dev)
import neon_dev  # noqa: E402
import psycopg  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--app")
ap.add_argument("--keep")
ap.add_argument("--cleanup")
args = ap.parse_args()
env = neon_dev.load_env()
neon_dev.verify_branch(env)  # exits unless phase9-development
db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30)

if args.cleanup:
    n = db.execute('DELETE FROM neon_auth."user" WHERE email LIKE %s',
                   (f"psu9b-e2e-{args.cleanup}-%@example.com",)).rowcount
    print(f"cleanup run {args.cleanup}: deleted {n} test account(s) (profiles, sessions, entitlements by FK cascade)")
    sys.exit(0)

app = (args.app or "").rstrip("/")
if not E.PREVIEW_APP.fullmatch(app):
    sys.exit(f"UNSAFE: --app must be https://<preview>.finance-psu-guide.pages.dev, not {app!r}")
E.APP = app
auth_base = env["NEON_AUTH_BASE_URL"].rstrip("/")
data_base = auth_base.replace(".neonauth.", ".apirest.", 1).rsplit("/auth", 1)[0] + "/rest/v1"
results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS  " if ok else "FAIL  ") + name + (f" — {detail}" if detail else ""))


q = lambda sql, *a: db.execute(sql, a).fetchall()
course = q("""SELECT co.id FROM cms.courses co WHERE co.status = 'published' AND EXISTS (
                SELECT 1 FROM cms.course_assets ca JOIN cms.assets a ON a.id = ca.asset_id
                WHERE ca.course_id = co.id AND a.access_policy = 'entitled' AND app_private.cms_is_visible(a.id))
              ORDER BY co.created_at LIMIT 1""")
assert course, "no published dev course with a visible entitled document"
COURSE = course[0][0]
linked = q("""SELECT a.id::text, a.access_policy FROM cms.course_assets ca JOIN cms.assets a ON a.id = ca.asset_id
              WHERE ca.course_id = %s AND app_private.cms_is_visible(a.id) ORDER BY a.access_policy""", COURSE)
ENT = next(a for a, p in linked if p == "entitled")
PUB = next((a for a, p in linked if p != "entitled"), None)
DRAFT = q("SELECT a.id::text FROM cms.assets a WHERE NOT app_private.cms_is_visible(a.id) LIMIT 1")[0][0]
docs = {"entitled": ENT, "draft": DRAFT, **({"public/free": PUB} if PUB else {})}
print(f"run {E.RUN}: app {app}; dev course with {len(linked)} visible linked documents; testing {sorted(docs)}\n")

# ---------------------------------------------------------------- students
students, emails = {}, []
for tag in ("unpaid", "paid", "expired", "revoked"):
    b = E.Browser(tag)
    email = f"psu9b-e2e-{E.RUN}-{tag}@example.com"
    emails.append(email)
    st, _, _ = b.auth("sign-up/email", {"email": email, "password": E.PASSWORD, "name": f"E2e_{tag}_{E.RUN}",
                                        "callbackURL": f"{app}/accounts/verify-email/"})
    assert st == 200, f"signup {tag} -> {st}"
    db.execute('UPDATE neon_auth."user" SET "emailVerified" = true WHERE email = %s AND email LIKE %s',
               (email, "psu9b-e2e-%@example.com"))
    st, _, _ = b.auth("sign-in/email", {"email": email, "password": E.PASSWORD})
    assert st == 200, f"login {tag} -> {st}"
    st, _ = b.claim()
    assert st == 200, f"claim {tag} -> {st}"
    uid = q('SELECT id FROM neon_auth."user" WHERE email = %s', email)[0][0]
    students[tag] = (b, uid, email)

fixture = {
    "paid": "now(), now() + interval '7 days', NULL, NULL",
    "expired": "now() - interval '30 days', now() - interval '1 day', NULL, NULL",
    "revoked": "now() - interval '2 days', now() + interval '7 days', now(), 'e2e fixture: revoked'",
}
for tag, cols in fixture.items():
    db.execute(f"""INSERT INTO cms.entitlements (user_id, course_id, source, granted_at, expires_at, revoked_at,
                                                 revoke_reason, reason)
                   VALUES (%s, %s, 'owner-grant', {cols}, 'e2e fixture {E.RUN}')""", (students[tag][1], COURSE))
check("fixtures: unpaid = no row; paid = active; expired = expired yesterday; revoked = revoked today", True)

# ---------------------------------------------------------------- per student
policy = {"unpaid": {"entitled": False}, "paid": {"entitled": True}, "expired": {"entitled": False},
          "revoked": {"entitled": False}}
for tag, (b, uid, _) in students.items():
    h_s = {"x-psu-session": b.nonce}   # what PSU.apiFetch sends with the session cookie (D20)
    st, readable, _ = b.request("GET", f"{app}/api/assets/readable", headers=h_s)
    readable = set(readable or []) if st == 200 else set()
    for kind, aid in docs.items():
        can = q("SELECT app_private.cms_can_read(%s, %s)", uid, aid)[0][0]
        want = {"draft": False}.get(kind, policy[tag].get(kind, can))
        st, _, h = b.request("GET", f"{app}/api/assets/{aid}/pdf", headers=h_s)
        ctype = (h.get("content-type") or "").split(";")[0]
        got = st == 200 and ctype == "application/pdf"
        check(f"{tag:8} {kind:12} /pdf {st} {ctype or '-'}",
              got == can == want and (aid in readable) == can,
              f"database cms_can_read={can}, policy={want}, listed in /readable={aid in readable}")
    st, rows, _ = E.data_api(data_base, "my_courses", b.jwt, b.nonce)
    held = st == 200 and any(r.get("id") == str(COURSE) for r in rows or [])
    check(f"{tag:8} my_courses lists the course = {held}", held == (tag == "paid"), f"Data API {st}")

# Anonymous: the per-document access policy decides (D25.2 item 3): a Public document is readable without an account;
# everything else is refused (401 not signed in, or 404 for an unpublished draft — refused without confirming it exists).
anon = E.Browser("anon")
for kind, aid in docs.items():
    can = q("SELECT app_private.cms_can_read(NULL, %s)", aid)[0][0]
    st, _, h = anon.request("GET", f"{app}/api/assets/{aid}/pdf")
    got = st == 200 and (h.get("content-type") or "").startswith("application/pdf")
    check(f"anonymous {kind:12} /pdf {st}", got == can and (got or st in (401, 404)) and not (kind == "entitled" and got),
          f"database cms_can_read(anonymous)={can}")

if args.keep:
    with open(args.keep, "w", encoding="utf-8") as f:
        json.dump({t: {"email": students[t][2], "password": E.PASSWORD} for t in ("paid", "expired")}, f)
    print(f"\nkept run {E.RUN}: browser credentials for paid/expired written outside the repository")
for tag, (b, _, _) in students.items():
    if args.keep and tag in ("paid", "expired"):
        continue   # these two sign out in the real-browser part
    st, _, _ = b.auth("sign-out", {})
    st2, _, _ = b.request("GET", f"{app}/api/assets/{ENT}/pdf", headers={"x-psu-session": b.nonce})
    check(f"{tag:8} sign-out {st}; entitled /pdf afterwards {st2}", st == 200 and st2 == 401)

if not args.keep:
    n = db.execute('DELETE FROM neon_auth."user" WHERE email = ANY(%s) AND email LIKE %s',
                   (emails, "psu9b-e2e-%@example.com")).rowcount
    print(f"\ncleanup: deleted {n} test account(s)")
db.close()
print(f"\n{sum(results)}/{len(results)} PASS" + ("" if all(results) else " — FAILURES ABOVE"))
sys.exit(0 if all(results) else 1)
