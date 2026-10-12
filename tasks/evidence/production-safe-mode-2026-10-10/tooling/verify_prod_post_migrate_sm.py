"""READ-ONLY post-migration verification of production after the safe-mode release migrations 0017 + 0018 (D38-13).

    python verify_prod_post_migrate_sm.py snap <before-counts file>   # BEFORE migrating: schema.table=n per line
    python verify_prod_post_migrate_sm.py <before-counts file>        # AFTER migrating: the checks below

Reference: throwaway local PG 18 built from the same RC6 migrations (db/tests fixture, non-superuser owner).
Production: READ ONLY session through neon_prod.connect. Checks: ledger has one row per migration file with the release
digests, 0017 and 0018 once; tables (+RLS), functions (signature, SECURITY DEFINER, search_path), policies, views AND
function/table grants to the API roles identical to the reference (so the 0018 revokes are in place); the demographic
columns nullable and empty; authenticated cannot execute the three collection RPCs; every pre-existing table's row count
equal to the pre-apply snapshot (only psu_meta.applied_migrations +2) and the six new tables empty.
Prints PASS/FAIL lines; never prints secrets.
"""
import os
import sys
from pathlib import Path

os.environ.setdefault("PSU_TEST_PG_DSN", "postgresql://postgres:postgres@127.0.0.1:55432/postgres")
RC = Path(r"D:/financepsuguide-safe-mode-deploy/serverless")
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
COLUMNS = [("public", "profiles", "age_bracket"), ("public", "profiles", "employment_status"),
           ("public", "profiles", "exam_interest")]
NEW_TABLES = ("cms.reviews", "cms.feedback", "cms.analytics_daily", "cms.analytics_sessions", "cms.analytics_active_users",
              "cms.analytics_budget")
WRITES = ("public.set_my_demographics(text,text,text)", "public.submit_review(uuid,integer,text)",
          "public.submit_feedback(text,text)", "app_private.set_my_demographics(text,text,text)",
          "app_private.submit_review(uuid,integer,text)", "app_private.submit_feedback(text,text)")
COUNTS = """SELECT n.nspname||'.'||c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY 1"""


def inventory(c):
    return {k: [tuple(r) for r in c.execute(q, {"s": list(SCHEMAS), "r": list(ROLES)}).fetchall()] for k, q in Q.items()}


def snap(path):
    with neon_prod.connect(neon_prod.load_env()) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        lines = []
        for (t,) in c.execute(COUNTS).fetchall():
            ident = ".".join(f'"{p}"' for p in t.split(".", 1))
            lines.append(f"{t}={c.execute(f'SELECT count(*) FROM {ident}').fetchone()[0]}")
    Path(path).write_text("".join(f"{line}\n" for line in lines))
    print(f"snapshot: {len(lines)} tables -> {path}")
    return 0


def main():
    if sys.argv[1] == "snap":
        return snap(sys.argv[2])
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
        check(len(rows) == len(files) and files[-1].name == "0018_d38_collection_gate.sql", f"ledger has one row per migration file ({len(files)}, through 0018)", f"{len(rows)} rows, {len(files)} files")
        for n in ("0017_owner_analytics.sql", "0018_d38_collection_gate.sql"):
            check([r[0] for r in rows].count(n) == 1, f"{n[:4]} recorded exactly once")
        want = {f.name: neon_dev.migration_digest(f) for f in files}
        bad = sorted(k for k in set(want) | set(ledger) if want.get(k) != ledger.get(k))
        check(not bad, "every ledger digest equals the release file digest", ", ".join(bad))
        for t in NEW_TABLES:
            check(c.execute("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(%s)", (t,)).fetchone() == (True,),
                  f"{t} exists with RLS enabled")
        check(c.execute("SELECT count(*) FROM public.profiles WHERE age_bracket IS NOT NULL OR employment_status IS NOT NULL "
                        "OR exam_interest IS NOT NULL").fetchone()[0] == 0, "no demographic answer stored")
        grants = {fn: c.execute("SELECT has_function_privilege('authenticated', %s, 'EXECUTE')", (fn,)).fetchone()[0]
                  for fn in WRITES}
        check(set(grants.values()) == {False}, "D38-13: authenticated cannot execute the 3 collection RPCs",
              str({k: v for k, v in grants.items() if v}))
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
        check(p == r, f"{k} identical to the release reference ({len(p)})",
              f"only in production: {sorted(p - r)[:6]}; only in reference: {sorted(r - p)[:6]}")
    no_rls = [t for (t, rls, _f) in prod["tables"] if not rls and t != ledger_row[0]]
    check(not no_rls, f"RLS enabled on every app table ({len(prod['tables']) - 1} outside the ledger)", ", ".join(no_rls))
    expected = dict(before)
    expected["psu_meta.applied_migrations"] = str(int(before["psu_meta.applied_migrations"]) + 2)
    expected.update({t: "0" for t in NEW_TABLES})   # 0017's new tables start empty; every other count is unchanged
    diff = {t: (expected.get(t), after.get(t)) for t in set(expected) | set(after) if expected.get(t) != after.get(t)}
    check(not diff, f"row counts: {len(before)} pre-existing tables unchanged; ledger +2; 6 new tables empty", str(diff))
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
