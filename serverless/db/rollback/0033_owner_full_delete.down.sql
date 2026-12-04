-- Rollback of 0033: the order foreign keys, the anomaly kinds, cms_payment_captured (0011), cms_delete_course /
-- cms_delete_mock (0032), cms_admin_course_json (0032) and cms_admin_mock_json (0031) return byte for byte.
-- REFUSES once any order points at a deleted course / plan / mock / mock plan, or any 'product_deleted' anomaly exists:
-- the foreign keys cannot be re-created over those rows, and the financial record is never rewritten to make them fit.
-- What 0033 already deleted stays deleted (cms.audit holds the record).
BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_anomalies_kind_check'
                   AND pg_get_constraintdef(oid) LIKE '%product_deleted%') THEN
        RAISE EXCEPTION '0033 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders o WHERE
               (o.course_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.courses x WHERE x.id = o.course_id))
            OR (o.course_plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.price_plans x WHERE x.id = o.course_plan_id))
            OR (o.mock_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.mock_tests x WHERE x.id = o.mock_id))
            OR (o.mock_plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cms.mock_price_plans x WHERE x.id = o.mock_plan_id)))
       OR EXISTS (SELECT 1 FROM cms.payment_anomalies WHERE kind = 'product_deleted') THEN
        RAISE EXCEPTION '0033 rollback refused: orders reference deleted products; roll the application back only';
    END IF;
END $$;

ALTER TABLE cms.orders
    ADD CONSTRAINT orders_course_id_fkey FOREIGN KEY (course_id) REFERENCES cms.courses (id) ON DELETE RESTRICT,
    ADD CONSTRAINT orders_course_plan_id_fkey FOREIGN KEY (course_plan_id) REFERENCES cms.price_plans (id) ON DELETE RESTRICT,
    ADD CONSTRAINT orders_mock_id_fkey FOREIGN KEY (mock_id) REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    ADD CONSTRAINT orders_mock_plan_id_fkey FOREIGN KEY (mock_plan_id) REFERENCES cms.mock_price_plans (id) ON DELETE RESTRICT;

ALTER TABLE cms.payment_anomalies DROP CONSTRAINT payment_anomalies_kind_check;
ALTER TABLE cms.payment_anomalies ADD CONSTRAINT payment_anomalies_kind_check
    CHECK (kind IN ('conflicting_payment', 'payment_reused'));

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

CREATE OR REPLACE FUNCTION app_private.cms_delete_course(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    c cms.courses := app_private.cms_lock_course(p_id, p_version);
    thumb text;
BEGIN
    IF c.free_for_registered THEN
        RAISE EXCEPTION 'FREE_COURSE' USING ERRCODE = 'PSU09';             -- every student holds it: unpublish instead
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders WHERE course_id = c.id) THEN
        RAISE EXCEPTION 'HAS_ORDERS' USING ERRCODE = 'PSU09';              -- payment audit history: unpublish instead
    END IF;
    IF EXISTS (SELECT 1 FROM cms.entitlements WHERE course_id = c.id) THEN  -- revoked rows included: they are history
        RAISE EXCEPTION 'HAS_STUDENTS' USING ERRCODE = 'PSU09';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.reviews WHERE course_id = c.id) THEN       -- FK cascades: never drop student writing silently
        RAISE EXCEPTION 'HAS_REVIEWS' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.course_mocks WHERE course_id = c.id;                    -- links only; the mock tests stay
    DELETE FROM cms.price_plans WHERE course_id = c.id;                     -- no order references them (checked above)
    DELETE FROM cms.courses WHERE id = c.id;                                -- course_subjects / course_assets links cascade
    IF c.thumbnail_image_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM cms.courses WHERE thumbnail_image_id = c.thumbnail_image_id)
       AND NOT EXISTS (SELECT 1 FROM cms.homepage_slots WHERE image_id = c.thumbnail_image_id) THEN
        DELETE FROM cms.images WHERE id = c.thumbnail_image_id RETURNING storage_key INTO thumb;
    END IF;
    PERFORM app_private.cms_audit(actor, 'delete', 'course', c.id, jsonb_build_object('title', c.title, 'thumbnail', thumb));
    RETURN jsonb_build_object('id', c.id, 'deleted', true, 'storageKeys', CASE WHEN thumb IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(thumb) END);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_delete_mock(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, p_version);
BEGIN
    IF EXISTS (SELECT 1 FROM cms.mock_attempts WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_ATTEMPTS' USING ERRCODE = 'PSU09';            -- D28: attempt detail is never deleted
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_ORDERS' USING ERRCODE = 'PSU09';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.mock_entitlements WHERE mock_id = m.id) THEN
        RAISE EXCEPTION 'HAS_STUDENTS' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.course_mocks WHERE mock_id = m.id;
    DELETE FROM cms.mock_price_plans WHERE mock_id = m.id;                  -- no order references them (checked above)
    DELETE FROM cms.mock_questions WHERE mock_id = m.id;                    -- answer keys never left the server (D23)
    DELETE FROM cms.mock_tests WHERE id = m.id;
    PERFORM app_private.cms_audit(actor, 'delete', 'mock', m.id, jsonb_build_object('title', m.title));
    RETURN jsonb_build_object('id', m.id, 'deleted', true);
END;
$$;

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
                           FROM cms.price_plans p WHERE p.course_id = c.id), '[]'::jsonb))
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
        'subjectId', m.subject_id, 'chapterId', m.chapter_id)
$$;

COMMIT;
