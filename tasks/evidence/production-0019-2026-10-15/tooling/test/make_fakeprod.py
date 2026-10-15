"""TEST ONLY: build a LOCAL "fake production" database (psu9b-pg cluster) shaped like production before 0019.

    python make_fakeprod.py create [--upto 0018] [--tamper-ledger] [--restore-trap]  -> prints the database name
    python make_fakeprod.py drop <name>

Uses the SQL suite's own helpers (local_stubs.sql + the release worktree's migrations, owner role), then writes the
migration ledger exactly as neon_prod.py would (name + migration_digest), seeds a few synthetic users and audit rows,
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

TESTS = Path(r"D:/financepsuguide-0019-deploy/serverless/db/tests")
SCRIPTS = Path(r"D:/financepsuguide-0019-deploy/serverless/scripts")
sys.path[:0] = [str(TESTS), str(SCRIPTS)]
import neon_dev  # noqa: E402
import test_profiles_session as h  # noqa: E402  (refuses non-local clusters at import)

args = sys.argv[1:]
if args[:1] == ["drop"]:
    h._drop_db(args[1])
    sys.exit(0)
upto = args[args.index("--upto") + 1] if "--upto" in args else "0018"
files = [f for f in h.MIGRATIONS if f.name[:4] <= upto]
assert files and files[-1].name.startswith(upto), (upto, [f.name for f in files][-2:])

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
