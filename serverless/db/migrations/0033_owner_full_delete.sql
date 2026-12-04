-- 0033 — Owner full delete (DECISIONS.md D82): the owner can delete ANY course or mock test.
--
-- Changes from 0032:
--   cms_delete_course  no longer refuses Free, ordered, entitled or reviewed courses. In one transaction it removes the
--                      course's entitlements (free, owner, test AND paid), reviews, mock links, price plans and the course
--                      (subject / file / analytics links cascade). Subjects, chapters, files and mock tests stay.
--   cms_delete_mock    no longer refuses a mock with attempts, students or orders. Removes its attempts (D28 retention
--                      decision D82-2, confirmed for the client 2026-12-04), entitlements, questions, plans and course links.
--   Both write the refund record into cms.audit: every removed PAID entitlement (student, order, expiry) and the ids of
--   every order that referenced the product. cms.orders and cms.audit rows are never deleted or changed.
--   cms.orders         the four product foreign keys are dropped, exactly like user_id ("no FK: the financial record
--                      outlives the account"): an order keeps the original course / plan / mock ids and its snapshot
--                      (title, days, amount). The snapshot CHECK and the immutability trigger are unchanged.
--   cms_payment_captured  0011 body + one guard: a checkout paid after its product was deleted marks the order verified
--                      (the money is recorded), grants nothing, logs a 'product_deleted' payment anomaly for a refund and
--                      returns 'anomaly' (webhook / reconcile already treat that as settled — no retry loop).
--   cms_admin_course_json / cms_admin_mock_json  + 'deleteImpact' counts (students, paid students, reviews / attempts),
--                      so the confirmation dialog warns with real numbers. No cms.orders read: 0008/0009 keep working
--                      without 0010, as the 0010 rollback test requires.
-- Rollback: db/rollback/0033_owner_full_delete.down.sql (refuses once an order points at a deleted product).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_delete_course(uuid, uuid, uuid, uuid, bigint)') IS NULL THEN
        RAISE EXCEPTION '0033 requires 0032';
    END IF;
END $$;

-- 1. Orders outlive their product --------------------------------------------------------------------------------------
ALTER TABLE cms.orders DROP CONSTRAINT orders_course_id_fkey,
                       DROP CONSTRAINT orders_course_plan_id_fkey,
                       DROP CONSTRAINT orders_mock_id_fkey,
                       DROP CONSTRAINT orders_mock_plan_id_fkey;

ALTER TABLE cms.payment_anomalies DROP CONSTRAINT payment_anomalies_kind_check;
ALTER TABLE cms.payment_anomalies ADD CONSTRAINT payment_anomalies_kind_check
    CHECK (kind IN ('conflicting_payment', 'payment_reused', 'product_deleted'));

-- 2. A late payment for a deleted product: recorded, flagged, never granted ----------------------------------------------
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

-- 3. Delete any course ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.cms_delete_course(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
    thumb text;
    paid jsonb;
    kept jsonb;
    n_ent integer;
    n_rev integer;
BEGIN
    SELECT coalesce(jsonb_agg(jsonb_build_object('user', e.user_id, 'order', e.order_id, 'grantedAt', e.granted_at,
                    'expiresAt', e.expires_at, 'revokedAt', e.revoked_at) ORDER BY e.granted_at), '[]'::jsonb)
      INTO paid FROM cms.entitlements e WHERE e.course_id = c.id AND e.source = 'payment';
    SELECT coalesce(jsonb_agg(o.id ORDER BY o.created_at), '[]'::jsonb) INTO kept FROM cms.orders o WHERE o.course_id = c.id;
    DELETE FROM cms.entitlements WHERE course_id = c.id;                    -- every source: the owner was warned (D82-1)
    GET DIAGNOSTICS n_ent = ROW_COUNT;
    DELETE FROM cms.reviews WHERE course_id = c.id;
    GET DIAGNOSTICS n_rev = ROW_COUNT;
    DELETE FROM cms.course_mocks WHERE course_id = c.id;                    -- links only; the mock tests stay
    DELETE FROM cms.price_plans WHERE course_id = c.id;                     -- orders keep their own snapshot
    DELETE FROM cms.courses WHERE id = c.id;                                -- course_subjects / course_assets / analytics cascade
    IF c.thumbnail_image_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM cms.courses WHERE thumbnail_image_id = c.thumbnail_image_id)
       AND NOT EXISTS (SELECT 1 FROM cms.homepage_slots WHERE image_id = c.thumbnail_image_id) THEN
        DELETE FROM cms.images WHERE id = c.thumbnail_image_id RETURNING storage_key INTO thumb;
    END IF;
    PERFORM app_private.cms_audit(actor, 'delete', 'course', c.id, jsonb_build_object(
        'title', c.title, 'free', c.free_for_registered, 'thumbnail', thumb, 'entitlementsRemoved', n_ent,
        'reviewsRemoved', n_rev, 'paidEntitlements', paid, 'ordersKept', kept));
    RETURN jsonb_build_object('id', c.id, 'deleted', true, 'entitlementsRemoved', n_ent, 'paidRemoved', jsonb_array_length(paid),
        'ordersKept', jsonb_array_length(kept),
        'storageKeys', CASE WHEN thumb IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(thumb) END);
END;
$$;

-- 4. Delete any mock test --------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.cms_delete_mock(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, p_version);
    paid jsonb;
    kept jsonb;
    n_att integer;
    n_who integer;
    n_open integer;
    n_ent integer;
BEGIN
    SELECT count(*), count(DISTINCT user_id), count(*) FILTER (WHERE submitted_at IS NULL)
      INTO n_att, n_who, n_open FROM cms.mock_attempts WHERE mock_id = m.id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('user', e.user_id, 'order', e.order_id, 'grantedAt', e.granted_at,
                    'expiresAt', e.expires_at, 'revokedAt', e.revoked_at) ORDER BY e.granted_at), '[]'::jsonb)
      INTO paid FROM cms.mock_entitlements e WHERE e.mock_id = m.id AND e.source = 'payment';
    SELECT coalesce(jsonb_agg(o.id ORDER BY o.created_at), '[]'::jsonb) INTO kept FROM cms.orders o WHERE o.mock_id = m.id;
    DELETE FROM cms.mock_attempts WHERE mock_id = m.id;                     -- D82-2: owner-initiated, client-confirmed
    DELETE FROM cms.mock_entitlements WHERE mock_id = m.id;
    GET DIAGNOSTICS n_ent = ROW_COUNT;
    DELETE FROM cms.course_mocks WHERE mock_id = m.id;
    DELETE FROM cms.mock_price_plans WHERE mock_id = m.id;
    DELETE FROM cms.mock_questions WHERE mock_id = m.id;                    -- answer keys never left the server (D23)
    DELETE FROM cms.mock_tests WHERE id = m.id;
    PERFORM app_private.cms_audit(actor, 'delete', 'mock', m.id, jsonb_build_object(
        'title', m.title, 'attemptsRemoved', n_att, 'attemptStudents', n_who, 'attemptsInProgress', n_open,
        'entitlementsRemoved', n_ent, 'paidEntitlements', paid, 'ordersKept', kept));
    RETURN jsonb_build_object('id', m.id, 'deleted', true, 'attemptsRemoved', n_att, 'entitlementsRemoved', n_ent,
        'paidRemoved', jsonb_array_length(paid), 'ordersKept', jsonb_array_length(kept));
