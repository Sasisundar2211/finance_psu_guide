-- 0035 — Granular Free/Paid pricing and single-item Razorpay checkout (DECISIONS.md D86; client requirements 2026-12-05 Part 2).
--
-- Free or Paid is set on each level independently:
--   Course / Bundle   existing: cms.courses.free_for_registered (0023/0032) and cms.price_plans (0008/0015)
--   Subject, Chapter  NEW: free_for_registered here, and one live cms.item_prices row when Paid
--   Document / Paper  existing access_policy (public / authenticated-free = Free, entitled = Paid) + NEW cms.item_prices
--   Mock test         NEW: cms.mock_tests.free_for_registered; Paid is the existing cms.mock_price_plans (0009)
--
-- Access rule (D86-2): a signed-in student opens an item when ANY holds: it is Free; they bought it; a parent Subject or
-- Chapter is Free or bought; or they hold an active course/bundle entitlement that includes it (unchanged 0020 rule).
--
-- Payments keep every 0010/0011/0033 invariant: the browser names only a price id; cms_create_order reads amount and
-- validity from Postgres; cms_payment_captured locks the order FOR UPDATE first and grants once (unique (user, target)).
-- Item orders get no foreign keys, like 0033's orders: the financial record outlives the product.
-- Defaults change nothing: every new flag is false and no price exists, so existing access is identical (test_0035).

DO $$
BEGIN
    IF to_regclass('cms.paper_subjects') IS NULL THEN
        RAISE EXCEPTION '0035 requires 0034';
    END IF;
END $$;

-- 1. Free flags ---------------------------------------------------------------------------------------------------------
ALTER TABLE cms.subjects   ADD COLUMN free_for_registered boolean NOT NULL DEFAULT false;
ALTER TABLE cms.chapters   ADD COLUMN free_for_registered boolean NOT NULL DEFAULT false;
ALTER TABLE cms.mock_tests ADD COLUMN free_for_registered boolean NOT NULL DEFAULT false;

-- 2. Item prices: at most one live price per subject, chapter or document ------------------------------------------------
CREATE TABLE cms.item_prices (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id    uuid REFERENCES cms.subjects (id) ON DELETE CASCADE,
    chapter_id    uuid REFERENCES cms.chapters (id) ON DELETE CASCADE,
    asset_id      uuid REFERENCES cms.assets (id) ON DELETE CASCADE,
    target_id     uuid GENERATED ALWAYS AS (coalesce(subject_id, chapter_id, asset_id)) STORED,
    item_kind     text GENERATED ALWAYS AS (CASE WHEN subject_id IS NOT NULL THEN 'subject'
                                                 WHEN chapter_id IS NOT NULL THEN 'chapter' ELSE 'asset' END) STORED,
    validity_days integer NOT NULL CHECK (validity_days BETWEEN 1 AND 3650),
    price_paise   integer NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000),   -- ₹1 .. ₹1,00,000, as 0008
    on_sale       boolean NOT NULL DEFAULT true,
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    archived_at   timestamptz,
    CONSTRAINT item_price_one_target CHECK (num_nonnulls(subject_id, chapter_id, asset_id) = 1)
);
CREATE UNIQUE INDEX item_prices_one_live ON cms.item_prices (target_id) WHERE archived_at IS NULL;

-- 3. Item entitlements: one row per (student, item); RESTRICT so a paid grant is never dropped silently -------------------
CREATE TABLE cms.item_entitlements (
    user_id    uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    subject_id uuid REFERENCES cms.subjects (id) ON DELETE RESTRICT,
    chapter_id uuid REFERENCES cms.chapters (id) ON DELETE RESTRICT,
    asset_id   uuid REFERENCES cms.assets (id) ON DELETE RESTRICT,
    target_id  uuid GENERATED ALWAYS AS (coalesce(subject_id, chapter_id, asset_id)) STORED,
    order_id   uuid NOT NULL,
    reason     text NOT NULL,
    granted_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT item_entitlement_one_target CHECK (num_nonnulls(subject_id, chapter_id, asset_id) = 1)
);
CREATE UNIQUE INDEX item_entitlements_one_per_item ON cms.item_entitlements (user_id, target_id);
CREATE INDEX item_entitlements_by_target ON cms.item_entitlements (target_id);

