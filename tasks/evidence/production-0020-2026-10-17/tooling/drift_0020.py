"""Function-definition drift check before 0020 (D46). READ-ONLY on production.

    python drift_0020.py            # before APPLY: repository 0001..0019
    python drift_0020.py 0020       # after APPLY:  repository 0001..0020

Builds a LOCAL reference database from the release worktree's migrations 0001..0019 (make_fakeprod.py, psu9b-pg),
then compares, for every function in the app_private / cms / psu_meta schemas and every public function the
migrations create: the full definition text (pg_get_functiondef), SECURITY DEFINER, volatility, proconfig
(search_path), and the EXECUTE grantees other than the owning role (PUBLIC / anonymous / authenticated / psu_worker).
Production is read in a server-enforced READ ONLY transaction through the guarded neon_prod.py identity check. Prints
signatures and verdicts only. Exit 0 only when production equals the repository for every compared function and the
5 functions 0020 replaces are present in both.
"""
import subprocess
import sys
from pathlib import Path

import psycopg

HERE = Path(__file__).resolve().parent
REL = Path(r"D:/financepsuguide-0020-release/serverless")
sys.path.insert(0, str(REL / "scripts"))
import neon_prod  # noqa: E402

PY = sys.executable
UPTO = sys.argv[1] if len(sys.argv) > 1 else "0019"
SQL = """SELECT p.oid::regprocedure::text, pg_get_functiondef(p.oid), p.prosecdef, p.provolatile::text,
       coalesce(p.proconfig, '{}'),
       coalesce((SELECT array_agg(x ORDER BY x) FROM (
                     SELECT DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE g.rolname::text END AS x
                     FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     LEFT JOIN pg_roles g ON g.oid = a.grantee
                     WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner) s), '{}')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('app_private', 'cms', 'psu_meta', 'public') AND p.prokind = 'f'"""
CHANGED = {"app_private.cms_can_read(uuid,uuid)", "app_private.cms_can_practice(uuid,uuid)",
           "app_private.cms_can_take_mock(uuid,uuid)", "app_private.my_courses()", "app_private.mock_test_detail(uuid)"}


def fetch(conn):
    return {sig: rest for sig, *rest in conn.execute(SQL).fetchall()}


make = [PY, str(HERE / "test" / "make_fakeprod.py")]
ref_db = subprocess.run(make + ["create", "--upto", UPTO], capture_output=True, text=True, check=True).stdout.split()[-1]
try:
    sys.path.insert(0, str(REL / "db" / "tests"))
    import test_profiles_session as h  # noqa: E402  (local cluster only)
    with psycopg.connect(h._dsn(ref_db)) as c:
        ref = fetch(c)
finally:
    subprocess.run(make + ["drop", ref_db], check=True)

env = neon_prod.load_env()
neon_prod.identify(env)
with neon_prod.connect(env) as c:
    c.autocommit = False
    c.execute("SET TRANSACTION READ ONLY")
    prod = fetch(c)
    c.rollback()

compared = sorted(set(ref) & set(prod))
missing = sorted(set(ref) - set(prod))
extra_public = sorted(s for s in set(prod) - set(ref) if not s.startswith("public."))
fields = ("definition", "security definer", "volatility", "proconfig", "execute grantees")
drift = {s: [fields[i] for i in range(5) if ref[s][i] != prod[s][i]] for s in compared}
drift = {s: d for s, d in drift.items() if d}
print(f"compared {len(compared)} functions (repository 0001..{UPTO} vs production)")
print(f"in repository but not production: {missing or 'none'}")
print(f"in production but not repository (app_private/cms/psu_meta): {extra_public or 'none'}")
print(f"drift: {drift or 'none'}")
for s in sorted(CHANGED):
    print(f"  0020 target {s}: present in both = {s in ref and s in prod}; identical = {s in compared and s not in drift}")
ok = not missing and not extra_public and not drift and CHANGED <= set(compared)
print("DRIFT CHECK PASS" if ok else "DRIFT CHECK FAIL")
sys.exit(0 if ok else 1)
