"""Post-apply check of migration 0011 on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0011_dev.py

Branch guard first, then one read-only session: 0011 is in the ledger with the file's digest; the three
replaced functions keep their exact signatures, return types, SECURITY DEFINER, volatility, pinned
search_path and EXECUTE grants (create_order/payment_captured → psu_worker only; my_courses →
authenticated only; nobody else), and carry the 0011 bodies (renewal audit keys, 'expiresAt');
cms_grant_payment (0010) is untouched; no orphan overloads. Exit 1 on any failure.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

# signature → (result, security definer, volatility, grants public/anonymous/authenticated/psu_worker, body markers)
EXPECTED = {
    "app_private.cms_create_order(uuid,uuid,uuid,text,uuid)": ("jsonb", True, "v", (False, False, False, True), []),
    "app_private.cms_payment_captured(text,text,bigint,text)": (
        "text", True, "v", (False, False, False, True), ["previousState", "oldExpiresAt", "newExpiresAt", "FOR UPDATE"]),
    "app_private.my_courses()": ("jsonb", True, "s", (False, False, True, False), ["expiresAt"]),
    "app_private.cms_grant_payment(cms.orders)": ("void", False, "v", (False, False, False, False), []),
}
NAMES = ["cms_create_order", "cms_payment_captured", "my_courses", "cms_grant_payment"]
failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def main():
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    digest = neon_dev.migration_digest(neon_dev.MIGRATIONS / "0011_renewal.sql")
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        ledger = neon_dev.applied_migrations(c)
        check(ledger.get("0011_renewal.sql") == digest, "0011 in the ledger with the file's digest")
        rows = c.execute("""
            SELECT p.oid::regprocedure::text, pg_get_function_result(p.oid), p.prosecdef, p.provolatile::text, p.proconfig,
                   has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                   has_function_privilege('authenticated', p.oid, 'EXECUTE'), has_function_privilege('psu_worker', p.oid, 'EXECUTE'),
                   pg_get_functiondef(p.oid)
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'app_private' AND p.proname = ANY(%s)""", (NAMES,)).fetchall()
        found = {r[0]: r for r in rows}
        check(set(found) == set(EXPECTED), f"exactly {len(EXPECTED)} functions, no orphan overloads",
              str(sorted(set(found) ^ set(EXPECTED))))
        for sig, (result, secdef, vol, grants, markers) in EXPECTED.items():
            r = found.get(sig)
            if r is None:
                continue
            pinned = "search_path=pg_catalog, pg_temp" in (r[4] or [])
            check((r[1], r[2], r[3]) == (result, secdef, vol) and pinned and tuple(r[5:9]) == grants,
                  f"{sig}: returns {result}, definer={secdef}, volatility={vol}, pinned search_path, grants {grants}",
                  f"got {(r[1], r[2], r[3])} pinned={pinned} grants={tuple(r[5:9])}")
            missing = [m for m in markers if m not in r[9]]
            check(not missing, f"{sig}: 0011 body", f"missing {missing}")
        check(c.execute("SELECT to_regprocedure('public.my_courses()') IS NOT NULL").fetchone()[0], "public.my_courses() wrapper present")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
