"""READ-ONLY post-migration verification of production after migration 0019 (D44). OPERATOR-RUN.

    python verify_prod_post_migrate_0019.py snap <before.json>     # BEFORE `neon_prod.py migrate`
    python verify_prod_post_migrate_0019.py verify <before.json>   # AFTER it

Same conventions as verify_prod_post_migrate_sm.py (RC7): the release worktree's neon_prod.py proves the target
(identify: pinned project + direct endpoint + default `production` branch, never development) and opens the
connection; the session is READ ONLY (server-enforced); only PASS/FAIL lines are printed, never a secret or a row.

`snap` records, per table, row count + content digest, and the functions each API role may execute.
`verify` checks:
  - production project/endpoint (identify) and a READ ONLY session;
  - the ledger: one row per release migration file, every digest equal to the file, 0019 exactly once with the
    pinned digest below;
  - the 3 functions exist; list/detail are SECURITY DEFINER; all 3 pin search_path = pg_catalog, pg_temp;
  - psu_worker may execute list + detail and NOT the helper; its executable set is the snapshot's + exactly those 2;
  - authenticated / anonymous / PUBLIC may execute none of the 3, and their executable sets are unchanged;
  - cms.audit's target CHECK admits exactly the 18 expected targets (the 17 earlier ones + 'student');
  - existing records unchanged: every table's count and content digest equal to the snapshot, except the ledger
    (+1). Auth/session housekeeping tables that live sign-ins change are reported (INFO), not failed.
"""
import json
import sys
from pathlib import Path

RC = Path(r"D:/financepsuguide-0019-deploy/serverless")
sys.path.insert(0, str(RC / "scripts"))
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

NEW = "0019_owner_student_details.sql"
NEW_SHA256 = "a3a61b7efd534de1438247d8d0405aa2b86ff59c93dbf28331c5c0665a63f3b7"  # release 04b1a8a
LIST = "app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)"
DETAIL = "app_private.cms_student_detail(uuid,uuid,uuid,uuid)"
HELPER = 'app_private.cms_student_matches(neon_auth."user",text,text,date)'
TARGETS = {"course", "subject", "chapter", "asset", "plan", "entitlement", "image", "practice", "mock", "mock_question",
           "mock_plan", "mock_entitlement", "blog", "order", "announcement", "review", "feedback", "student"}
ROLES = ("psu_worker", "authenticated", "anonymous")
LEDGER = "psu_meta.applied_migrations"
# Changed by ordinary sign-ins/sign-ups while the operator works; reported, never a failure.
VOLATILE = {"neon_auth.session", "neon_auth.verification", "neon_auth.user", "neon_auth.account", "public.profiles",
            "app_private.superseded_nonces", "app_private.auth_throttle", "app_private.auth_throttle_shard",
            "app_private.auth_email_budget", "app_private.auth_device_epoch", "cms.analytics_active_users"}
TABLES = """SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY 1"""
EXECUTABLE = """SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public','app_private','cms') AND has_function_privilege(%s, p.oid, 'EXECUTE') ORDER BY 1"""


def open_readonly():
    env = neon_prod.load_env()
    neon_prod.identify(env)  # refuses anything but the pinned production project/endpoint/default branch
    c = neon_prod.connect(env)
    c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
    return c


def state(c):
    return {"tables": {t: [n, h] for t, n, h in c.execute(TABLES).fetchall()},
            "executable": {r: [s for (s,) in c.execute(EXECUTABLE, (r,)).fetchall()] for r in ROLES}}


def snap(path):
    with open_readonly() as c:
        s = state(c)
    Path(path).write_text(json.dumps(s, indent=1, sort_keys=True), encoding="utf-8")
    print(f"snapshot: {len(s['tables'])} tables, executable sets for {', '.join(ROLES)} -> {path}")
    return 0


