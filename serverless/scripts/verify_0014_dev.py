"""Post-apply check of migration 0014 (D35 per-number SMS send limits) on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0014_dev.py

Branch guard first, then one read-only session: 0012, 0013 and 0014 are in the ledger with their files'
digests; d32_sms_hit(bytea,integer,integer,integer) exists with result (allowed, retry_after), SECURITY
DEFINER, the pinned search_path, owner = the migration owner, EXECUTE for psu_worker only (no API role, not
PUBLIC); the 0012 function set is otherwise unchanged (ten d32_* functions in all); auth_throttle allows
bucket 'sms', has the sms_sent column restricted to 'sms' rows (≤ 50 entries), keeps RLS on with no policies
and no privilege for API/worker roles; zero shard-counter mismatches. The behavioural smoke (first send
allowed, immediate resend denied 60 s, down/up leaves every other table unchanged) ran on the restored copy
of real dev data in rehearse_restore.sh step 14 before the apply. Exit 1 on any failure.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

SMS = "d32_sms_hit(bytea,integer,integer,integer)"
D32_0012 = {"d32_hit(bytea,text,bytea,integer)", "d32_success(bytea,bytea)", "d32_reset_identity(text)",
            "d32_after_reset(bytea)", "d32_email_hit(bytea,text)", "d32_email_budget(text,integer,integer)",
            "d32_admit(bytea,text,smallint)", "d32_overflow(smallint)", "d32_prune(smallint)"}
ROLES = ["anonymous", "authenticated", "psu_worker"]
failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def main():
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        ledger = neon_dev.applied_migrations(c)
        for name in ("0012_d32_limiter.sql", "0013_mock_access_metadata.sql", "0014_d32_sms_limits.sql"):  # gitleaks:allow (a migration file name, not a secret)
            check(ledger.get(name) == neon_dev.migration_digest(neon_dev.MIGRATIONS / name), f"{name} in the ledger with the file's digest")
        owner = c.execute("SELECT current_user").fetchone()[0]
        rows = c.execute("""
            SELECT replace(p.oid::regprocedure::text, 'app_private.', ''), p.prosecdef, p.proconfig, r.rolname,
                   has_function_privilege('psu_worker', p.oid, 'EXECUTE'), has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                   has_function_privilege('authenticated', p.oid, 'EXECUTE'), has_function_privilege('public', p.oid, 'EXECUTE'),
                   pg_get_function_result(p.oid)
            FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
            WHERE p.pronamespace = 'app_private'::regnamespace AND p.proname LIKE 'd32\\_%'""").fetchall()
        found = {r[0]: r for r in rows}
        check(set(found) == D32_0012 | {SMS}, "exactly the ten d32_* functions (0012's nine + d32_sms_hit)", str(sorted(found)))
        r = found.get(SMS)
        check(r is not None, f"{SMS} exists")
        if r:
            check(r[1] is True, f"{SMS}: SECURITY DEFINER")
            check(r[2] == ["search_path=pg_catalog, pg_temp"], f"{SMS}: pinned search_path", str(r[2]))
            check(r[3] == owner, f"{SMS}: owned by {owner}", r[3])
            check(tuple(r[4:8]) == (True, False, False, False), f"{SMS}: EXECUTE psu_worker only", str(r[4:8]))
            check(r[8] == "TABLE(allowed boolean, retry_after integer)", f"{SMS}: returns (allowed, retry_after)", r[8])
        cons = {n: d for n, d in c.execute("""SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
                                              WHERE conrelid = 'app_private.auth_throttle'::regclass AND contype = 'c'""")}
        check("'sms'" in cons.get("auth_throttle_bucket_check", ""), "auth_throttle bucket check allows 'sms'", cons.get("auth_throttle_bucket_check"))
        only = cons.get("auth_throttle_sms_sent_only_sms", "")
        check("'sms'" in only and "50" in only, "sms_sent only on 'sms' rows, at most 50 entries", only)
        col = c.execute("""SELECT format_type(atttypid, atttypmod) FROM pg_attribute
                           WHERE attrelid = 'app_private.auth_throttle'::regclass AND attname = 'sms_sent' AND NOT attisdropped""").fetchone()
        check(col is not None and col[0] == "timestamp with time zone[]", "auth_throttle.sms_sent timestamptz[]", str(col))
        rel = "app_private.auth_throttle"
        check(c.execute("SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", (rel,)).fetchone()[0], f"{rel}: RLS on")
        check(c.execute("SELECT count(*) FROM pg_policy WHERE polrelid = %s::regclass", (rel,)).fetchone()[0] == 0, f"{rel}: no policies")
        leaks = [f"{role} {p}" for role in ROLES for p in ("SELECT", "INSERT", "UPDATE", "DELETE")
                 if c.execute("SELECT has_table_privilege(%s, %s, %s)", (role, rel, p)).fetchone()[0]]
        check(not leaks, f"{rel}: no privilege for API/worker roles", str(leaks))
        check(c.execute("SELECT count(*) FROM app_private.d32_reconcile WHERE rows <> actual").fetchone()[0] == 0,
              "reconciliation: every shard counter equals its stored rows")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
