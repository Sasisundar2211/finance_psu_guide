-- Rollback for 0035_item_pricing.sql (DECISIONS.md D86).
-- Refuses while any item order or item entitlement exists: dropping their columns would destroy financial records.
-- Every replaced function gets its immediately previous body back: cms_orders_immutable, cms_order_json and
-- cms_grant_payment (0010), cms_create_order (0011), cms_can_read and cms_can_take_mock (0020), cms_payment_captured
-- (0033), cms_delete_node (0032). CREATE OR REPLACE keeps their grants. The new functions, tables, columns and constraints are removed.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM cms.orders WHERE target_type = 'item') OR EXISTS (SELECT 1 FROM cms.item_entitlements) THEN
        RAISE EXCEPTION '0035 rollback refused: item orders or item entitlements exist (financial records)';
    END IF;
END $$;

-- cms_delete_node: the 0032 body.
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
           OR EXISTS (SELECT 1 FROM cms.course_subjects WHERE subject_id = p_id) THEN
            RAISE EXCEPTION 'IN_USE' USING ERRCODE = 'PSU09';
        END IF;
        DELETE FROM cms.subjects WHERE id = p_id;
    ELSIF p_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        IF EXISTS (SELECT 1 FROM cms.assets WHERE chapter_id = p_id)
           OR EXISTS (SELECT 1 FROM cms.practice_questions WHERE chapter_id = p_id) THEN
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

CREATE OR REPLACE FUNCTION app_private.cms_order_json(o cms.orders)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('orderId', o.id, 'status', o.status, 'targetType', o.target_type,
        'targetId', coalesce(o.course_id, o.mock_id), 'title', o.product_title, 'validityDays', o.validity_days,
        'amountPaise', o.amount_paise, 'currency', o.currency, 'razorpayOrderId', o.razorpay_order_id,
        'createdAt', o.created_at, 'verifiedAt', o.verified_at)
$$;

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
    -- D33: an active FINITE entitlement may be renewed; permanent or course-included access is not sold again.
    IF (p_target = 'course' AND EXISTS (SELECT 1 FROM cms.entitlements e WHERE e.user_id = actor AND e.course_id = pr.product_id
                                        AND e.revoked_at IS NULL AND e.expires_at IS NULL))
       OR (p_target = 'mock_test' AND (
              EXISTS (SELECT 1 FROM cms.mock_entitlements x WHERE x.user_id = actor AND x.mock_id = pr.product_id
                      AND x.revoked_at IS NULL AND x.expires_at IS NULL)
              OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                         WHERE l.mock_id = pr.product_id AND e.user_id = actor AND e.revoked_at IS NULL
                           AND (e.expires_at IS NULL OR e.expires_at > now())))) THEN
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

CREATE OR REPLACE FUNCTION app_private.cms_can_read(p_actor uuid, p_asset uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_is_visible(p_asset) AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (
        SELECT 1 FROM cms.assets a
        LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
        WHERE a.id = p_asset AND CASE a.access_policy
            WHEN 'public' THEN true
            WHEN 'authenticated-free' THEN p_actor IS NOT NULL
            WHEN 'entitled' THEN p_actor IS NOT NULL AND EXISTS (
                SELECT 1 FROM cms.entitlements e
                WHERE e.user_id = p_actor AND e.revoked_at IS NULL
                  AND (e.expires_at IS NULL OR e.expires_at > now())
                  AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = e.course_id AND l.asset_id = a.id)
                       OR EXISTS (SELECT 1 FROM cms.course_subjects cs
                                  WHERE cs.course_id = e.course_id AND cs.subject_id = coalesce(a.subject_id, ch.subject_id))))
            ELSE false END))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_can_take_mock(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL
       AND EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.status = 'published')
       AND (EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
            OR EXISTS (SELECT 1 FROM cms.mock_entitlements x
                    WHERE x.user_id = p_actor AND x.mock_id = p_mock AND x.revoked_at IS NULL
                      AND (x.expires_at IS NULL OR x.expires_at > now()))
            OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.mock_id = p_mock AND e.user_id = p_actor AND e.revoked_at IS NULL
                         AND (e.expires_at IS NULL OR e.expires_at > now())))