def verify(path):
    before = json.loads(Path(path).read_text(encoding="utf-8"))
    ok = True

    def check(cond, label, detail=""):
        nonlocal ok
        ok &= bool(cond)
        print(("PASS " if cond else "FAIL ") + label + (f" — {detail}" if detail and not cond else ""))

    with open_readonly() as c:
        check(c.execute("SELECT current_setting('transaction_read_only')").fetchone()[0] == "on", "session is READ ONLY")
        rows = c.execute(f"SELECT name, sha256 FROM {LEDGER}").fetchall()
        files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
        want = {f.name: neon_dev.migration_digest(f) for f in files}
        check(files[-1].name == NEW and want[NEW] == NEW_SHA256, "release files end with 0019 at the pinned digest")
        check(len(rows) == len(files), f"ledger has one row per migration file ({len(files)})", f"{len(rows)} rows")
        ledger = dict(rows)
        bad = sorted(k for k in set(want) | set(ledger) if want.get(k) != ledger.get(k))
        check(not bad, "every ledger digest equals the release file digest", ", ".join(bad))
        check([r[0] for r in rows].count(NEW) == 1 and ledger.get(NEW) == NEW_SHA256,
              f"0019 recorded exactly once with sha256 {NEW_SHA256[:12]}")

        meta = {sig: c.execute("SELECT p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') FROM pg_proc p "
                               "WHERE p.oid = to_regprocedure(%s)", (sig,)).fetchone() for sig in (LIST, DETAIL, HELPER)}
        check(all(m is not None for m in meta.values()), "the 3 functions exist",
              ", ".join(s for s, m in meta.items() if m is None))
        if all(m is not None for m in meta.values()):
            check(meta[LIST][0] and meta[DETAIL][0], "list and detail are SECURITY DEFINER")
            check(all("search_path=pg_catalog, pg_temp" in m[1] for m in meta.values()), "all 3 pin search_path")
            ex = lambda role, sig: c.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')", (role, sig)).fetchone()[0]
            check(ex("psu_worker", LIST) and ex("psu_worker", DETAIL) and not ex("psu_worker", HELPER),
                  "psu_worker may execute list + detail, not the helper")
            denied = [f"{r}:{s.split('(')[0]}" for r in ("authenticated", "anonymous") for s in (LIST, DETAIL, HELPER) if ex(r, s)]
            check(not denied, "authenticated and anonymous may execute none of the 3", ", ".join(denied))
            public = [s.split("(")[0] for s in (LIST, DETAIL, HELPER) if c.execute(
                "SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a "
                "WHERE p.oid = to_regprocedure(%s) AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')", (s,)).fetchone()[0]]
            check(not public, "PUBLIC may execute none of the 3", ", ".join(public))

        cdef = c.execute("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                         "WHERE conname = 'audit_target_check' AND conrelid = 'cms.audit'::regclass").fetchone()
        got = set(cdef[0].split("ARRAY[", 1)[1].split("]", 1)[0].replace("::text", "").replace("'", "").replace(" ", "")
                  .split(",")) if cdef and "ARRAY[" in cdef[0] else set()
        check(got == TARGETS, "cms.audit target CHECK admits exactly the 18 expected targets (incl. 'student')",
              f"missing {sorted(TARGETS - got)}, extra {sorted(got - TARGETS)}")

        after = state(c)

    added = {LIST, DETAIL}
    for role in ROLES:
        b, a = set(before["executable"][role]), set(after["executable"][role])
        expect = b | added if role == "psu_worker" else b
        check(a == expect, f"{role}: executable functions = snapshot{' + list/detail' if role == 'psu_worker' else ''}",
              f"unexpected {sorted(a - expect)[:5]}, lost {sorted(expect - a)[:5]}")

    bt, at = before["tables"], after["tables"]
    check(set(bt) == set(at), f"same {len(bt)} tables as the snapshot", f"{sorted(set(bt) ^ set(at))}")
    changed = sorted(t for t in set(bt) & set(at) if bt[t] != at[t] and t != LEDGER)
    hard = [t for t in changed if t not in VOLATILE]
    check(not hard, "existing records unchanged (count + content digest) outside auth/session housekeeping",
          ", ".join(f"{t} {bt[t][0]}->{at[t][0]}" for t in hard))
    if LEDGER in bt and LEDGER in at:
        check(int(at[LEDGER][0]) == int(bt[LEDGER][0]) + 1, "ledger grew by exactly 1 row",
              f"{bt[LEDGER][0]} -> {at[LEDGER][0]}")
    for t in sorted(set(changed) & VOLATILE):
        print(f"INFO {t} changed during the window ({bt[t][0]} -> {at[t][0]} rows): sign-in housekeeping, not 0019")
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


def main(argv):
    if len(argv) != 3 or argv[1] not in ("snap", "verify"):
        print(__doc__.split("\n\n")[1])
        return 2
    return snap(argv[2]) if argv[1] == "snap" else verify(argv[2])


if __name__ == "__main__":
    sys.exit(main(sys.argv))
