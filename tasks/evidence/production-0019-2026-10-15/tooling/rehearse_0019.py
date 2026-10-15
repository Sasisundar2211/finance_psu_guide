"""Rehearse migration 0019 (D44) on a restored copy of production (disposable container): the REAL neon_prod.py of the
release worktree applies 0019 and nothing else; then the rollback round trip is proven on the same copy.

    python rehearse_0019.py <dsn of the restored copy> <project id>

Modelled on rehearse_sm.py (RC7). Stubs only what cannot run on a copy (Neon identity proof, backup precondition, Data
API refresh; the typed prompt is answered with the exact production line). Exit 0 only if:
  - plan: applied 17, pending exactly 0019; migrate applies it; ledger verifies 18/18 by digest; re-plan pending 0;
  - every table keeps its row count (only psu_meta.applied_migrations +1; cms.audit unchanged);
  - the 3 new functions exist, list/detail are SECURITY DEFINER with a pinned search_path, psu_worker may EXECUTE
    list/detail only, anonymous/authenticated/PUBLIC may execute none, the helper has no grants;
  - cms.audit's target CHECK now admits 'student' and every existing audit row still satisfies it;
  - the helper evaluates over the REAL production neon_auth."user" rows ('all' count == user count) — aggregate
    counts only are printed, never a row;
  - rollback: 0019.down.sql + deleting the 0019 ledger row → functions gone, 'student' kept in the CHECK, plan shows
    exactly 0019 pending again; re-apply with the real tool → ledger 18/18 again.
"""
import contextlib
import io
import sys
from unittest import mock

import psycopg

SCRIPTS = r"D:/financepsuguide-0019-deploy/serverless/scripts"
sys.path.insert(0, SCRIPTS)
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
NEW = "0019_owner_student_details.sql"
DOWN = neon_prod.ROOT / "db" / "rollback" / "0019_owner_student_details.down.sql"
FUNCS = {
    "list": "app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)",
    "detail": "app_private.cms_student_detail(uuid,uuid,uuid,uuid)",
    "matches": 'app_private.cms_student_matches(neon_auth."user",text,text,date)',
}
COUNTS = """SELECT n.nspname||'.'||c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',
  n.nspname, c.relname), false, true, '')))[1]::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','psu_meta','neon_auth') ORDER BY 1"""
assert files[-1].name == NEW and len(files) == 18, [f.name for f in files][-3:]
assert DOWN.is_file(), DOWN


