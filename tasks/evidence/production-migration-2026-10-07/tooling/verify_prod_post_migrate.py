"""READ-ONLY post-migration verification of production against a local reference built from the same RC3 migrations.

Reference: throwaway local PG 18 (db/tests fixture: Neon stubs + all migrations, applied as the non-superuser owner).
Production: READ ONLY session through neon_prod.connect. Compares, for schemas public/app_private/cms/psu_meta:
tables (+ RLS enabled/forced), functions (signature + SECURITY DEFINER + search_path), policies, and per-table row
counts. Prints PASS/FAIL lines; never prints secrets.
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
Q = {
    "tables": """SELECT n.nspname||'.'||c.relname, c.relrowsecurity, c.relforcerowsecurity
                 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                 WHERE c.relkind IN ('r','p') AND n.nspname = ANY(%s) ORDER BY 1""",
    "functions": """SELECT n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
                           p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '')
                    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname = ANY(%s) ORDER BY 1""",
    "policies": """SELECT schemaname||'.'||tablename||'.'||policyname, cmd, array_to_string(roles, ',')
                   FROM pg_policies WHERE schemaname = ANY(%s) ORDER BY 1""",
    "views": """SELECT n.nspname||'.'||c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE c.relkind IN ('v','m') AND n.nspname = ANY(%s) ORDER BY 1""",
}


def inventory(c):
    inv = {k: [tuple(r) for r in c.execute(q, (list(SCHEMAS),)).fetchall()] for k, q in Q.items()}
    counts = {}
    for (t, *_rest) in inv["tables"]:
        s, n = t.split(".", 1)
        counts[t] = c.execute(f'SELECT count(*) FROM "{s}"."{n}"').fetchone()[0]
    inv["schemas"] = [r[0] for r in c.execute(
        "SELECT nspname FROM pg_namespace WHERE nspname = ANY(%s) ORDER BY 1", (list(SCHEMAS),)).fetchall()]
    return inv, counts


def main():
    ok = True

    def check(cond, label, detail=""):
        nonlocal ok
        ok &= bool(cond)
        print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail else ""))

    env = neon_prod.load_env()
    with neon_prod.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        check(c.execute("SELECT current_setting('transaction_read_only')").fetchone()[0] == "on", "production session is READ ONLY")
        ledger = dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())
        files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
        check(len(ledger) == 13 == len(files), "ledger has exactly 13 rows", f"{len(ledger)} rows, {len(files)} files")
        want = {f.name: neon_dev.migration_digest(f) for f in files}
        bad = sorted(k for k in set(want) | set(ledger) if want.get(k) != ledger.get(k))
        check(not bad, "every ledger digest equals the RC3 file digest", ", ".join(bad))
        w = c.execute("""SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolreplication
                         FROM pg_roles WHERE rolname='psu_worker'""").fetchone()
        check(w is not None, "role psu_worker exists")
        if w:
            check(w == (False, False, False, False, False, False, False), "psu_worker NOLOGIN NOINHERIT, no elevated attributes",
                  f"login={w[0]} inherit={w[1]} super={w[2]} createdb={w[3]} createrole={w[4]} bypassrls={w[5]} repl={w[6]}")
        check(not c.execute("SELECT EXISTS (SELECT 1 FROM pg_auth_members WHERE member='psu_worker'::regrole)").fetchone()[0],
              "psu_worker is a member of no role")
        check(not c.execute("SELECT has_schema_privilege('public', 'psu_meta', 'USAGE')").fetchone()[0],
              "psu_meta not usable by PUBLIC")
        prod, prod_counts = inventory(c)
        users = c.execute('SELECT count(*) FROM neon_auth."user"').fetchone()[0]
        sessions = c.execute("SELECT count(*) FROM neon_auth.session").fetchone()[0]

    ref_db = _create_db()
    try:
        _apply_migration(ref_db, MIGRATIONS)
        with psycopg.connect(_dsn(ref_db, OWNER, OWNER_PW), autocommit=True) as c:
            ref, ref_counts = inventory(c)
    finally:
        _drop_db(ref_db)

    check({"psu_meta", "app_private", "cms"} <= set(prod["schemas"]), "schemas psu_meta, app_private, cms present",
          ", ".join(prod["schemas"]))
    ledger_row = ("psu_meta.applied_migrations", False, False)  # created by neon_prod.py, not by a migration file
    check(ledger_row in prod["tables"], "ledger table psu_meta.applied_migrations present (tool-created)")
    for k in ("tables", "functions", "policies", "views"):
        p, r = set(prod[k]) - {ledger_row}, set(ref[k])
        check(p == r, f"{k} identical to the RC3 reference ({len(p)})",
              f"only in production: {sorted(p - r)[:6]}; only in reference: {sorted(r - p)[:6]}")
    no_rls = [t for (t, rls, _f) in prod["tables"] if not rls and not t.startswith("psu_meta.")]
    check(not no_rls, f"RLS enabled on every app table ({len(prod['tables']) - 1} outside psu_meta)", ", ".join(no_rls))
    nonzero = {t: n for t, n in prod_counts.items() if n}
    ref_nonzero = {t: n for t, n in ref_counts.items() if n and not t.startswith("psu_meta.")}
    seeded = {t: n for t, n in nonzero.items() if not t.startswith("psu_meta.")}
    check(seeded == ref_nonzero, "row counts equal a freshly migrated reference (migration seed data only)",
          f"production non-empty: {seeded or 'none'}; reference non-empty: {ref_nonzero or 'none'}")
    check(users == 0 and sessions == 0, "no users or sessions", f"users={users} sessions={sessions}")
    for t in ("cms.orders", "cms.payments", "cms.entitlements", "cms.courses", "cms.assets", "cms.mock_tests"):
        if t in prod_counts:
            check(prod_counts[t] == 0, f"{t} empty", str(prod_counts[t]))
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
