"""TEST ONLY: build a LOCAL "fake production" database (psu9b-pg cluster) shaped like production (D46 fixture); default ceiling 0020 = production before 0021.

    python make_fakeprod.py create [--upto 0020] [--tamper-ledger] [--restore-trap]  -> prints the database name
    python make_fakeprod.py drop <name>

Uses the SQL suite's own helpers (local_stubs.sql + the release worktree's migrations, owner role), then writes the
migration ledger exactly as neon_prod.py would (name + migration_digest), seeds synthetic users, audit rows and (D46)
learning content through the real CMS functions: one owner, a paid / an expired / an unpaid student (each with a
claimed session), a published course with two published and one draft entitled PDF, and a published mock,
and drops the stub `auth` schema (in production it belongs to the pg_session_jwt extension the backup filters out).
  --upto N          apply migrations up to N only (an "unexpected migration" state for the rehearsal)
  --tamper-ledger   record a wrong digest for the last applied file (a "changed after apply" state)
  --restore-trap    add a CHECK that depends on another table's data, so pg_restore of the dump fails
                    (data of zz_a loads before zz_b) — a real "failed restore", not a mocked one
No secret, no real person: synthetic @example.com users only.
"""
import sys
from pathlib import Path

import psycopg

TESTS = Path(r"D:/financepsuguide-0021-release/serverless/db/tests")
SCRIPTS = Path(r"D:/financepsuguide-0021-release/serverless/scripts")
sys.path[:0] = [str(TESTS), str(SCRIPTS)]
import neon_dev  # noqa: E402
import test_profiles_session as h  # noqa: E402  (refuses non-local clusters at import)

args = sys.argv[1:]
if args[:1] == ["drop"]:
    h._drop_db(args[1])
    sys.exit(0)
upto = args[args.index("--upto") + 1] if "--upto" in args else "0020"
files = [f for f in h.MIGRATIONS if f.name[:4] <= upto]
assert files and files[-1].name.startswith(upto), (upto, [f.name for f in files][-2:])

RULES = {"title": "Fake mock", "description": "", "classification": "exam-wise", "durationMinutes": 30,
         "marksCorrect": 2, "negativeMarks": 0.5, "unansweredMarks": 0, "maxAttempts": 2,
         "resultVisibility": "on_submit", "solutionVisibility": "on_submit", "closeAt": None}


def seed_content(c):
    """D46 fixture: owner + paid / expired / unpaid students with claimed sessions; course, PDFs, a mock."""
    import json
    import uuid

    def person(email):
        u = c.execute('INSERT INTO neon_auth."user" (email, name, "emailVerified") VALUES (%s, %s, true) RETURNING id',
                      (email, email.split("@")[0])).fetchone()[0]
        s = c.execute('INSERT INTO neon_auth.session (id, token, "userId", "createdAt", "expiresAt") '
                      "VALUES (gen_random_uuid(), md5(random()::text), %s, now(), now() + interval '7 days') RETURNING id",
                      (u,)).fetchone()[0]
        status, nonce = c.execute("SELECT status, nonce FROM app_private.claim_session(%s, %s, NULL)", (u, s)).fetchone()
        assert status == "ok", status
        return u, s, nonce

    owner = person("fake.owner@example.com")
    c.execute("INSERT INTO cms.owners (user_id, granted_by) VALUES (%s, 'test')", (owner[0],))
    w = lambda fn, *a: c.execute(f"SELECT app_private.{fn}({', '.join(['%s'] * (len(owner) + len(a)))})",
                                 (*owner, *a)).fetchone()[0]
    course = w("cms_create_course", "Fake course", "", "generic", "")
    course = w("cms_admin_course", course["id"])
    course = w("cms_set_course_status", course["id"], course["version"], "published")
    subject = w("cms_create_subject", "Fake subject", "")
    chapter = w("cms_create_chapter", subject["id"], "Topic 1", "")
    w("cms_link_subject", course["id"], subject["id"])
    for i, publish in enumerate((True, True, False)):
        aid, oid = uuid.uuid4(), uuid.uuid4()
        a = w("cms_create_resource", json.dumps({"id": str(aid), "objectId": str(oid), "title": f"Set {i}", "kind": "MCQ_PDF",
              "chapterId": chapter["id"], "storageKey": f"dev/assets/{aid}/{oid}.pdf", "byteSize": 2048, "sha256": "ab" * 32}))
        if publish:
            a = w("cms_clear_draft", a["id"], a["version"], "owned", "Written by our faculty, file ref F-101", "entitled")
            w("cms_publish", a["id"], a["version"])
    m = w("cms_create_mock", json.dumps({**RULES, "courseIds": [course["id"]]}))
    for i in range(2):
        w("cms_add_mock_question", m["id"], json.dumps({"stem": f"Q{i}", "options": ["a", "b", "c", "d"],
                                                        "correctIndex": 1, "explanation": "Because."}))
    m = w("cms_admin_mock", m["id"])
    w("cms_set_mock_status", m["id"], m["version"], "published")
    paid, expired = person("fake.paid@example.com"), person("fake.expired@example.com")
    person("fake.unpaid@example.com")
    for s in (paid, expired):
        w("cms_grant_access", s[0], course["id"], None, "Test grant")
    c.execute("UPDATE cms.entitlements SET expires_at = now() - interval '1 day' WHERE user_id = %s", (expired[0],))


name = h._create_db()
try:
    h._apply_migration(name, files)
    with psycopg.connect(h._dsn(name), autocommit=True) as c:
        c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta")
        c.execute("CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations (name text PRIMARY KEY, sha256 text NOT NULL, "
                  "applied_at timestamptz NOT NULL DEFAULT now())")
        for i, f in enumerate(files):
            digest = neon_dev.migration_digest(f)
            if "--tamper-ledger" in args and i == len(files) - 1:
                digest = "0" * 64
            c.execute("INSERT INTO psu_meta.applied_migrations (name, sha256) VALUES (%s, %s)", (f.name, digest))
        c.execute("""INSERT INTO neon_auth."user" (email, name, "emailVerified", "createdAt") VALUES
                     ('fake.one@example.com', 'Fake One', true, now() - interval '3 days'),
                     ('fake.two@example.com', 'Fake Two', true, now() - interval '1 day'),
                     ('fake.three@example.com', 'Fake Three', false, now())""")
        actor = c.execute('SELECT id FROM neon_auth."user" ORDER BY email LIMIT 1').fetchone()[0]
        c.execute("INSERT INTO cms.audit (actor, action, target, target_id, details) VALUES "
                  "(%s, 'create', 'course', gen_random_uuid(), '{}'), (%s, 'grant', 'entitlement', gen_random_uuid(), '{}')",
                  (actor, actor))
        if upto >= "0009":
            seed_content(c)
        c.execute("DROP SCHEMA auth CASCADE")
        if "--restore-trap" in args:
            c.execute("""CREATE TABLE public.zz_b (x int PRIMARY KEY);
                         INSERT INTO public.zz_b VALUES (1);
                         CREATE FUNCTION public.zz_ok(v int) RETURNS boolean LANGUAGE sql STABLE
                           AS $$ SELECT EXISTS (SELECT 1 FROM public.zz_b WHERE x = v) $$;
                         CREATE TABLE public.zz_a (x int CHECK (public.zz_ok(x)));
                         INSERT INTO public.zz_a VALUES (1);""")
except Exception:
    h._drop_db(name)
    raise
print(name)
