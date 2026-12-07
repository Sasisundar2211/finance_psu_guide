-- 0037 (DECISIONS.md D91): a priced Mock Test is locked to everyone who has not paid for it.
--   Production finding: a published mock with a ₹1 plan was linked (by the PDF importer's default tick) to the Free
--   "AAI Finance Course Bundle"; every student holds a 'free-registered' entitlement to that course, so
--   cms_can_take_mock opened the test to all of them.
--   cms_mock_paid        a non-archived mock_price_plans row (on sale or not) — the only Mock Test price.
--   cms_mock_via_course  an active course entitlement for a linked course, EXCEPT a 'free-registered' signup grant
--                        when the test is priced. A paid / owner-granted course still includes the test.
--   cms_can_take_mock    owner | Free flag with no price | own active purchase | cms_mock_via_course.
--   mock_test_detail, cms_create_order   use the same course rule (a Free-course student can now buy the test);
--                        a priced test is never treated as Free at checkout.
--   cms_public_mocks     adds 'free'; a priced test no longer lists Free courses under "Included in".
--   cms_public_item_prices  a priced test is not in the Free list.
--   cms_set_item_free    marking a test Free archives its prices; cms_create_mock_plan clears the Free flag.
--   cms_can_practice     Practice MCQs need a published subject and chapter (D88) for non-owners.
-- CREATE OR REPLACE with unchanged signatures keeps every existing grant.

CREATE FUNCTION app_private.cms_mock_paid(p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM cms.mock_price_plans p WHERE p.mock_id = p_mock AND p.archived_at IS NULL AND p.price_paise > 0)
$$;

CREATE FUNCTION app_private.cms_mock_via_course(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                    WHERE l.mock_id = p_mock AND e.user_id = p_actor AND e.revoked_at IS NULL
                      AND (e.expires_at IS NULL OR e.expires_at > now())
                      AND (e.source <> 'free-registered' OR NOT app_private.cms_mock_paid(p_mock)))
$$;

REVOKE ALL ON FUNCTION app_private.cms_mock_paid(uuid) FROM PUBLIC, anonymous, authenticated, psu_worker;
REVOKE ALL ON FUNCTION app_private.cms_mock_via_course(uuid, uuid) FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE OR REPLACE FUNCTION app_private.cms_can_take_mock(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL
       AND EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.status = 'published')
       AND (EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
            -- D91: Free only while no price exists; a price always wins over the Free flag.
            OR (EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.free_for_registered)
                AND NOT app_private.cms_mock_paid(p_mock))
            OR EXISTS (SELECT 1 FROM cms.mock_entitlements x
                    WHERE x.user_id = p_actor AND x.mock_id = p_mock AND x.revoked_at IS NULL
                      AND (x.expires_at IS NULL OR x.expires_at > now()))
            OR app_private.cms_mock_via_course(p_actor, p_mock))
$$;

CREATE OR REPLACE FUNCTION app_private.mock_test_detail(p_mock uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    m cms.mock_tests;
    via_course boolean;
    own_exp timestamptz;
    own_active boolean;
    src text;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_mock AND status = 'published';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    -- Same conditions as cms_can_take_mock (0009/0020) and cms_create_order (0011).
    via_course := app_private.cms_mock_via_course(uid, m.id);   -- D91
    SELECT x.expires_at, (x.expires_at IS NULL OR x.expires_at > now()) INTO own_exp, own_active
      FROM cms.mock_entitlements x WHERE x.user_id = uid AND x.mock_id = m.id AND x.revoked_at IS NULL;
    src := CASE WHEN via_course THEN 'course' WHEN own_active THEN 'standalone'
                WHEN EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = uid) THEN 'owner' ELSE 'none' END;
    RETURN jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'access', app_private.cms_can_take_mock(uid, m.id),
        'accessSource', src,
        'accessExpiresAt', CASE WHEN src NOT IN ('course', 'owner') THEN own_exp END,
        'attemptsUsed', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid),
        'attempts', coalesce((SELECT jsonb_agg(CASE WHEN a.submitted_at IS NULL
                                  THEN jsonb_build_object('attemptId', a.id, 'attemptNo', a.attempt_no, 'status',
                                       CASE WHEN clock_timestamp() >= a.deadline_at THEN 'expired' ELSE 'running' END,
                                       'startedAt', a.started_at, 'deadlineAt', a.deadline_at)
                                  ELSE app_private.cms_mock_result_json(a, m) - 'review' END ORDER BY a.attempt_no)
                              FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid), '[]'::jsonb));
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
               m.title, m.status = 'published' AS published, m.free_for_registered AND NOT app_private.cms_mock_paid(m.id) AS free, NULL::text AS item_kind
          INTO pr
          FROM cms.mock_price_plans p JOIN cms.mock_tests m ON m.id = p.mock_id WHERE p.id = p_plan;
    ELSE
        SELECT p.id AS plan_id, p.validity_days, p.price_paise, p.on_sale, p.archived_at, p.target_id AS product_id,
               coalesce(s.title, ch.title, a.title) AS title, p.item_kind,
               CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL AND s.published_at IS NOT NULL   -- D88
                                WHEN 'chapter' THEN ch.archived_at IS NULL AND chs.archived_at IS NULL
                                                    AND ch.published_at IS NOT NULL AND chs.published_at IS NOT NULL
                                ELSE app_private.cms_is_visible(a.id) END AS published,
               CASE p.item_kind WHEN 'subject' THEN s.free_for_registered
                                WHEN 'chapter' THEN ch.free_for_registered OR chs.free_for_registered
                                ELSE false END AS free   -- D88: a priced document is Paid whatever its access policy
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
              OR app_private.cms_mock_via_course(actor, pr.product_id)))   -- D91: a Free-course signup grant is not ownership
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