def run(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(env, *a)
    return out.getvalue()


def q(sql, *args):
    with psycopg.connect(dsn, autocommit=True) as c:
        return (c.execute(sql, args) if args else c.execute(sql)).fetchall()  # no params: keep format()'s %I literal


def exists(sig):
    return q("SELECT to_regprocedure(%s) IS NOT NULL", sig)[0][0]


def check_ok():
    return q("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'audit_target_check' "
             "AND conrelid = 'cms.audit'::regclass")[0][0]


def tool_apply():
    p = run(neon_prod.cmd_plan)
    assert "applied: 17; pending: 1" in p and f"+ {NEW}" in p, p
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    assert f"+ {NEW} applied" in out and "ledger verified: 18/18" in out, out
    ledger = dict(q("SELECT name, sha256 FROM psu_meta.applied_migrations"))
    assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
    assert "pending: 0" in run(neon_prod.cmd_plan)


stubs = [mock.patch.object(neon_prod, "identify", lambda e: ("restored-copy", {"id": "copy", "name": "production"})),
         mock.patch.object(neon_prod, "check_backup", lambda *a: None),
         mock.patch.object(neon_prod, "refresh", lambda *a: None),
         mock.patch.object(neon_prod, "connect", lambda e: psycopg.connect(dsn, autocommit=True)),
         mock.patch("builtins.input", lambda prompt="": f"APPLY 1 TO {project}")]

before = dict(q(COUNTS))
assert not any(exists(s) for s in FUNCS.values()), "0019 objects already present on the copy"
assert "'student'" not in check_ok()
with contextlib.ExitStack() as st:
    for s in stubs:
        st.enter_context(s)
    tool_apply()
print("   0019 (tool): plan applied 17 / pending 1; applied; ledger 18/18 by digest; re-plan pending 0")

after = dict(q(COUNTS))
diff = {t: (before.get(t), after.get(t)) for t in set(before) | set(after) if before.get(t) != after.get(t)}
expected = {"psu_meta.applied_migrations": (before["psu_meta.applied_migrations"],
                                            str(int(before["psu_meta.applied_migrations"]) + 1))}
assert diff == expected, diff
print(f"   row counts: {len(before)} tables unchanged except the ledger (+1); cms.audit {after['cms.audit']} -> unchanged")

meta = {k: q("SELECT p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') FROM pg_proc p "
             "WHERE p.oid = to_regprocedure(%s)", s)[0] for k, s in FUNCS.items()}
assert meta["list"][0] and meta["detail"][0], meta
assert all("search_path=pg_catalog, pg_temp" in m[1] for m in meta.values()), meta
grants = {(k, r): q("SELECT has_function_privilege(%s, %s, 'EXECUTE')", r, s)[0][0]
          for k, s in FUNCS.items() for r in ("psu_worker", "authenticated", "anonymous")}
public = {k: q("SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a "
               "WHERE p.oid = to_regprocedure(%s) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')", s)[0][0]
          for k, s in FUNCS.items()}
assert grants == {("list", "psu_worker"): True, ("detail", "psu_worker"): True, ("matches", "psu_worker"): False,
                  **{(k, r): False for k in FUNCS for r in ("authenticated", "anonymous")}}, grants
assert public == {k: False for k in FUNCS}, public
print("   functions: list/detail SECURITY DEFINER, search_path pinned; EXECUTE psu_worker = list+detail only; "
      "authenticated/anonymous/PUBLIC = none; helper ungranted")

assert "'student'" in check_ok()
bad = q("SELECT count(*) FROM cms.audit WHERE target NOT IN ('course','subject','chapter','asset','plan','entitlement',"
        "'image','practice','mock','mock_question','mock_plan','mock_entitlement','blog','order','announcement',"
        "'review','feedback','student')")[0][0]
assert bad == 0, bad
print("   cms.audit target CHECK admits 'student'; all existing audit rows satisfy it")

users = q('SELECT count(*) FROM neon_auth."user"')[0][0]
counts = {f: q('SELECT count(*) FROM neon_auth."user" u WHERE app_private.cms_student_matches(u, %s, NULL, '
               'app_private.analytics_today())', f)[0][0] for f in ("all", "verified", "today")}
assert counts["all"] == users and counts["verified"] <= users and counts["today"] <= users, (users, counts)
phone_col = q("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'neon_auth' "
              "AND table_name = 'user' AND column_name = 'phoneNumber')")[0][0]
print(f"   real production neon_auth.user shape: helper evaluates; all={counts['all']} (= users) "
      f"verified={counts['verified']} today={counts['today']}; phoneNumber column present: {phone_col}")

# Rollback round trip on the copy.
with psycopg.connect(dsn, autocommit=True) as c:
    c.execute(DOWN.read_text(encoding="utf-8"))
    c.execute("DELETE FROM psu_meta.applied_migrations WHERE name = %s", (NEW,))
assert not any(exists(s) for s in FUNCS.values()), "rollback left 0019 functions"
assert "'student'" in check_ok(), "rollback narrowed the audit CHECK"
assert dict(q(COUNTS)) == before, "rollback changed row counts"
with contextlib.ExitStack() as st:
    for s in stubs:
        st.enter_context(s)
    tool_apply()
assert all(exists(s) for s in FUNCS.values())
print("   rollback: down.sql + ledger row removed -> 3 functions gone, 'student' kept, row counts = pre-0019, "
      "plan pending exactly 0019; re-apply with the real tool -> ledger 18/18")
print("REHEARSAL PASS")