ALTER TABLE cms.item_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms.item_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.item_prices, cms.item_entitlements FROM PUBLIC, anonymous, authenticated;

-- 4. Orders: a third target type, 'item' --------------------------------------------------------------------------------
ALTER TABLE cms.orders ADD COLUMN item_kind text CHECK (item_kind IN ('subject', 'chapter', 'asset')),
                       ADD COLUMN item_id uuid,
                       ADD COLUMN item_plan_id uuid;
ALTER TABLE cms.orders DROP CONSTRAINT orders_target_type_check,
                       ADD CONSTRAINT orders_target_type_check CHECK (target_type IN ('course', 'mock_test', 'item'));
ALTER TABLE cms.orders DROP CONSTRAINT order_exactly_one_pricing_plan,
                       ADD CONSTRAINT order_exactly_one_pricing_plan CHECK (
        (target_type = 'course' AND course_id IS NOT NULL AND course_plan_id IS NOT NULL AND mock_id IS NULL AND mock_plan_id IS NULL
            AND item_kind IS NULL AND item_id IS NULL AND item_plan_id IS NULL)
        OR (target_type = 'mock_test' AND mock_id IS NOT NULL AND mock_plan_id IS NOT NULL AND course_id IS NULL AND course_plan_id IS NULL
            AND item_kind IS NULL AND item_id IS NULL AND item_plan_id IS NULL)
        OR (target_type = 'item' AND item_kind IS NOT NULL AND item_id IS NOT NULL AND item_plan_id IS NOT NULL
            AND course_id IS NULL AND course_plan_id IS NULL AND mock_id IS NULL AND mock_plan_id IS NULL));

-- The 0010 trigger with the three item columns added to the frozen snapshot.
CREATE OR REPLACE FUNCTION app_private.cms_orders_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'ORDER_IMMUTABLE' USING ERRCODE = 'PSU09';
    END IF;
    IF (NEW.id, NEW.user_id, NEW.target_type, NEW.course_id, NEW.course_plan_id, NEW.mock_id, NEW.mock_plan_id,
        NEW.item_kind, NEW.item_id, NEW.item_plan_id,
        NEW.product_title, NEW.validity_days, NEW.amount_paise, NEW.currency, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.user_id, OLD.target_type, OLD.course_id, OLD.course_plan_id, OLD.mock_id, OLD.mock_plan_id,
        OLD.item_kind, OLD.item_id, OLD.item_plan_id,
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

-- itemKind only on item orders, so course and mock-test orders keep their exact 0010 JSON.
CREATE OR REPLACE FUNCTION app_private.cms_order_json(o cms.orders)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('orderId', o.id, 'status', o.status, 'targetType', o.target_type,
        'targetId', coalesce(o.course_id, o.mock_id, o.item_id), 'title', o.product_title, 'validityDays', o.validity_days,
        'amountPaise', o.amount_paise, 'currency', o.currency, 'razorpayOrderId', o.razorpay_order_id,
        'createdAt', o.created_at, 'verifiedAt', o.verified_at)
        || CASE WHEN o.item_kind IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('itemKind', o.item_kind) END
$$;

-- 5. Access helpers -----------------------------------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_item_grant_active(p_actor uuid, p_target uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL AND p_target IS NOT NULL AND EXISTS (
        SELECT 1 FROM cms.item_entitlements e WHERE e.user_id = p_actor AND e.target_id = p_target AND e.expires_at > now())
$$;

-- Access to an item from something OTHER than the student's own purchase of it: the owner, a Free parent, a bought parent,
-- or a course/bundle entitlement (course_subjects / course_assets — exactly the 0020 rule).
CREATE FUNCTION app_private.cms_item_covered(p_actor uuid, p_kind text, p_id uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH t AS (
        SELECT CASE p_kind WHEN 'subject' THEN p_id WHEN 'chapter' THEN ch.subject_id
                           ELSE coalesce(a.subject_id, ach.subject_id) END AS subject_id,
               CASE p_kind WHEN 'asset' THEN a.chapter_id END AS chapter_id,
               CASE p_kind WHEN 'asset' THEN p_id END AS asset_id
          FROM (SELECT 1) one
          LEFT JOIN cms.chapters ch ON p_kind = 'chapter' AND ch.id = p_id
          LEFT JOIN cms.assets a ON p_kind = 'asset' AND a.id = p_id
          LEFT JOIN cms.chapters ach ON ach.id = a.chapter_id)
    SELECT p_actor IS NOT NULL AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (SELECT 1 FROM t WHERE
               (p_kind <> 'subject' AND (
                    EXISTS (SELECT 1 FROM cms.subjects s WHERE s.id = t.subject_id AND s.free_for_registered)
                    OR app_private.cms_item_grant_active(p_actor, t.subject_id)))
            OR EXISTS (SELECT 1 FROM cms.chapters c WHERE c.id = t.chapter_id AND c.free_for_registered)
            OR app_private.cms_item_grant_active(p_actor, t.chapter_id)
            OR EXISTS (SELECT 1 FROM cms.entitlements e
                        WHERE e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())
                          AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = e.course_id AND l.asset_id = t.asset_id)
                               OR EXISTS (SELECT 1 FROM cms.course_subjects cs
                                          WHERE cs.course_id = e.course_id AND cs.subject_id = t.subject_id)))))
