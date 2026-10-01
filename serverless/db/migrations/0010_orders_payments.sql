-- 0010 — Razorpay orders and the verified-webhook grant (P3, TEST MODE first)
--
-- REQ-PAY-01..03, REQ-CMS-07; docs/API.md §2 (canonical sequence) + §10.2; DATA_MODEL.md Order;
-- DECISIONS.md D10, D11.1, D12, D18.2, D18.4. Development slice for `phase9-development` ONLY.
--
-- Orders:
--   * the amount, currency (INR only), product, plan and validity are SNAPSHOT from the owner's
--     current, published, on-sale plan when the order is created, and never change afterwards
--     (trigger); a later price change never alters an existing order (REQ-CMS-07);
--   * life cycle: pending (local row, amount fixed) → created (Razorpay order id attached; checkout
--     may open) → verified (webhook grant). pending → failed when Razorpay order creation fails.
--     [Implementation choice, 2026-10-01 instruction: the local row is written before the Razorpay
--     call; DATA_MODEL.md's "razorpay_order_id NOT NULL" holds for every order checkout can open
--     (created/verified) — a pending/failed order has no Razorpay id and can never match a webhook.]
--   * orders are never deleted (financial record); no FK to the auth user (the record outlives it).
-- Grant (cms_payment_captured, called ONLY by the webhook Worker after HMAC + event + status):
--   one transaction; the order row is locked by razorpay_order_id FIRST; amount and currency are
--   compared with the stored snapshot; verified + same payment = duplicate (no write); verified +
--   other payment = payment_anomalies row, no grant; a payment id already used on another order =
--   anomaly, no grant; otherwise verified + exactly one course or mock entitlement (unique order_id).
-- Browser: never grants anything; reads its own order status (my_order) for the "confirming" screen.
--
-- Rollback: db/rollback/0010_orders_payments.down.sql (refuses once any order exists).

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.mock_price_plans') IS NULL THEN
        RAISE EXCEPTION 'migration 0009 not found; apply it first';
    END IF;
END $$;

CREATE TABLE cms.orders (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             uuid NOT NULL,                 -- no FK: the financial record outlives the account
    target_type         text NOT NULL CHECK (target_type IN ('course', 'mock_test')),
    course_id           uuid REFERENCES cms.courses (id) ON DELETE RESTRICT,
    course_plan_id      uuid REFERENCES cms.price_plans (id) ON DELETE RESTRICT,
    mock_id             uuid REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    mock_plan_id        uuid REFERENCES cms.mock_price_plans (id) ON DELETE RESTRICT,
    product_title       text NOT NULL CHECK (length(product_title) BETWEEN 1 AND 160),
    validity_days       integer NOT NULL CHECK (validity_days BETWEEN 1 AND 3650),
    amount_paise        integer NOT NULL CHECK (amount_paise BETWEEN 100 AND 10000000),
    currency            text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
    status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'created', 'verified', 'failed')),
    razorpay_order_id   text UNIQUE CHECK (razorpay_order_id ~ '^order_[A-Za-z0-9]{1,40}$'),
    razorpay_payment_id text UNIQUE CHECK (razorpay_payment_id ~ '^pay_[A-Za-z0-9]{1,40}$'),
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    verified_at         timestamptz,
    failed_at           timestamptz,
    CONSTRAINT order_exactly_one_pricing_plan CHECK (
        (target_type = 'course' AND course_id IS NOT NULL AND course_plan_id IS NOT NULL AND mock_id IS NULL AND mock_plan_id IS NULL)
        OR (target_type = 'mock_test' AND mock_id IS NOT NULL AND mock_plan_id IS NOT NULL AND course_id IS NULL AND course_plan_id IS NULL)),
    CONSTRAINT order_open_has_razorpay_id CHECK (status IN ('pending', 'failed') OR razorpay_order_id IS NOT NULL),
    CONSTRAINT order_verified_complete CHECK (status <> 'verified' OR (razorpay_payment_id IS NOT NULL AND verified_at IS NOT NULL)),
    CONSTRAINT order_payment_only_when_verified CHECK (razorpay_payment_id IS NULL OR status = 'verified')
);
CREATE INDEX orders_by_user ON cms.orders (user_id, created_at);

