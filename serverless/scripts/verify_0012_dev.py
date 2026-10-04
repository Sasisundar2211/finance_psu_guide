"""Post-apply check of migration 0012 (D32 limiter) on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0012_dev.py --snapshot <file>   # before the apply: cms.* row counts + digests
    python serverless/scripts/verify_0012_dev.py --compare <file>    # after the apply: full check + same data

Branch guard first, then one read-only session: 0012 is in the ledger with the file's digest and 0013 is
unchanged; exactly the nine d32_* functions exist with their exact signatures, SECURITY DEFINER only for the
five granted ones, the pinned search_path, owner = the migration owner, EXECUTE for psu_worker on exactly
those five and for no API role (d32_email_budget and the helpers have no grant); the four tables and the
reconcile view have RLS on (tables), no policies and no privilege for any API or worker role; 16 shard rows
with the 62500 cap (= 1,000,000) and zero counter mismatches; d32_reset_identity runs against the REAL
neon_auth.verification schema (an unknown token is NULL); every cms.* table has the same row count and
content digest as the snapshot (0012 changes no data). Exit 1 on any failure.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402
from verify_0013_dev import digests  # noqa: E402  (same cms.* digest)

GRANTED = {"d32_hit(bytea,text,bytea,integer)", "d32_success(bytea,bytea)", "d32_reset_identity(text)",
           "d32_after_reset(bytea)", "d32_email_hit(bytea,text)"}
INTERNAL = {"d32_email_budget(text,integer,integer)", "d32_admit(bytea,text,smallint)", "d32_overflow(smallint)",
            "d32_prune(smallint)"}
TABLES = ["auth_throttle", "auth_throttle_shard", "auth_device_epoch", "auth_email_budget"]
ROLES = ["anonymous", "authenticated", "psu_worker"]
failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--snapshot", type=Path)
    g.add_argument("--compare", type=Path)
    a = ap.parse_args()
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        if a.snapshot:
            text = digests(c)
            a.snapshot.write_text(text, encoding="utf-8")
            print(f"snapshot: {text.count(chr(10))} cms tables → {a.snapshot}")
            return 0
        ledger = neon_dev.applied_migrations(c)
        for name in ("0012_d32_limiter.sql", "0013_mock_access_metadata.sql"):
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
        check(set(found) == GRANTED | INTERNAL, "exactly the nine d32_* functions (six contract + three helpers)", str(sorted(found)))
        for sig, r in sorted(found.items()):
            granted = sig in GRANTED
            check(r[1] == granted, f"{sig}: SECURITY {'DEFINER' if granted else 'INVOKER'}")
            check(r[2] == ["search_path=pg_catalog, pg_temp"], f"{sig}: pinned search_path", str(r[2]))
            check(r[3] == owner, f"{sig}: owned by {owner}", r[3])
            check(tuple(r[4:8]) == (granted, False, False, False), f"{sig}: EXECUTE {'psu_worker only' if granted else 'none'}", str(r[4:8]))
        check(found.get("d32_hit(bytea,text,bytea,integer)", [None] * 9)[8] ==
              "TABLE(allowed boolean, retry_after integer, device_valid boolean)", "d32_hit returns (allowed, retry_after, device_valid)")
        for t in TABLES + ["d32_reconcile"]:
            rel = f"app_private.{t}"
            if t != "d32_reconcile":
                check(c.execute("SELECT relrowsecurity FROM pg_class WHERE oid = %s::regclass", (rel,)).fetchone()[0], f"{rel}: RLS on")
                check(c.execute("SELECT count(*) FROM pg_policy WHERE polrelid = %s::regclass", (rel,)).fetchone()[0] == 0, f"{rel}: no policies")
            leaks = [f"{role} {p}" for role in ROLES for p in ("SELECT", "INSERT", "UPDATE", "DELETE")
                     if c.execute("SELECT has_table_privilege(%s, %s, %s)", (role, rel, p)).fetchone()[0]]
            check(not leaks, f"{rel}: no privilege for API/worker roles", str(leaks))
        shards = c.execute("SELECT count(*), coalesce(sum(rows), 0) FROM app_private.auth_throttle_shard").fetchone()
        check(shards[0] == 16, "16 shard rows", str(shards))
        cap = [d for (d,) in c.execute("""SELECT pg_get_constraintdef(oid) FROM pg_constraint
                                         WHERE conrelid = 'app_private.auth_throttle_shard'::regclass AND contype = 'c'""")]
        check(any("62500" in d for d in cap), "shard cap 62500 × 16 = 1,000,000 logical rows", str(cap))
        check(c.execute("SELECT count(*) FROM app_private.d32_reconcile WHERE rows <> actual").fetchone()[0] == 0,
              "reconciliation: every shard counter equals its stored rows")
        check(c.execute("SELECT app_private.d32_reset_identity('verify-0012-unknown-token')").fetchone()[0] is None,
              "d32_reset_identity runs against the live neon_auth.verification schema (unknown token → NULL)")
        before = a.compare.read_text(encoding="utf-8")
        after = digests(c)
        check(after == before, f"cms.* row counts and content digests unchanged ({before.count(chr(10))} tables)",
              "data differs from the snapshot")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