$$;

-- 0020's cms_can_read: 'entitled' now also opens on the student's own item purchase, a Free or bought parent.
CREATE OR REPLACE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_is_visible(p_asset) AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (
        SELECT 1 FROM cms.assets a
        WHERE a.id = p_asset AND CASE a.access_policy
            WHEN 'public' THEN true
            WHEN 'authenticated-free' THEN p_actor IS NOT NULL
            WHEN 'entitled' THEN p_actor IS NOT NULL AND (app_private.cms_item_grant_active(p_actor, a.id)
                                                         OR app_private.cms_item_covered(p_actor, 'asset', a.id))
            ELSE false END))
$$;

-- 0020's cms_can_take_mock plus a Free mock test (any signed-in student).
CREATE OR REPLACE FUNCTION app_private.cms_can_take_mock(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL
       AND EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.status = 'published')
       AND (EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
            OR EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.free_for_registered)
            OR EXISTS (SELECT 1 FROM cms.mock_entitlements x
                    WHERE x.user_id = p_actor AND x.mock_id = p_mock AND x.revoked_at IS NULL
                      AND (x.expires_at IS NULL OR x.expires_at > now()))
            OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.mock_id = p_mock AND e.user_id = p_actor AND e.revoked_at IS NULL
                         AND (e.expires_at IS NULL OR e.expires_at > now())))
$$;