CREATE TABLE cms.payment_anomalies (
    id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id            uuid NOT NULL REFERENCES cms.orders (id) ON DELETE RESTRICT,
    kind                text NOT NULL CHECK (kind IN ('conflicting_payment', 'payment_reused')),
    razorpay_order_id   text NOT NULL,
    payment_id          text NOT NULL CHECK (length(payment_id) <= 64),
    existing_payment_id text,
    amount_paise        bigint,
    currency            text CHECK (length(currency) <= 8),
    at                  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_anomalies_by_order ON cms.payment_anomalies (order_id);

ALTER TABLE cms.entitlements ADD COLUMN order_id uuid UNIQUE REFERENCES cms.orders (id) ON DELETE RESTRICT;
ALTER TABLE cms.mock_entitlements ADD COLUMN order_id uuid UNIQUE REFERENCES cms.orders (id) ON DELETE RESTRICT;

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order'));

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['orders', 'payment_anomalies'] LOOP
        EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON TABLE cms.%I FROM PUBLIC, anonymous, authenticated, psu_worker', t);
    END LOOP;
END $$;

-- The snapshot never changes; ids are set once; status only moves forward; no deletes.
CREATE FUNCTION app_private.cms_orders_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'ORDER_IMMUTABLE' USING ERRCODE = 'PSU09';
    END IF;
    IF (NEW.id, NEW.user_id, NEW.target_type, NEW.course_id, NEW.course_plan_id, NEW.mock_id, NEW.mock_plan_id,
        NEW.product_title, NEW.validity_days, NEW.amount_paise, NEW.currency, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.user_id, OLD.target_type, OLD.course_id, OLD.course_plan_id, OLD.mock_id, OLD.mock_plan_id,
        OLD.product_title, OLD.validity_days, OLD.amount_paise, OLD.currency, OLD.created_at)
       OR (OLD.razorpay_order_id IS NOT NULL AND NEW.razorpay_order_id IS DISTINCT FROM OLD.razorpay_order_id)
       OR (OLD.razorpay_payment_id IS NOT NULL AND NEW.razorpay_payment_id IS DISTINCT FROM OLD.razorpay_payment_id)
       OR (NEW.status IS DISTINCT FROM OLD.status AND (OLD.status, NEW.status) NOT IN
           (('pending', 'created'), ('pending', 'failed'), ('created', 'verified'))) THEN
        RAISE EXCEPTION 'ORDER_IMMUTABLE' USING ERRCODE = 'PSU09';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER orders_immutable BEFORE UPDATE OR DELETE ON cms.orders
    FOR EACH ROW EXECUTE FUNCTION app_private.cms_orders_immutable();

CREATE FUNCTION app_private.cms_order_json(o cms.orders)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('orderId', o.id, 'status', o.status, 'targetType', o.target_type,
        'targetId', coalesce(o.course_id, o.mock_id), 'title', o.product_title, 'validityDays', o.validity_days,
        'amountPaise', o.amount_paise, 'currency', o.currency, 'razorpayOrderId', o.razorpay_order_id,
        'createdAt', o.created_at, 'verifiedAt', o.verified_at)
$$;

-- ---------------------------------------------------------------------------
-- Create-order Worker (student proof; current session) — never grants anything
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_create_order(p_user uuid, p_session uuid, p_nonce uuid, p_target text, p_plan uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    pr record;
    o cms.orders;
BEGIN
    IF p_target IS NULL OR p_target NOT IN ('course', 'mock_test') THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF (SELECT count(*) FROM cms.orders WHERE user_id = actor AND created_at > now() - interval '1 hour') >= 10 THEN
        RAISE EXCEPTION 'TOO_MANY_ORDERS' USING ERRCODE = 'PSU09';   -- API.md §10.2 step 7 (shared quotas)
    END IF;
    IF p_target = 'course' THEN
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, c.id AS product_id,
               c.title, c.status = 'published' AS published
          INTO pr
          FROM cms.price_plans p JOIN cms.courses c ON c.id = p.course_id WHERE p.id = p_plan;
    ELSE
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, m.id AS product_id,
               m.title, m.status = 'published' AS published
          INTO pr
          FROM cms.mock_price_plans p JOIN cms.mock_tests m ON m.id = p.mock_id WHERE p.id = p_plan;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF NOT pr.published OR NOT pr.on_sale OR pr.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'NOT_PURCHASABLE' USING ERRCODE = 'PSU09';
    END IF;
    -- Resolved implementation choice: an active entitlement is not bought twice (renewal before
    -- expiry would need a client decision). A grant that appears later is extended by the webhook.
    IF (p_target = 'course' AND EXISTS (SELECT 1 FROM cms.entitlements e WHERE e.user_id = actor AND e.course_id = pr.product_id
                                        AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())))
       OR (p_target = 'mock_test' AND app_private.cms_can_take_mock(actor, pr.product_id)) THEN
        RAISE EXCEPTION 'ALREADY_ENTITLED' USING ERRCODE = 'PSU09';
    END IF;
    INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, mock_id, mock_plan_id,
                            product_title, validity_days, amount_paise, currency)
    VALUES (actor, p_target,
            CASE WHEN p_target = 'course' THEN pr.product_id END, CASE WHEN p_target = 'course' THEN pr.plan_id END,
            CASE WHEN p_target = 'mock_test' THEN pr.product_id END, CASE WHEN p_target = 'mock_test' THEN pr.plan_id END,
            left(pr.title, 160), pr.validity_days, pr.price_paise, 'INR')
    RETURNING * INTO o;
    RETURN app_private.cms_order_json(o);
