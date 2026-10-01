"""Post-apply check of migration 0010 on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0010_dev.py

Branch guard first, then one read-only session: cms.orders / cms.payment_anomalies (RLS on, no API-role
privilege), the order constraints, unique Razorpay ids, the immutability trigger, the unique order_id on
both entitlement tables, the 'order' audit target, every 0010 function's pinned search_path and exact
EXECUTE grants (create/attach/fail/payment_captured → psu_worker only; my_order → authenticated only;
helpers → nobody), and whether the rollback's refusal predicate is currently true. Exit 1 on any failure.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

CONSTRAINTS = {"order_exactly_one_pricing_plan", "order_open_has_razorpay_id", "order_verified_complete",
               "order_payment_only_when_verified", "orders_razorpay_order_id_key", "orders_razorpay_payment_id_key"}
WORKER = ["cms_create_order", "cms_attach_razorpay_order", "cms_fail_order", "cms_payment_captured"]
STUDENT = ["my_order"]
HELPERS = ["cms_orders_immutable", "cms_order_json", "cms_lock_own_order", "cms_grant_payment"]
REFUSE = """SELECT EXISTS (SELECT 1 FROM cms.orders) OR EXISTS (SELECT 1 FROM cms.payment_anomalies)
  OR EXISTS (SELECT 1 FROM cms.entitlements WHERE order_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM cms.mock_entitlements WHERE order_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM cms.audit WHERE target = 'order')"""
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
        one = lambda q, *p: c.execute(q, p or None).fetchone()[0]  # noqa: E731
        for t in ("orders", "payment_anomalies"):
            rls = one("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(%s)", f"cms.{t}")
            privs = [r for r in ("anonymous", "authenticated", "psu_worker")
                     if one("SELECT has_table_privilege(%s, %s, 'SELECT,INSERT,UPDATE,DELETE')", r, f"cms.{t}")]
            check(rls is True and not privs, f"table cms.{t}: RLS on, no API-role privilege", f"rls={rls} privs={privs}")
        cons = {r[0] for r in c.execute("SELECT conname FROM pg_constraint WHERE conrelid = 'cms.orders'::regclass").fetchall()}
        check(CONSTRAINTS <= cons, "order constraints + unique Razorpay ids", str(sorted(CONSTRAINTS - cons)))
        check(one("SELECT count(*) FROM pg_trigger WHERE tgrelid = 'cms.orders'::regclass AND tgname = 'orders_immutable'") == 1,
              "immutability trigger on cms.orders")
        for t in ("entitlements", "mock_entitlements"):
            check(one("""SELECT count(*) FROM pg_constraint WHERE conrelid = %s::regclass AND contype = 'u'
                         AND pg_get_constraintdef(oid) = 'UNIQUE (order_id)'""", f"cms.{t}") == 1, f"cms.{t}.order_id unique")
        check("'order'" in one("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'audit_target_check'"),
              "audit accepts 'order'")
        rows = c.execute("""
            SELECT n.nspname, p.proname, p.oid::regprocedure::text, p.proconfig,
                   has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                   has_function_privilege('authenticated', p.oid, 'EXECUTE'), has_function_privilege('psu_worker', p.oid, 'EXECUTE')
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'app_private' AND p.proname = ANY(%s)) OR (n.nspname = 'public' AND p.proname = ANY(%s))""",
            (WORKER + STUDENT + HELPERS, STUDENT)).fetchall()
        found = {(r[0], r[1]) for r in rows}
        expected = {("app_private", f) for f in WORKER + STUDENT + HELPERS} | {("public", f) for f in STUDENT}
        check(found == expected, f"all {len(expected)} 0010 functions present", str(sorted(expected - found)))
        for ns, name, sig, config, pub, anon, auth, worker in rows:
            pinned = "search_path=pg_catalog, pg_temp" in (config or [])
            want = (False, False, False, True) if name in WORKER else (False, False, True, False) if name in STUDENT else (False, False, False, False)
            check(pinned and (pub, anon, auth, worker) == want, f"{sig}: pinned search_path, grants {want}",
                  f"pinned={pinned} grants={(pub, anon, auth, worker)}")
        check(True, f"rollback would currently refuse: {one(REFUSE)}")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