-- 6. Checkout: the 0011 body with an 'item' branch; a Free target is never sold ------------------------------------------
CREATE OR REPLACE FUNCTION app_private.cms_create_order(p_user uuid, p_session uuid, p_nonce uuid, p_target text, p_plan uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
    pr record;
    o cms.orders;
BEGIN
    IF p_target IS NULL OR p_target NOT IN ('course', 'mock_test', 'item') THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF (SELECT count(*) FROM cms.orders WHERE user_id = actor AND created_at > now() - interval '1 hour') >= 10 THEN
        RAISE EXCEPTION 'TOO_MANY_ORDERS' USING ERRCODE = 'PSU09';   -- API.md §10.2 step 7 (shared quotas)
    END IF;
    IF p_target = 'course' THEN
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, c.id AS product_id,
               c.title, c.status = 'published' AS published, false AS free, NULL::text AS item_kind
          INTO pr
          FROM cms.price_plans p JOIN cms.courses c ON c.id = p.course_id WHERE p.id = p_plan;
    ELSIF p_target = 'mock_test' THEN
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, m.id AS product_id,
               m.title, m.status = 'published' AS published, m.free_for_registered AS free, NULL::text AS item_kind
          INTO pr
          FROM cms.mock_price_plans p JOIN cms.mock_tests m ON m.id = p.mock_id WHERE p.id = p_plan;
    ELSE
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, p.target_id AS product_id,
               coalesce(s.title, ch.title, a.title) AS title, p.item_kind,
               CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL
                                WHEN 'chapter' THEN ch.archived_at IS NULL AND chs.archived_at IS NULL
                                ELSE app_private.cms_is_visible(a.id) END AS published,
               CASE p.item_kind WHEN 'subject' THEN s.free_for_registered
                                WHEN 'chapter' THEN ch.free_for_registered OR chs.free_for_registered
                                ELSE a.access_policy <> 'entitled' END AS free
          INTO pr
          FROM cms.item_prices p
          LEFT JOIN cms.subjects s ON s.id = p.subject_id
          LEFT JOIN cms.chapters ch ON ch.id = p.chapter_id
          LEFT JOIN cms.subjects chs ON chs.id = ch.subject_id
          LEFT JOIN cms.assets a ON a.id = p.asset_id
         WHERE p.id = p_plan;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF NOT pr.published OR NOT pr.on_sale OR pr.archived_at IS NOT NULL OR pr.free THEN
        RAISE EXCEPTION 'NOT_PURCHASABLE' USING ERRCODE = 'PSU09';
    END IF;
    -- D33: an active FINITE entitlement may be renewed; permanent or parent-included access is not sold again.
    IF (p_target = 'course' AND EXISTS (SELECT 1 FROM cms.entitlements e WHERE e.user_id = actor AND e.course_id = pr.product_id
                                        AND e.revoked_at IS NULL AND e.expires_at IS NULL))
       OR (p_target = 'mock_test' AND (
              EXISTS (SELECT 1 FROM cms.mock_entitlements x WHERE x.user_id = actor AND x.mock_id = pr.product_id
                      AND x.revoked_at IS NULL AND x.expires_at IS NULL)
              OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                         WHERE l.mock_id = pr.product_id AND e.user_id = actor AND e.revoked_at IS NULL
                           AND (e.expires_at IS NULL OR e.expires_at > now()))))
       OR (p_target = 'item' AND app_private.cms_item_covered(actor, pr.item_kind, pr.product_id)) THEN
        RAISE EXCEPTION 'ALREADY_ENTITLED' USING ERRCODE = 'PSU09';
    END IF;
    INSERT INTO cms.orders (user_id, target_type, course_id, course_plan_id, mock_id, mock_plan_id,
                            item_kind, item_id, item_plan_id, product_title, validity_days, amount_paise, currency)
    VALUES (actor, p_target,
            CASE WHEN p_target = 'course' THEN pr.product_id END, CASE WHEN p_target = 'course' THEN pr.plan_id END,
            CASE WHEN p_target = 'mock_test' THEN pr.product_id END, CASE WHEN p_target = 'mock_test' THEN pr.plan_id END,
            pr.item_kind, CASE WHEN p_target = 'item' THEN pr.product_id END, CASE WHEN p_target = 'item' THEN pr.plan_id END,
            left(pr.title, 160), pr.validity_days, pr.price_paise, 'INR')
    RETURNING * INTO o;
    RETURN app_private.cms_order_json(o);
END;
$$;

-- 7. Grant: the 0010 body with an item branch (same renewal rule: an active grant is extended) --------------------------
CREATE OR REPLACE FUNCTION app_private.cms_grant_payment(o cms.orders)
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
    ELSIF o.target_type = 'mock_test' THEN
        INSERT INTO cms.mock_entitlements AS e (user_id, mock_id, source, granted_at, expires_at, reason, updated_at, order_id)
        VALUES (o.user_id, o.mock_id, 'payment', now(), now() + span, why, now(), o.id)
        ON CONFLICT (user_id, mock_id) DO UPDATE SET
            source = 'payment', granted_at = now(), reason = why, updated_at = now(), order_id = o.id,
            expires_at = CASE WHEN e.revoked_at IS NULL AND e.expires_at IS NULL THEN NULL
                              WHEN e.revoked_at IS NULL AND e.expires_at > now() THEN e.expires_at + span
                              ELSE now() + span END,
            revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL;
    ELSE
        INSERT INTO cms.item_entitlements AS e (user_id, subject_id, chapter_id, asset_id, order_id, reason, granted_at, expires_at, updated_at)
        VALUES (o.user_id, CASE WHEN o.item_kind = 'subject' THEN o.item_id END, CASE WHEN o.item_kind = 'chapter' THEN o.item_id END,
                CASE WHEN o.item_kind = 'asset' THEN o.item_id END, o.id, why, now(), now() + span, now())
        ON CONFLICT (user_id, target_id) DO UPDATE SET
            granted_at = now(), reason = why, updated_at = now(), order_id = o.id,
            expires_at = CASE WHEN e.expires_at > now() THEN e.expires_at + span ELSE now() + span END;
    END IF;