END;
$$;

CREATE FUNCTION app_private.cms_lock_own_order(p_actor uuid, p_order uuid)
RETURNS cms.orders
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE o cms.orders;
BEGIN
    SELECT * INTO o FROM cms.orders WHERE id = p_order AND user_id = p_actor FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
    END IF;
    RETURN o;
END;
$$;

CREATE FUNCTION app_private.cms_attach_razorpay_order(p_user uuid, p_session uuid, p_nonce uuid, p_order uuid, p_razorpay_order text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    o cms.orders := app_private.cms_lock_own_order(actor, p_order);
BEGIN
    IF o.status <> 'pending' THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.orders SET razorpay_order_id = p_razorpay_order, status = 'created', updated_at = now()
     WHERE id = p_order RETURNING * INTO o;
    RETURN app_private.cms_order_json(o);
END;
$$;

CREATE FUNCTION app_private.cms_fail_order(p_user uuid, p_session uuid, p_nonce uuid, p_order uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    o cms.orders := app_private.cms_lock_own_order(actor, p_order);
BEGIN
    IF o.status <> 'pending' THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.orders SET status = 'failed', failed_at = now(), updated_at = now() WHERE id = p_order RETURNING * INTO o;
    RETURN app_private.cms_order_json(o);
END;
$$;

-- ---------------------------------------------------------------------------
-- The ONE grant path: the webhook Worker, after HMAC + payment.captured + status captured
-- ---------------------------------------------------------------------------
-- Course or mock entitlement for a verified order (caller holds the order lock). Exactly one row per
-- order (unique order_id). A concurrent/earlier active grant is extended, an expired or revoked one
-- is reactivated with a fresh validity; an unlimited active grant stays unlimited.
CREATE FUNCTION app_private.cms_grant_payment(o cms.orders)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    span interval := make_interval(days => o.validity_days);
    why text := 'Razorpay payment ' || o.razorpay_payment_id;
BEGIN
    IF o.target_type = 'course' THEN
        INSERT INTO cms.entitlements AS e (user_id, course_id, source, granted_at, expires_at, reason, updated_at, order_id)
        VALUES (o.user_id, o.course_id, 'payment', now(), now() + span, why, now(), o.id)
        ON CONFLICT (user_id, course_id) DO UPDATE SET
            source = 'payment', granted_at = now(), reason = why, updated_at = now(), order_id = o.id,
            expires_at = CASE WHEN e.revoked_at IS NULL AND e.expires_at IS NULL THEN NULL
                              WHEN e.revoked_at IS NULL AND e.expires_at > now() THEN e.expires_at + span
                              ELSE now() + span END,
            revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL;
    ELSE
        INSERT INTO cms.mock_entitlements AS e (user_id, mock_id, source, granted_at, expires_at, reason, updated_at, order_id)
        VALUES (o.user_id, o.mock_id, 'payment', now(), now() + span, why, now(), o.id)
        ON CONFLICT (user_id, mock_id) DO UPDATE SET
            source = 'payment', granted_at = now(), reason = why, updated_at = now(), order_id = o.id,
            expires_at = CASE WHEN e.revoked_at IS NULL AND e.expires_at IS NULL THEN NULL
                              WHEN e.revoked_at IS NULL AND e.expires_at > now() THEN e.expires_at + span
                              ELSE now() + span END,
            revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL;
    END IF;
END;
$$;

-- → 'granted' | 'duplicate' | 'anomaly' | 'unknown_order' | 'mismatch' (lib/razorpay-webhook.js).
CREATE FUNCTION app_private.cms_payment_captured(p_razorpay_order text, p_payment text, p_amount bigint, p_currency text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE o cms.orders;
BEGIN
    SELECT * INTO o FROM cms.orders WHERE razorpay_order_id = p_razorpay_order FOR UPDATE;   -- lock first
    IF NOT FOUND OR o.status NOT IN ('created', 'verified') THEN
        RETURN 'unknown_order';
    END IF;
    IF p_amount IS DISTINCT FROM o.amount_paise::bigint OR p_currency IS DISTINCT FROM o.currency
       OR p_payment IS NULL OR p_payment !~ '^pay_[A-Za-z0-9]{1,40}$' THEN
        RETURN 'mismatch';
    END IF;
    IF o.status = 'verified' THEN
        IF o.razorpay_payment_id = p_payment THEN
            RETURN 'duplicate';   -- routine retry: nothing written
        END IF;
        INSERT INTO cms.payment_anomalies (order_id, kind, razorpay_order_id, payment_id, existing_payment_id, amount_paise, currency)
        VALUES (o.id, 'conflicting_payment', p_razorpay_order, p_payment, o.razorpay_payment_id, p_amount, p_currency);
        RETURN 'anomaly';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders WHERE razorpay_payment_id = p_payment) THEN
        INSERT INTO cms.payment_anomalies (order_id, kind, razorpay_order_id, payment_id, amount_paise, currency)
        VALUES (o.id, 'payment_reused', p_razorpay_order, p_payment, p_amount, p_currency);
        RETURN 'anomaly';
    END IF;
    -- Guarded transition (defence in depth next to the row lock): only a still-unverified order moves.
    UPDATE cms.orders SET status = 'verified', razorpay_payment_id = p_payment, verified_at = now(), updated_at = now()
     WHERE id = o.id AND status = 'created' RETURNING * INTO o;
    IF NOT FOUND THEN
        RETURN 'duplicate';
    END IF;
    PERFORM app_private.cms_grant_payment(o);
    PERFORM app_private.cms_audit(o.user_id, 'payment', 'order', o.id, jsonb_build_object(
        'target', o.target_type, 'product', coalesce(o.course_id, o.mock_id), 'paise', o.amount_paise,
        'razorpayOrder', o.razorpay_order_id, 'payment', o.razorpay_payment_id));
    RETURN 'granted';
END;
$$;

-- ---------------------------------------------------------------------------
-- Student (Data API): read one's own order status. Never grants anything.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.my_order(p_order uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    o cms.orders;
BEGIN
    SELECT * INTO o FROM cms.orders WHERE id = p_order AND user_id = uid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
    END IF;
    RETURN app_private.cms_order_json(o) - 'razorpayOrderId';
END;
$$;

CREATE FUNCTION public.my_order(p_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_order(p_order) $$;

REVOKE ALL ON FUNCTION
    app_private.cms_orders_immutable(), app_private.cms_order_json(cms.orders),
    app_private.cms_create_order(uuid, uuid, uuid, text, uuid), app_private.cms_lock_own_order(uuid, uuid),
    app_private.cms_attach_razorpay_order(uuid, uuid, uuid, uuid, text), app_private.cms_fail_order(uuid, uuid, uuid, uuid),
    app_private.cms_grant_payment(cms.orders), app_private.cms_payment_captured(text, text, bigint, text),
    app_private.my_order(uuid), public.my_order(uuid)
FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.cms_create_order(uuid, uuid, uuid, text, uuid),
    app_private.cms_attach_razorpay_order(uuid, uuid, uuid, uuid, text),
    app_private.cms_fail_order(uuid, uuid, uuid, uuid),
    app_private.cms_payment_captured(text, text, bigint, text)
TO psu_worker;
GRANT EXECUTE ON FUNCTION app_private.my_order(uuid), public.my_order(uuid) TO authenticated;

COMMIT;
