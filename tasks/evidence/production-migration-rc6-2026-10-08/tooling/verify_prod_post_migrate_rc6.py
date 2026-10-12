"""READ-ONLY post-migration verification of production after RC6 migration 0015.

    python verify_prod_post_migrate_rc6.py <before-counts file: schema.table=n per line>

Reference: throwaway local PG 18 built from the same RC6 migrations (db/tests fixture, non-superuser owner).
Production: READ ONLY session through neon_prod.connect. Checks: ledger exactly 14 rows with RC6 digests and 0015 once;
tables (+RLS), functions (signature, SECURITY DEFINER, search_path), policies, views AND function/table grants to the
API roles identical to the reference; cms.announcements RLS on; the five optional 0015 columns present; every table's
row count equal to the pre-apply snapshot (only psu_meta.applied_migrations +1, cms.announcements new and empty).
Prints PASS/FAIL lines; never prints secrets.
"""
import os
import sys
from pathlib import Path

os.environ.setdefault("PSU_TEST_PG_DSN", "postgresql://postgres:postgres@127.0.0.1:55432/postgres")
RC = Path(r"D:/financepsuguide-rc2/serverless")
sys.path[:0] = [str(RC / "scripts"), str(RC / "db" / "tests")]
import psycopg  # noqa: E402
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402
from test_profiles_session import MIGRATIONS, OWNER, OWNER_PW, _apply_migration, _create_db, _drop_db, _dsn  # noqa: E402

SCHEMAS = ("public", "app_private", "cms", "psu_meta")
ROLES = ("psu_worker", "anonymous", "authenticated", "PUBLIC")
Q = {
    "tables": """SELECT n.nspname||'.'||c.relname, c.relrowsecurity, c.relforcerowsecurity
                 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                 WHERE c.relkind IN ('r','p') AND n.nspname = ANY(%(s)s) ORDER BY 1""",
    "functions": """SELECT n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
                           p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '')
                    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname = ANY(%(s)s) ORDER BY 1""",
    "policies": """SELECT schemaname||'.'||tablename||'.'||policyname, cmd, array_to_string(roles, ',')
                   FROM pg_policies WHERE schemaname = ANY(%(s)s) ORDER BY 1""",
    "views": """SELECT n.nspname||'.'||c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE c.relkind IN ('v','m') AND n.nspname = ANY(%(s)s) ORDER BY 1""",
    "function_grants": """SELECT n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
                                 CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, a.privilege_type
                          FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace,
                               aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE n.nspname = ANY(%(s)s)
                            AND (a.grantee = 0 OR a.grantee::regrole::text = ANY(%(r)s)) ORDER BY 1, 2""",
    "table_grants": """SELECT table_schema||'.'||table_name, grantee, privilege_type
                       FROM information_schema.role_table_grants
                       WHERE table_schema = ANY(%(s)s) AND grantee = ANY(%(r)s) ORDER BY 1, 2, 3""",
}
COLUMNS = [("cms", "blog_posts", "category"), ("cms", "price_plans", "original_price_paise"),
           ("cms", "mock_price_plans", "original_price_paise"), ("cms", "mock_tests", "exam_pattern"),
           ("cms", "mock_tests", "highlights")]
COUNTS = """SELECT n.nspname||'.'||c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY 1"""


def inventory(c):
    return {k: [tuple(r) for r in c.execute(q, {"s": list(SCHEMAS), "r": list(ROLES)}).fetchall()] for k, q in Q.items()}


def main():
    before = dict(line.strip().rsplit("=", 1) for line in Path(sys.argv[1]).read_text().splitlines() if line.strip())
    ok = True

    def check(cond, label, detail=""):
        nonlocal ok
        ok &= bool(cond)
        print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""))

    env = neon_prod.load_env()
    with neon_prod.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        check(c.execute("SELECT current_setting('transaction_read_only')").fetchone()[0] == "on", "production session is READ ONLY")
        rows = c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall()
        ledger = dict(rows)
        files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
        check(len(rows) == 14 == len(files), "ledger has exactly 14 rows", f"{len(rows)} rows, {len(files)} files")
        check([r[0] for r in rows].count("0015_announcements_public_metadata.sql") == 1, "0015 recorded exactly once")
        want = {f.name: neon_dev.migration_digest(f) for f in files}
        bad = sorted(k for k in set(want) | set(ledger) if want.get(k) != ledger.get(k))
        check(not bad, "every ledger digest equals the RC6 file digest", ", ".join(bad))
        check(c.execute("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('cms.announcements')").fetchone() == (True,),
              "cms.announcements exists with RLS enabled")
        for s, t, col in COLUMNS:
            check(c.execute("SELECT 1 FROM information_schema.columns WHERE table_schema=%s AND table_name=%s AND column_name=%s "
                            "AND is_nullable='YES'", (s, t, col)).fetchone() is not None, f"optional column {s}.{t}.{col} (nullable)")
        prod = inventory(c)
        after = {t: str(c.execute('SELECT count(*) FROM {}'.format(".".join(f'"{p}"' for p in t.split(".", 1)))).fetchone()[0])
                 for (t,) in c.execute(COUNTS).fetchall()}

    ref_db = _create_db()
    try:
        _apply_migration(ref_db, MIGRATIONS)
        with psycopg.connect(_dsn(ref_db, OWNER, OWNER_PW), autocommit=True) as c:
            ref = inventory(c)
    finally:
        _drop_db(ref_db)

    ledger_row = ("psu_meta.applied_migrations", False, False)  # created by neon_prod.py, not by a migration file
    for k in Q:
        p = {r for r in prod[k] if not r[0].startswith("psu_meta.applied_migrations")}
        r = {x for x in ref[k] if not x[0].startswith("psu_meta.applied_migrations")}
        check(p == r, f"{k} identical to the RC6 reference ({len(p)})",
              f"only in production: {sorted(p - r)[:6]}; only in reference: {sorted(r - p)[:6]}")
    no_rls = [t for (t, rls, _f) in prod["tables"] if not rls and t != ledger_row[0]]
    check(not no_rls, f"RLS enabled on every app table ({len(prod['tables']) - 1} outside the ledger)", ", ".join(no_rls))
    expected = dict(before)
    expected["psu_meta.applied_migrations"] = str(int(before["psu_meta.applied_migrations"]) + 1)
    expected["cms.announcements"] = "0"
    diff = {t: (expected.get(t), after.get(t)) for t in set(expected) | set(after) if expected.get(t) != after.get(t)}
    check(not diff, f"row counts: {len(before)} pre-existing tables unchanged; ledger +1; cms.announcements new, empty", str(diff))
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