END;
$$;

-- 8. Webhook step: the 0033 body; the course/mock branches are unchanged, item orders lock and grant the same way --------
CREATE OR REPLACE FUNCTION app_private.cms_payment_captured(p_razorpay_order text, p_payment text, p_amount bigint, p_currency text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    o cms.orders;
    old_exp timestamptz;
    old_rev timestamptz;
    had boolean;
    prev text;
    new_exp timestamptz;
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
    -- D82: the product was deleted after checkout began: money recorded, nothing granted, a 'product_deleted' anomaly.
    IF o.target_type = 'course' THEN
        PERFORM 1 FROM cms.courses WHERE id = o.course_id FOR KEY SHARE;
    ELSIF o.target_type = 'mock_test' THEN
        PERFORM 1 FROM cms.mock_tests WHERE id = o.mock_id FOR KEY SHARE;
    ELSIF o.item_kind = 'subject' THEN
        PERFORM 1 FROM cms.subjects WHERE id = o.item_id FOR KEY SHARE;
    ELSIF o.item_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = o.item_id FOR KEY SHARE;
    ELSE
        PERFORM 1 FROM cms.assets WHERE id = o.item_id FOR KEY SHARE;
    END IF;
    IF NOT FOUND THEN
        INSERT INTO cms.payment_anomalies (order_id, kind, razorpay_order_id, payment_id, amount_paise, currency)
        VALUES (o.id, 'product_deleted', p_razorpay_order, p_payment, p_amount, p_currency);
        PERFORM app_private.cms_audit(o.user_id, 'payment', 'order', o.id, jsonb_build_object(
            'target', o.target_type, 'product', coalesce(o.course_id, o.mock_id, o.item_id), 'paise', o.amount_paise,
            'razorpayOrder', o.razorpay_order_id, 'payment', o.razorpay_payment_id, 'anomaly', 'product_deleted'));
        RETURN 'anomaly';
    END IF;
    -- D33: lock the student's entitlement row (if any) so previous state and old expiry are exact.
    IF o.target_type = 'course' THEN
        SELECT true, e.expires_at, e.revoked_at INTO had, old_exp, old_rev FROM cms.entitlements e
         WHERE e.user_id = o.user_id AND e.course_id = o.course_id FOR UPDATE;
    ELSIF o.target_type = 'mock_test' THEN
        SELECT true, e.expires_at, e.revoked_at INTO had, old_exp, old_rev FROM cms.mock_entitlements e
         WHERE e.user_id = o.user_id AND e.mock_id = o.mock_id FOR UPDATE;
    ELSE
        SELECT true, e.expires_at, NULL::timestamptz INTO had, old_exp, old_rev FROM cms.item_entitlements e
         WHERE e.user_id = o.user_id AND e.target_id = o.item_id FOR UPDATE;
    END IF;
    prev := CASE WHEN had IS NULL THEN 'none' WHEN old_rev IS NOT NULL THEN 'revoked' WHEN old_exp IS NULL THEN 'permanent'
                 WHEN old_exp > now() THEN 'active' ELSE 'expired' END;
    PERFORM app_private.cms_grant_payment(o);
    IF o.target_type = 'course' THEN
        SELECT e.expires_at INTO new_exp FROM cms.entitlements e WHERE e.user_id = o.user_id AND e.course_id = o.course_id;
    ELSIF o.target_type = 'mock_test' THEN
        SELECT e.expires_at INTO new_exp FROM cms.mock_entitlements e WHERE e.user_id = o.user_id AND e.mock_id = o.mock_id;
    ELSE
        SELECT e.expires_at INTO new_exp FROM cms.item_entitlements e WHERE e.user_id = o.user_id AND e.target_id = o.item_id;
    END IF;
    PERFORM app_private.cms_audit(o.user_id, 'payment', 'order', o.id, jsonb_build_object(
        'target', o.target_type, 'product', coalesce(o.course_id, o.mock_id, o.item_id), 'paise', o.amount_paise,
        'razorpayOrder', o.razorpay_order_id, 'payment', o.razorpay_payment_id, 'validityDays', o.validity_days,
        'previousState', prev, 'oldExpiresAt', CASE WHEN had THEN old_exp END, 'newExpiresAt', new_exp));
    RETURN 'granted';
END;
$$;

-- 9. Owner controls (owner proof) and the public price list -------------------------------------------------------------
CREATE FUNCTION app_private.cms_item_price_json(p cms.item_prices)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'kind', p.item_kind, 'targetId', p.target_id, 'pricePaise', p.price_paise,
                              'validityDays', p.validity_days, 'onSale', p.on_sale)
