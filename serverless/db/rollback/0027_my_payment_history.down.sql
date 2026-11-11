-- Rollback of 0027: the two read-only payment-history functions go. Orders, payments and entitlements are untouched.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.my_payments()') IS NULL THEN
        RAISE EXCEPTION '0027 is not applied here; nothing to roll back';
    END IF;
END $$;

DROP FUNCTION public.my_payments();
DROP FUNCTION app_private.my_payments();

COMMIT;