CREATE OR REPLACE FUNCTION app_private.cms_public_item_prices()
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
                               AND CASE p.item_kind WHEN 'subject' THEN s.archived_at IS NULL AND s.published_at IS NOT NULL
                                                    WHEN 'chapter' THEN ch.archived_at IS NULL AND ch.published_at IS NOT NULL
                                                         AND EXISTS (SELECT 1 FROM cms.subjects cs WHERE cs.id = ch.subject_id
                                                                     AND cs.published_at IS NOT NULL)
                                                    ELSE app_private.cms_is_visible(p.asset_id) END), '[]'::jsonb),
        'free', coalesce((SELECT jsonb_agg(x ORDER BY x->>'id') FROM (
                    SELECT jsonb_build_object('kind', 'subject', 'id', id) AS x FROM cms.subjects
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'chapter', 'id', id) FROM cms.chapters
                     WHERE free_for_registered AND archived_at IS NULL
                    UNION ALL SELECT jsonb_build_object('kind', 'mock', 'id', id) FROM cms.mock_tests
                     WHERE free_for_registered AND status = 'published' AND NOT app_private.cms_mock_paid(id)) f), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_mocks()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('mocks', coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'examPattern', m.exam_pattern, 'highlights', m.highlights,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        -- 0031: Subject -> Chapter placement; archived subjects/chapters are never shown (the test then lists under "Other").
        'subject', (SELECT jsonb_build_object('id', s.id, 'title', s.title, 'sortOrder', s.sort_order)
                    FROM cms.subjects s WHERE s.id = m.subject_id AND s.archived_at IS NULL),
        'chapter', (SELECT jsonb_build_object('id', c.id, 'title', c.title, 'sortOrder', c.sort_order)
                    FROM cms.chapters c JOIN cms.subjects s ON s.id = c.subject_id
                    WHERE c.id = m.chapter_id AND c.archived_at IS NULL AND s.archived_at IS NULL),
        'free', m.free_for_registered AND NOT app_private.cms_mock_paid(m.id),   -- D91
        'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                   'pricePaise', p.price_paise, 'originalPricePaise', p.original_price_paise)
                                   ORDER BY p.validity_days)
                           FROM cms.mock_price_plans p
                           WHERE p.mock_id = m.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
        'courses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title) ORDER BY c.sort_order, c.created_at)
                             FROM cms.course_mocks l JOIN cms.courses c ON c.id = l.course_id
                             WHERE l.mock_id = m.id AND c.status = 'published'
                               AND NOT (c.free_for_registered AND app_private.cms_mock_paid(m.id))), '[]'::jsonb))
        ORDER BY m.sort_order, m.created_at), '[]'::jsonb))
    FROM cms.mock_tests m WHERE m.status = 'published'
$$;

CREATE OR REPLACE FUNCTION app_private.cms_can_practice(p_actor uuid, p_chapter uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL AND (
        EXISTS (SELECT 1 FROM cms.owners o JOIN cms.chapters ch ON ch.id = p_chapter
                JOIN cms.subjects su ON su.id = ch.subject_id
                WHERE o.user_id = p_actor AND ch.archived_at IS NULL AND su.archived_at IS NULL)
        OR EXISTS (
        SELECT 1 FROM cms.chapters ch JOIN cms.subjects su ON su.id = ch.subject_id
        JOIN cms.course_subjects cs ON cs.subject_id = su.id
        JOIN cms.entitlements e ON e.course_id = cs.course_id
        WHERE ch.id = p_chapter AND ch.archived_at IS NULL AND su.archived_at IS NULL
          AND ch.published_at IS NOT NULL AND su.published_at IS NOT NULL   -- D91: unpublished = no practice
          AND e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())))
$$;

CREATE OR REPLACE FUNCTION app_private.cms_set_item_free(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid, p_free boolean)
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
        IF p_free THEN   -- D91: Free and a price never coexist; marking Free archives the test's prices
            UPDATE cms.mock_price_plans SET archived_at = now(), on_sale = false, version = version + 1, updated_at = now()
             WHERE mock_id = p_id AND archived_at IS NULL;
        END IF;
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

CREATE OR REPLACE FUNCTION app_private.cms_create_mock_plan(p_user uuid, p_session uuid, p_nonce uuid, p_mock uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_mock, NULL);
    pl cms.mock_price_plans;
BEGIN
    INSERT INTO cms.mock_price_plans (mock_id, validity_days, price_paise, original_price_paise, on_sale, sort_order, created_by)
    VALUES (p_mock, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer, (p ->> 'originalPricePaise')::integer,
            coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.mock_price_plans WHERE mock_id = p_mock), actor)
    RETURNING * INTO pl;
    UPDATE cms.mock_tests SET free_for_registered = false, updated_at = now() WHERE id = p_mock AND free_for_registered;   -- D91
    PERFORM app_private.cms_audit(actor, 'create', 'mock_plan', pl.id, jsonb_build_object(
        'mock', p_mock, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale,
        'originalPaise', pl.original_price_paise));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;