$$;

-- Free on/off for a subject, chapter or mock test (documents use access_policy). Idempotent.
CREATE FUNCTION app_private.cms_set_item_free(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid, p_free boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_free IS NULL THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    ELSIF p_kind = 'subject' THEN
        UPDATE cms.subjects SET free_for_registered = p_free, updated_at = now() WHERE id = p_id AND archived_at IS NULL;
    ELSIF p_kind = 'chapter' THEN
        UPDATE cms.chapters SET free_for_registered = p_free, updated_at = now() WHERE id = p_id AND archived_at IS NULL;
    ELSIF p_kind = 'mock' THEN
        UPDATE cms.mock_tests SET free_for_registered = p_free, updated_at = now() WHERE id = p_id AND status <> 'archived';
    ELSE
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_free THEN 'set_free' ELSE 'set_paid' END, p_kind, p_id, '{}'::jsonb);
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'free', p_free);
END;
$$;

-- Create or change the single live price of a subject, chapter or document.
CREATE FUNCTION app_private.cms_set_item_price(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid,
                                               p_paise integer, p_days integer, p_on_sale boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    p cms.item_prices;
BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('subject', 'chapter', 'asset') OR p_on_sale IS NULL
       OR p_paise IS NULL OR p_paise NOT BETWEEN 100 AND 10000000 OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 3650 THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT (CASE p_kind WHEN 'subject' THEN EXISTS (SELECT 1 FROM cms.subjects WHERE id = p_id AND archived_at IS NULL)
                       WHEN 'chapter' THEN EXISTS (SELECT 1 FROM cms.chapters WHERE id = p_id AND archived_at IS NULL)
                       ELSE EXISTS (SELECT 1 FROM cms.assets WHERE id = p_id AND state <> 'archived') END) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    UPDATE cms.item_prices SET price_paise = p_paise, validity_days = p_days, on_sale = p_on_sale, updated_at = now()
     WHERE target_id = p_id AND archived_at IS NULL RETURNING * INTO p;
    IF NOT FOUND THEN
        INSERT INTO cms.item_prices (subject_id, chapter_id, asset_id, price_paise, validity_days, on_sale, created_by)
        VALUES (CASE WHEN p_kind = 'subject' THEN p_id END, CASE WHEN p_kind = 'chapter' THEN p_id END,
                CASE WHEN p_kind = 'asset' THEN p_id END, p_paise, p_days, p_on_sale, actor)
        RETURNING * INTO p;
    END IF;
    PERFORM app_private.cms_audit(actor, 'set_price', 'plan', p.id, app_private.cms_item_price_json(p));
    RETURN app_private.cms_item_price_json(p);
END;
$$;

-- Take an item's price away (the row is archived; orders keep their own snapshot).
CREATE FUNCTION app_private.cms_clear_item_price(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pid uuid;
BEGIN
    UPDATE cms.item_prices SET archived_at = now(), updated_at = now()
     WHERE target_id = p_id AND archived_at IS NULL RETURNING id INTO pid;
    IF pid IS NOT NULL THEN
        PERFORM app_private.cms_audit(actor, 'archive', 'plan', pid, jsonb_build_object('targetId', p_id));
    END IF;
    RETURN jsonb_build_object('targetId', p_id, 'cleared', pid IS NOT NULL);
END;
$$;

-- Owner view: every live price (on or off sale) and every Free flag.
CREATE FUNCTION app_private.cms_admin_item_prices(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN jsonb_build_object(
        'prices', coalesce((SELECT jsonb_agg(app_private.cms_item_price_json(p) ORDER BY p.created_at)
                              FROM cms.item_prices p WHERE p.archived_at IS NULL), '[]'::jsonb),
        'free', coalesce((SELECT jsonb_agg(x ORDER BY x->>'id') FROM (
                    SELECT jsonb_build_object('kind', 'subject', 'id', id) AS x FROM cms.subjects WHERE free_for_registered
                    UNION ALL SELECT jsonb_build_object('kind', 'chapter', 'id', id) FROM cms.chapters WHERE free_for_registered
                    UNION ALL SELECT jsonb_build_object('kind', 'mock', 'id', id) FROM cms.mock_tests WHERE free_for_registered) f),
                 '[]'::jsonb));
END;
$$;

-- Public (no proof; the D22.1 edge cache): on-sale prices of visible items and the Free flags students see.
CREATE FUNCTION app_private.cms_public_item_prices()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'prices', coalesce((SELECT jsonb_agg((app_private.cms_item_price_json(p) - 'onSale')
                                             || jsonb_build_object('title', coalesce(s.title, ch.title, a.title)) ORDER BY p.target_id)
                              FROM cms.item_prices p
                              LEFT JOIN cms.subjects s ON s.id = p.subject_id
                              LEFT JOIN cms.chapters ch ON ch.id = p.chapter_id
                              LEFT JOIN cms.assets a ON a.id = p.asset_id
                             WHERE p.archived_at IS NULL AND p.on_sale
                               AND CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL
                                                    WHEN 'chapter' THEN ch.archived_at IS NULL
                                                    ELSE app_private.cms_is_visible(p.asset_id) END), '[]'::jsonb),
        'free', coalesce((SELECT jsonb_agg(x ORDER BY x->>'id') FROM (
                    SELECT jsonb_build_object('kind', 'subject', 'id', id) AS x FROM cms.subjects
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'chapter', 'id', id) FROM cms.chapters
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'mock', 'id', id) FROM cms.mock_tests
                     WHERE free_for_registered AND status = 'published') f), '[]'::jsonb))