END;
$$;

-- 5. The owner's records carry what a delete would remove ------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.cms_admin_course_json(c cms.courses)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_course_json(c) || jsonb_build_object(
        'freeForRegistered', c.free_for_registered,
        'subjectIds', coalesce((SELECT jsonb_agg(cs.subject_id ORDER BY cs.sort_order, cs.linked_at)
                                FROM cms.course_subjects cs WHERE cs.course_id = c.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.price_plans p WHERE p.course_id = c.id), '[]'::jsonb),
        'deleteImpact', (SELECT jsonb_build_object(
            'students', count(*) FILTER (WHERE e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())),
            'paidStudents', count(*) FILTER (WHERE e.source = 'payment' AND e.revoked_at IS NULL
                                               AND (e.expires_at IS NULL OR e.expires_at > now())),
            'reviews', (SELECT count(*) FROM cms.reviews r WHERE r.course_id = c.id))
            FROM cms.entitlements e WHERE e.course_id = c.id))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_admin_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_mock_json(m) || jsonb_build_object(
        'courseIds', coalesce((SELECT jsonb_agg(l.course_id ORDER BY l.sort_order, l.linked_at)
                               FROM cms.course_mocks l WHERE l.mock_id = m.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_mock_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.mock_price_plans p WHERE p.mock_id = m.id), '[]'::jsonb),
        'questions', coalesce((SELECT jsonb_agg(app_private.cms_mock_question_json(q) ORDER BY q.sort_order, q.created_at)
                               FROM cms.mock_questions q WHERE q.mock_id = m.id), '[]'::jsonb),
        'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id),
        'subjectId', m.subject_id, 'chapterId', m.chapter_id,
        'deleteImpact', jsonb_build_object(
            'attempts', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id),
            'attemptStudents', (SELECT count(DISTINCT a.user_id) FROM cms.mock_attempts a WHERE a.mock_id = m.id),
            'inProgress', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.submitted_at IS NULL
                                                                   AND a.deadline_at > now()),
            'students', (SELECT count(*) FROM cms.mock_entitlements e WHERE e.mock_id = m.id AND e.revoked_at IS NULL
                                                                   AND (e.expires_at IS NULL OR e.expires_at > now())),
            'paidStudents', (SELECT count(*) FROM cms.mock_entitlements e WHERE e.mock_id = m.id AND e.source = 'payment'
                               AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))))
$$;

COMMIT;
