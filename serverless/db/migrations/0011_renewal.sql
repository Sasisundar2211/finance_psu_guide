-- 0011 — automatic entitlement renewal after a NEW verified purchase (P3-B)
--
-- REQ-PAY-01..03; client renewal requirement 2026-10-02 (DECISIONS.md D33). Development slice for
-- `phase9-development` first. A renewal is an ordinary order paid through the same verified webhook
-- (D11.1); there is no recurring debit, mandate or subscription.
--
--   * cms_create_order: an ACTIVE FINITE entitlement may now be bought again (renewal before
--     expiry). Still refused (ALREADY_ENTITLED): an active permanent (no end date) course or mock
--     entitlement, and a mock the student can already take through an active course entitlement.
--     [Resolved implementation choice: selling a permanent or course-included product again would
--     charge for nothing.] Price/validity still come from the owner's current plan at order time.
--   * cms_payment_captured: unchanged checks and order of operations (order row locked first). The
--     student's entitlement row is now locked BEFORE the grant so the audit row records the exact
--     previous state ('none' | 'active' | 'expired' | 'revoked' | 'permanent'), old expiry and new
--     expiry; parallel renewals serialise on that row and each extends from where the last ended.
--   * cms_grant_payment (0010, unchanged) already computes
--       permanent → stays permanent; active → old expiry + validity; expired/revoked/none → now + validity
--     i.e. max(old expiry, verification time) + validity, never shortening access.
--   * my_courses: adds 'expiresAt' (null = no end date) so My Courses and the course page can show
--     the current end date and offer renewal; every 0008 key and filter is unchanged.
--
-- Rollback: db/rollback/0011_renewal.down.sql (restores the 0010 bodies; no data change).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_payment_captured(text, text, bigint, text)') IS NULL THEN
        RAISE EXCEPTION 'migration 0010 not found; apply it first';
    END IF;
END $$;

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

-- → 'granted' | 'duplicate' | 'anomaly' | 'unknown_order' | 'mismatch' (lib/razorpay-webhook.js).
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

-- My Courses (0008 body + 'expiresAt').
CREATE OR REPLACE FUNCTION app_private.my_courses()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'id', c.id, 'title', c.title, 'offeringKind', c.offering_kind, 'examTag', c.exam_tag,
                   'grantedAt', e.granted_at, 'expiresAt', e.expires_at,
                   'assetIds', coalesce((
                       SELECT jsonb_agg(a.id ORDER BY a.sort_order, a.title)
                       FROM cms.assets a LEFT JOIN cms.chapters ch ON ch.id = a.chapter_id
                       WHERE app_private.cms_can_read(uid, a.id)
                         AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = c.id AND l.asset_id = a.id)
                              OR EXISTS (SELECT 1 FROM cms.course_subjects cs WHERE cs.course_id = c.id
                                           AND cs.subject_id = coalesce(a.subject_id, ch.subject_id)))), '[]'::jsonb))
                 ORDER BY e.granted_at DESC, c.title), '[]'::jsonb)
        FROM cms.entitlements e
        JOIN cms.courses c ON c.id = e.course_id
        WHERE e.user_id = uid AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()));
END;
$$;

COMMIT;