$$;

-- 10. Subject/chapter delete: the 0032 body; a bought subject or chapter stays (IN_USE), never a bare FK error ----------
-- CREATE OR REPLACE keeps the 0032 grants.
CREATE OR REPLACE FUNCTION app_private.cms_delete_node(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    IF p_kind = 'subject' THEN
        PERFORM 1 FROM cms.subjects WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        IF EXISTS (SELECT 1 FROM cms.chapters WHERE subject_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.assets WHERE subject_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.course_subjects WHERE subject_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.item_entitlements WHERE subject_id = p_id) THEN
            RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
        END IF;
        DELETE FROM cms.subjects WHERE id = p_id;
    ELSIF p_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        IF EXISTS (SELECT 1 FROM cms.assets WHERE chapter_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.practice_questions WHERE chapter_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.item_entitlements WHERE chapter_id = p_id) THEN
            RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
        END IF;
        DELETE FROM cms.chapters WHERE id = p_id;
    ELSE
        RAISE EXCEPTION 'INVALID_KIND' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_audit(actor, 'delete', p_kind, p_id, '{}'::jsonb);
    RETURN jsonb_build_object('deleted', true);
END;
$$;

DO $$
DECLARE
    f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'app_private.cms_item_grant_active(uuid, uuid)',
        'app_private.cms_item_covered(uuid, text, uuid)',
        'app_private.cms_item_price_json(cms.item_prices)',
        'app_private.cms_set_item_free(uuid, uuid, uuid, text, uuid, boolean)',
        'app_private.cms_set_item_price(uuid, uuid, uuid, text, uuid, integer, integer, boolean)',
        'app_private.cms_clear_item_price(uuid, uuid, uuid, uuid)',
        'app_private.cms_admin_item_prices(uuid, uuid, uuid)',
        'app_private.cms_public_item_prices()']
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anonymous, authenticated, psu_worker', f);
    END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION
    app_private.cms_set_item_free(uuid, uuid, uuid, text, uuid, boolean),
    app_private.cms_set_item_price(uuid, uuid, uuid, text, uuid, integer, integer, boolean),
    app_private.cms_clear_item_price(uuid, uuid, uuid, uuid),
    app_private.cms_admin_item_prices(uuid, uuid, uuid),
    app_private.cms_public_item_prices()
TO psu_worker;
