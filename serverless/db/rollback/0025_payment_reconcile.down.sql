-- Rollback of 0025: the two reconciliation lookups and the check-time table go. Orders, payments and entitlements are untouched.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_orders_to_reconcile(integer)') IS NULL THEN
        RAISE EXCEPTION '0025 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION app_private.cms_own_order_for_reconcile(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_orders_to_reconcile(integer);
DROP TABLE cms.order_reconcile_checks;

COMMIT;