$$;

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
    -- D82: the product was deleted after checkout began. The money is recorded (order verified) but nothing can be
    -- granted: a 'product_deleted' anomaly flags it for a refund, and the webhook / reconcile see a settled outcome.
    -- FOR KEY SHARE: a delete running now either finishes first (row gone: anomaly) or waits for this grant (and then
    -- removes it, recording it as a paid entitlement in its audit row).
    IF o.target_type = 'course' THEN
        PERFORM 1 FROM cms.courses WHERE id = o.course_id FOR KEY SHARE;
    ELSE
        PERFORM 1 FROM cms.mock_tests WHERE id = o.mock_id FOR KEY SHARE;
    END IF;
    IF NOT FOUND THEN
        INSERT INTO cms.payment_anomalies (order_id, kind, razorpay_order_id, payment_id, amount_paise, currency)
        VALUES (o.id, 'product_deleted', p_razorpay_order, p_payment, p_amount, p_currency);
        PERFORM app_private.cms_audit(o.user_id, 'payment', 'order', o.id, jsonb_build_object(
            'target', o.target_type, 'product', coalesce(o.course_id, o.mock_id), 'paise', o.amount_paise,
            'razorpayOrder', o.razorpay_order_id, 'payment', o.razorpay_payment_id, 'anomaly', 'product_deleted'));
        RETURN 'anomaly';
    END IF;
    -- D33: lock the student's entitlement row (if any) so previous state and old expiry are exact.
    IF o.target_type = 'course' THEN
        SELECT true, e.expires_at, e.revoked_at INTO had, old_exp, old_rev FROM cms.entitlements e
         WHERE e.user_id = o.user_id AND e.course_id = o.course_id FOR UPDATE;
    ELSE
        SELECT true, e.expires_at, e.revoked_at INTO had, old_exp, old_rev FROM cms.mock_entitlements e
         WHERE e.user_id = o.user_id AND e.mock_id = o.mock_id FOR UPDATE;
    END IF;
    prev := CASE WHEN had IS NULL THEN 'none' WHEN old_rev IS NOT NULL THEN 'revoked' WHEN old_exp IS NULL THEN 'permanent'
                 WHEN old_exp > now() THEN 'active' ELSE 'expired' END;
    PERFORM app_private.cms_grant_payment(o);
    IF o.target_type = 'course' THEN
        SELECT e.expires_at INTO new_exp FROM cms.entitlements e WHERE e.user_id = o.user_id AND e.course_id = o.course_id;
    ELSE
        SELECT e.expires_at INTO new_exp FROM cms.mock_entitlements e WHERE e.user_id = o.user_id AND e.mock_id = o.mock_id;
    END IF;
    PERFORM app_private.cms_audit(o.user_id, 'payment', 'order', o.id, jsonb_build_object(
        'target', o.target_type, 'product', coalesce(o.course_id, o.mock_id), 'paise', o.amount_paise,
        'razorpayOrder', o.razorpay_order_id, 'payment', o.razorpay_payment_id, 'validityDays', o.validity_days,
        'previousState', prev, 'oldExpiresAt', CASE WHEN had THEN old_exp END, 'newExpiresAt', new_exp));
    RETURN 'granted';
END;
$$;

DROP FUNCTION app_private.cms_public_item_prices();
DROP FUNCTION app_private.cms_admin_item_prices(uuid, uuid, uuid);
DROP FUNCTION app_private.cms_clear_item_price(uuid, uuid, uuid, uuid);
DROP FUNCTION app_private.cms_set_item_price(uuid, uuid, uuid, text, uuid, integer, integer, boolean);
DROP FUNCTION app_private.cms_set_item_free(uuid, uuid, uuid, text, uuid, boolean);
DROP FUNCTION app_private.cms_item_price_json(cms.item_prices);
DROP FUNCTION app_private.cms_item_covered(uuid, text, uuid);
DROP FUNCTION app_private.cms_item_grant_active(uuid, uuid);

ALTER TABLE cms.orders DROP CONSTRAINT order_exactly_one_pricing_plan,
                       ADD CONSTRAINT order_exactly_one_pricing_plan CHECK (
        (target_type = 'course' AND course_id IS NOT NULL AND course_plan_id IS NOT NULL AND mock_id IS NULL AND mock_plan_id IS NULL)
        OR (target_type = 'mock_test' AND mock_id IS NOT NULL AND mock_plan_id IS NOT NULL AND course_id IS NULL AND course_plan_id IS NULL));
ALTER TABLE cms.orders DROP CONSTRAINT orders_target_type_check,
                       ADD CONSTRAINT orders_target_type_check CHECK (target_type IN ('course', 'mock_test'));
ALTER TABLE cms.orders DROP COLUMN item_plan_id, DROP COLUMN item_id, DROP COLUMN item_kind;

DROP TABLE cms.item_entitlements;
DROP TABLE cms.item_prices;

ALTER TABLE cms.mock_tests DROP COLUMN free_for_registered;
ALTER TABLE cms.chapters   DROP COLUMN free_for_registered;
ALTER TABLE cms.subjects   DROP COLUMN free_for_registered;
