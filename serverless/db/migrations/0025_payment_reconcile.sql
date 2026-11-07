-- 0025 — Reconcile captured payments that no webhook delivered (DECISIONS.md D59, amends D11.1; owner decision 2026-11-03, issue #29).
--
-- ADDITIVE ONLY. Two lookups for the Worker, and a table recording when each order was last checked. The grant itself is unchanged: the Worker reads the order's payment from
-- Razorpay's authenticated Payments API and passes it to app_private.cms_payment_captured (0010/0011), which locks the order and
-- checks status, amount and currency in one transaction, exactly as for a webhook. Nothing here grants anything.
--   cms_own_order_for_reconcile   the signed-in student's OWN order, only while it awaits payment, 15 s to 7 days old, and not
--                                 checked in the last 30 s (so a looping page cannot spend Razorpay's rate limit)
--   cms_orders_to_reconcile       orders awaiting payment for 10 minutes to 7 days, LEAST RECENTLY CHECKED first, at most 50, locked
--                                 with SKIP LOCKED so overlapping sweeps take different orders; Razorpay ids only
--   cms.order_reconcile_checks    when each order was last checked. cms.orders stays immutable (0010); nothing here can grant.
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

-- No foreign key to cms.orders: 0010's rollback drops that table on its own, and a check time for a vanished order is harmless.
CREATE TABLE cms.order_reconcile_checks (
    order_id   uuid PRIMARY KEY,
    checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cms.order_reconcile_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.order_reconcile_checks FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE FUNCTION app_private.cms_own_order_for_reconcile(p_user uuid, p_session uuid, p_nonce uuid, p_order uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER   -- records the check
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    rid text;
BEGIN
    -- Another student's order, an unknown id, a settled or failed order, one without a Razorpay id, one checked in the last 30 s:
    -- all answer NULL alike.
    SELECT o.razorpay_order_id INTO rid FROM cms.orders o
    WHERE o.id = p_order AND o.user_id = actor AND o.status = 'created' AND o.razorpay_order_id IS NOT NULL
      AND o.created_at < now() - interval '15 seconds' AND o.created_at > now() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM cms.order_reconcile_checks k WHERE k.order_id = o.id AND k.checked_at > now() - interval '30 seconds');
    IF rid IS NOT NULL THEN
        INSERT INTO cms.order_reconcile_checks AS k (order_id, checked_at) VALUES (p_order, now())
        ON CONFLICT (order_id) DO UPDATE SET checked_at = now()
        WHERE k.checked_at <= now() - interval '30 seconds';
        IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    RETURN rid;
END;
$$;

CREATE FUNCTION app_private.cms_orders_to_reconcile(p_limit integer)
RETURNS SETOF text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER   -- records the checks
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    picked uuid[];
BEGIN
    SELECT array_agg(id) INTO picked FROM (
        SELECT o.id FROM cms.orders o LEFT JOIN cms.order_reconcile_checks k ON k.order_id = o.id
        WHERE o.status = 'created' AND o.razorpay_order_id IS NOT NULL
          AND o.created_at < now() - interval '10 minutes' AND o.created_at > now() - interval '7 days'
        ORDER BY k.checked_at NULLS FIRST, o.created_at
        LIMIT least(greatest(coalesce(p_limit, 25), 1), 50)
        FOR UPDATE OF o SKIP LOCKED) q;
    IF picked IS NULL THEN RETURN; END IF;
    INSERT INTO cms.order_reconcile_checks AS k (order_id, checked_at) SELECT unnest(picked), now()
    ON CONFLICT (order_id) DO UPDATE SET checked_at = now();
    RETURN QUERY SELECT o.razorpay_order_id FROM cms.orders o WHERE o.id = ANY (picked) ORDER BY o.created_at;
END;
$$;

REVOKE ALL ON FUNCTION app_private.cms_own_order_for_reconcile(uuid, uuid, uuid, uuid), app_private.cms_orders_to_reconcile(integer)
    FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_own_order_for_reconcile(uuid, uuid, uuid, uuid), app_private.cms_orders_to_reconcile(integer)
    TO psu_worker;

COMMIT;
