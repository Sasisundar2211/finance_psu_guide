-- 0025 — Reconcile captured payments that no webhook delivered (DECISIONS.md D59, amends D11.1; owner decision 2026-11-03, issue #29).
--
-- ADDITIVE ONLY. Two read-only lookups for the Worker. The grant itself is unchanged: the Worker reads the order's payment from
-- Razorpay's authenticated Payments API and passes it to app_private.cms_payment_captured (0010/0011), which locks the order and
-- checks status, amount and currency in one transaction, exactly as for a webhook. Nothing here grants anything.
--   cms_own_order_for_reconcile   the signed-in student's OWN order, only while it is awaiting payment and at least 15 s old
--   cms_orders_to_reconcile       orders awaiting payment for 10 minutes to 7 days, oldest first, at most 50; Razorpay ids only
-- Rollback: db/rollback/0025_payment_reconcile.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_payment_captured(text, text, bigint, text)') IS NULL
       OR to_regprocedure('app_private.cms_mask_phone(text)') IS NULL THEN
        RAISE EXCEPTION '0025 requires 0011 (payment grant) and 0024';
    END IF;
END;
$$;

CREATE FUNCTION app_private.cms_own_order_for_reconcile(p_user uuid, p_session uuid, p_nonce uuid, p_order uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
BEGIN
    -- Another student's order, an unknown id, a settled or failed order, or one without a Razorpay id all answer NULL alike.
    RETURN (SELECT o.razorpay_order_id FROM cms.orders o
            WHERE o.id = p_order AND o.user_id = actor AND o.status = 'created' AND o.razorpay_order_id IS NOT NULL
              AND o.created_at < now() - interval '15 seconds');
END;
$$;

CREATE FUNCTION app_private.cms_orders_to_reconcile(p_limit integer)
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT o.razorpay_order_id FROM cms.orders o
    WHERE o.status = 'created' AND o.razorpay_order_id IS NOT NULL
      AND o.created_at < now() - interval '10 minutes' AND o.created_at > now() - interval '7 days'
    ORDER BY o.created_at
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 50)
$$;

REVOKE ALL ON FUNCTION app_private.cms_own_order_for_reconcile(uuid, uuid, uuid, uuid), app_private.cms_orders_to_reconcile(integer)
    FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_own_order_for_reconcile(uuid, uuid, uuid, uuid), app_private.cms_orders_to_reconcile(integer)
    TO psu_worker;

COMMIT;
