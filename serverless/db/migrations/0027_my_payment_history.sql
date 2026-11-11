-- 0027 — Student payment history (C08.19), read-only. Owner instruction 10 Nov 2026 ("Implement and test student payment history").
--
-- public.my_payments(): the signed-in student's OWN paid orders (status 'verified', i.e. granted by the verified webhook or
-- reconciliation), newest first, at most 100. Current session required (D20). Never grants or changes anything.
-- Unpaid, failed and abandoned checkouts are not payments and are not listed. The Razorpay order id stays server-side (as in
-- my_order); the payment id is the student's own reference, the same one Razorpay's receipt shows.
-- Numbered 0027: 0026 is reserved for D62 (phone OTP) on its own branch; the two are independent.
-- Rollback: db/rollback/0027_my_payment_history.down.sql (drops the two functions; no data is touched).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.my_order(uuid)') IS NULL THEN
        RAISE EXCEPTION 'migration 0010 not found; apply it first';
    END IF;
END $$;

CREATE FUNCTION app_private.my_payments()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(p ORDER BY p->>'paidAt' DESC), '[]'::jsonb)
      FROM (SELECT jsonb_build_object('orderId', o.id, 'targetType', o.target_type, 'targetId', coalesce(o.course_id, o.mock_id),
                       'title', o.product_title, 'validityDays', o.validity_days, 'amountPaise', o.amount_paise,
                       'currency', o.currency, 'paymentId', o.razorpay_payment_id, 'paidAt', o.verified_at) AS p
              FROM cms.orders o
             WHERE o.user_id = app_private.require_current_session() AND o.status = 'verified'
             ORDER BY o.verified_at DESC
             LIMIT 100) s
$$;

CREATE FUNCTION public.my_payments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_payments() $$;

REVOKE ALL ON FUNCTION app_private.my_payments(), public.my_payments() FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.my_payments(), public.my_payments() TO authenticated;

COMMIT;
