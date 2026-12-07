-- 0038 (DECISIONS.md D92): a Free subject, chapter or course never opens a document, chapter or practice set that has its
-- own price; owner analytics gains live summary totals.
--   Audit finding (latent; production had 0 exposures on 2026-12-07): cms_item_covered let a Free subject, a Free chapter
--   or ANY course entitlement — including a Free course's 'free-registered' signup grant — cover a document or chapter that
--   carries its own ₹ price, so cms_can_read opened it; cms_can_practice let the signup grant open practice in a priced
--   chapter. D91 closed the same shape for mock tests.
--   Rule (as D91): a Free subject covers only items with no price on the item or its chapter; a Free chapter only documents
--   with no price of their own; a 'free-registered' course grant only items with no price anywhere in their chain. Paid,
--   owner-granted and purchased access is unchanged. No row changes. Free and a price never coexist on a subject or
--   chapter (marking Free archives its prices; a price clears Free), and a priced chapter under a Free subject is for sale.
--   cms_owner_analytics: adds 'summary' (students, verified, new in range, paying students, active paid access, all-time
--   orders and revenue, published items per homepage pillar). Every existing key is unchanged.
-- Rollback: db/rollback/0038_paid_lock_items_analytics.down.sql (restores the cms_item_covered (0035), cms_can_practice (0037), cms_create_order (0037), cms_set_item_free (0037), cms_set_item_price (0035), cms_owner_analytics (0017) bodies byte-for-byte).
BEGIN;

CREATE OR REPLACE FUNCTION app_private.cms_item_covered(p_actor uuid, p_kind text, p_id uuid)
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
          LEFT JOIN cms.chapters ach ON ach.id = a.chapter_id),
    -- D92: a live price on the item itself / anywhere under the subject (the item, its chapter) / anywhere in the chain.
    pr AS (
        SELECT EXISTS (SELECT 1 FROM cms.item_prices p WHERE p.archived_at IS NULL AND p.target_id = t.asset_id) AS on_asset,
               EXISTS (SELECT 1 FROM cms.item_prices p WHERE p.archived_at IS NULL
                        AND p.target_id IN (t.asset_id, t.chapter_id, CASE p_kind WHEN 'chapter' THEN p_id END)) AS below_subject,
               EXISTS (SELECT 1 FROM cms.item_prices p WHERE p.archived_at IS NULL
                        AND p.target_id IN (t.asset_id, t.chapter_id, CASE p_kind WHEN 'chapter' THEN p_id END, t.subject_id)) AS any_level
          FROM t)
    SELECT p_actor IS NOT NULL AND (
        EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_actor)
        OR EXISTS (SELECT 1 FROM t CROSS JOIN pr WHERE
               (p_kind <> 'subject' AND (
                    (EXISTS (SELECT 1 FROM cms.subjects s WHERE s.id = t.subject_id AND s.free_for_registered)
                     AND NOT pr.any_level)                                              -- D92: Free never opens a priced item
                    OR app_private.cms_item_grant_active(p_actor, t.subject_id)))
            OR (EXISTS (SELECT 1 FROM cms.chapters c WHERE c.id = t.chapter_id AND c.free_for_registered) AND NOT pr.below_subject)
            OR app_private.cms_item_grant_active(p_actor, t.chapter_id)
            OR EXISTS (SELECT 1 FROM cms.entitlements e
                        WHERE e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())
                          AND (e.source <> 'free-registered' OR NOT pr.any_level)       -- D92: as D91 for mock tests
                          AND (EXISTS (SELECT 1 FROM cms.course_assets l WHERE l.course_id = e.course_id AND l.asset_id = t.asset_id)
                               OR EXISTS (SELECT 1 FROM cms.course_subjects cs
                                          WHERE cs.course_id = e.course_id AND cs.subject_id = t.subject_id)))))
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
          AND e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())
          AND (e.source <> 'free-registered' OR NOT EXISTS (SELECT 1 FROM cms.item_prices p      -- D92
                                                          WHERE p.archived_at IS NULL AND p.target_id IN (ch.id, su.id)))))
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
                                WHEN 'chapter' THEN ch.free_for_registered   -- D92: a Free subject no longer frees a priced chapter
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
        PERFORM 1 FROM cms.subjects WHERE id = p_id FOR UPDATE;   -- D92: serialize with cms_set_item_price on the node row
        IF p_free THEN   -- D92: Free and a price never coexist; marking Free archives the node's own prices first
            UPDATE cms.item_prices SET archived_at = now(), on_sale = false, updated_at = now() WHERE target_id = p_id AND archived_at IS NULL;
        END IF;
        UPDATE cms.subjects SET free_for_registered = p_free, updated_at = now() WHERE id = p_id AND archived_at IS NULL;
    ELSIF p_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = p_id FOR UPDATE;   -- D92: serialize with cms_set_item_price on the node row
        IF p_free THEN   -- D92: Free and a price never coexist; marking Free archives the node's own prices first
            UPDATE cms.item_prices SET archived_at = now(), on_sale = false, updated_at = now() WHERE target_id = p_id AND archived_at IS NULL;
        END IF;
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

CREATE OR REPLACE FUNCTION app_private.cms_set_item_price(p_user uuid, p_session uuid, p_nonce uuid, p_kind text, p_id uuid,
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
    IF p_kind = 'subject' THEN      -- D92: lock the node first so a concurrent Free cannot leave Free + a live price
        PERFORM 1 FROM cms.subjects WHERE id = p_id FOR UPDATE;
    ELSIF p_kind = 'chapter' THEN
        PERFORM 1 FROM cms.chapters WHERE id = p_id FOR UPDATE;
    END IF;
    UPDATE cms.item_prices SET price_paise = p_paise, validity_days = p_days, on_sale = p_on_sale, updated_at = now()
     WHERE target_id = p_id AND archived_at IS NULL RETURNING * INTO p;
    IF NOT FOUND THEN
        INSERT INTO cms.item_prices (subject_id, chapter_id, asset_id, price_paise, validity_days, on_sale, created_by)
        VALUES (CASE WHEN p_kind = 'subject' THEN p_id END, CASE WHEN p_kind = 'chapter' THEN p_id END,
                CASE WHEN p_kind = 'asset' THEN p_id END, p_paise, p_days, p_on_sale, actor)
        RETURNING * INTO p;
    END IF;
    IF p_kind = 'subject' THEN      -- D92: a price makes the node Paid at once
        UPDATE cms.subjects SET free_for_registered = false, updated_at = now() WHERE id = p_id AND free_for_registered;
    ELSIF p_kind = 'chapter' THEN
        UPDATE cms.chapters SET free_for_registered = false, updated_at = now() WHERE id = p_id AND free_for_registered;
    END IF;
    PERFORM app_private.cms_audit(actor, 'set_price', 'plan', p.id, app_private.cms_item_price_json(p));
    RETURN app_private.cms_item_price_json(p);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_owner_analytics(p_user uuid, p_session uuid, p_nonce uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    today date := app_private.analytics_today();
    t0 timestamptz;
    t1 timestamptz;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 365 THEN
        RAISE EXCEPTION 'INVALID_RANGE' USING ERRCODE = '22023';
    END IF;
    t0 := p_from::timestamp AT TIME ZONE 'Asia/Kolkata';
    t1 := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
    RETURN jsonb_build_object(
      'range', jsonb_build_object('from', p_from, 'to', p_to, 'today', today),
      'collection', jsonb_build_object('hasEvents', EXISTS (SELECT 1 FROM cms.analytics_daily),
                                       'firstDay', (SELECT min(day) FROM cms.analytics_daily),
                                       'sessionRetentionDays', 90),
      'kpis', jsonb_build_object(
          'visitorsToday', (SELECT count(*) FROM cms.analytics_sessions WHERE day = today),
          'visitors7', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day > today - 7),
          'visitors30', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day > today - 30),
          'activeToday', (SELECT count(*) FROM cms.analytics_active_users WHERE day = today),
          'registrationsToday', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.ist_day(u."createdAt") = today),
          'verifiedStudents', (SELECT count(*) FROM neon_auth."user" u WHERE u."emailVerified"
                                 AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))),
      'series', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'day', d.day,
          'pageViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily a WHERE a.day = d.day AND a.event = 'page_view'),
          'sessions', (SELECT count(*) FROM cms.analytics_sessions s WHERE s.day = d.day),
          'activeUsers', (SELECT count(*) FROM cms.analytics_active_users x WHERE x.day = d.day),
          'registrations', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.ist_day(u."createdAt") = d.day),
          'mockStarts', (SELECT count(*) FROM cms.mock_attempts m WHERE m.started_at >= d.day::timestamp AT TIME ZONE 'Asia/Kolkata'
                           AND m.started_at < (d.day + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          'mockCompletions', (SELECT count(*) FROM cms.mock_attempts m WHERE m.submitted_at >= d.day::timestamp AT TIME ZONE 'Asia/Kolkata'
                                AND m.submitted_at < (d.day + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          'feedback', (SELECT count(*) FROM cms.feedback f WHERE app_private.ist_day(f.created_at) = d.day),
          'reviews', (SELECT count(*) FROM cms.reviews r WHERE app_private.ist_day(r.created_at) = d.day)) ORDER BY d.day), '[]'::jsonb)
          FROM (SELECT g::date AS day FROM generate_series(p_from, p_to, interval '1 day') g) d),
      'traffic', jsonb_build_object(
          'pageViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to),
          'uniqueSessions', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day BETWEEN p_from AND p_to),
          'returningPct', (SELECT CASE WHEN count(*) = 0 THEN NULL
                                       ELSE round(100.0 * count(*) FILTER (WHERE is_returning) / count(*), 1) END
                           FROM cms.analytics_sessions WHERE day BETWEEN p_from AND p_to),
          'topPages', (SELECT coalesce(jsonb_agg(jsonb_build_object('path', path, 'views', v) ORDER BY v DESC, path), '[]'::jsonb)
                       FROM (SELECT path, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                             GROUP BY path ORDER BY v DESC, path LIMIT 10) x),
          'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', device, 'n', v) ORDER BY v DESC), '[]'::jsonb)
                      FROM (SELECT device, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                            GROUP BY device) x),
          'referrers', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', referrer, 'n', v) ORDER BY v DESC), '[]'::jsonb)
                        FROM (SELECT referrer, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                              GROUP BY referrer) x)),
      -- D92: live totals for the summary cards. Students exclude the owner accounts; "paying" = an active paid grant now.
      'summary', jsonb_build_object(
          'students', (SELECT count(*) FROM neon_auth."user" u WHERE NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id)),
          'verified', (SELECT count(*) FROM neon_auth."user" u WHERE u."emailVerified"
                         AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id)),
          'newInRange', (SELECT count(*) FROM neon_auth."user" u WHERE u."createdAt" >= t0 AND u."createdAt" < t1
                           AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id)),
          'payingStudents', (SELECT count(DISTINCT x.user_id) FROM (
                SELECT user_id FROM cms.entitlements WHERE source = 'payment' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
                UNION ALL SELECT user_id FROM cms.mock_entitlements WHERE source = 'payment' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
                UNION ALL SELECT user_id FROM cms.item_entitlements WHERE expires_at > now()) x
              WHERE NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = x.user_id)),
          'activePaid', jsonb_build_object(
              'courses', (SELECT count(*) FROM cms.entitlements WHERE source = 'payment' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())),
              'mocks', (SELECT count(*) FROM cms.mock_entitlements WHERE source = 'payment' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())),
              'items', (SELECT count(*) FROM cms.item_entitlements WHERE expires_at > now())),
          'ordersAllTime', (SELECT count(*) FROM cms.orders WHERE status = 'verified'),
          'revenueAllTimePaise', (SELECT coalesce(sum(amount_paise), 0) FROM cms.orders WHERE status = 'verified'),
          -- The homepage's own counts (home-content.js pillarCounts) over the same public functions it reads.
          'pillars', (SELECT jsonb_build_object(
                'studyResources', count(*) FILTER (WHERE a->>'kind' IN ('STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF')
                                                     OR (a->>'kind' = 'MCQ_PDF' AND coalesce(a->>'subjectTitle', '') !~ '^Model Question Sets(\s+[—–-]\s+.+)?$')),
                'previousPapers', count(*) FILTER (WHERE a->>'kind' = 'PAPER_PDF'),
                'modelQuestionSets', count(DISTINCT a->>'chapterId') FILTER (WHERE a->>'kind' = 'MCQ_PDF' AND a->>'chapterId' IS NOT NULL
                                                     AND coalesce(a->>'subjectTitle', '') ~ '^Model Question Sets(\s+[—–-]\s+.+)?$'),
                'mockTests', jsonb_array_length(coalesce(app_private.cms_public_mocks()->'mocks', '[]'::jsonb)))
              FROM jsonb_array_elements(coalesce(app_private.cms_published_catalog(), '[]'::jsonb)) a)),
      'users', jsonb_build_object(
          'registrations', (SELECT count(*) FROM neon_auth."user" u WHERE u."createdAt" >= t0 AND u."createdAt" < t1),
          'verified', (SELECT count(*) FROM neon_auth."user" u WHERE u."emailVerified"),
          'unverified', (SELECT count(*) FROM neon_auth."user" u WHERE NOT u."emailVerified"),
          'dau', (SELECT count(*) FROM cms.analytics_active_users WHERE day = today),
          'wau', (SELECT count(DISTINCT user_id) FROM cms.analytics_active_users WHERE day > today - 7),
          'mau', (SELECT count(DISTINCT user_id) FROM cms.analytics_active_users WHERE day > today - 30),
          'withCourseAccess', (SELECT count(DISTINCT user_id) FROM cms.entitlements WHERE revoked_at IS NULL),
          'withMockActivity', (SELECT count(DISTINCT user_id) FROM cms.mock_attempts WHERE started_at >= t0 AND started_at < t1)),
      'content', jsonb_build_object(
          'courseViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'course_view' AND day BETWEEN p_from AND p_to),
          'blogViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'blog_view' AND day BETWEEN p_from AND p_to),
          'resourceOpens', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'resource_open' AND day BETWEEN p_from AND p_to),
          'topCourses', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', c.title, 'views', x.v) ORDER BY x.v DESC, c.title), '[]'::jsonb)
                         FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'course_view' AND day BETWEEN p_from AND p_to
                               GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.courses c ON c.id = x.target),
          'topResources', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'kind', a.kind, 'opens', x.v) ORDER BY x.v DESC, a.title), '[]'::jsonb)
                           FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'resource_open' AND day BETWEEN p_from AND p_to
                                 GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.assets a ON a.id = x.target),
          'topChapters', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', ch.title, 'starts', x.v) ORDER BY x.v DESC, ch.title), '[]'::jsonb)
                          FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'practice_start' AND day BETWEEN p_from AND p_to
                                GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.chapters ch ON ch.id = x.target),
          'catalogue', jsonb_build_object(
              'publishedCourses', (SELECT count(*) FROM cms.courses WHERE status = 'published'),
              'chapters', (SELECT count(*) FROM cms.chapters WHERE archived_at IS NULL),
              'publishedResources', (SELECT count(*) FROM cms.assets WHERE state = 'published'),
              'draftResources', (SELECT count(*) FROM cms.assets WHERE state = 'draft'),
              'publishedMocks', (SELECT count(*) FROM cms.mock_tests WHERE status = 'published'),
              'publishedPractice', (SELECT count(*) FROM cms.practice_questions WHERE state = 'published'),
              'publishedPosts', (SELECT count(*) FROM cms.blog_posts WHERE status = 'published'))),
      'learning', jsonb_build_object(
          'practiceStarts', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'practice_start' AND day BETWEEN p_from AND p_to),
          'mockStarts', (SELECT count(*) FROM cms.mock_attempts WHERE started_at >= t0 AND started_at < t1),
          'mockCompletions', (SELECT count(*) FROM cms.mock_attempts WHERE submitted_at >= t0 AND submitted_at < t1)),
      'payments', jsonb_build_object(
          'checkoutStarts', (SELECT count(*) FROM cms.orders WHERE created_at >= t0 AND created_at < t1),
          'verifiedOrders', (SELECT count(*) FROM cms.orders WHERE status = 'verified' AND verified_at >= t0 AND verified_at < t1),
          'revenuePaise', (SELECT sum(amount_paise) FROM cms.orders WHERE status = 'verified' AND verified_at >= t0 AND verified_at < t1)),
      'reviews', jsonb_build_object(
          'received', (SELECT count(*) FROM cms.reviews WHERE created_at >= t0 AND created_at < t1),
          'total', (SELECT count(*) FROM cms.reviews),
          'averagePublished', (SELECT round(avg(rating)::numeric, 2) FROM cms.reviews WHERE status = 'published'),
          'distribution', (SELECT jsonb_agg(jsonb_build_object('rating', g, 'n',
                                    (SELECT count(*) FROM cms.reviews r WHERE r.rating = g AND r.status <> 'rejected')) ORDER BY g)
                           FROM generate_series(1, 5) g),
          'pending', (SELECT count(*) FROM cms.reviews WHERE status = 'pending'),
          'queue', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'course', c.title, 'rating', r.rating, 'body', r.body,
                                    'status', r.status, 'version', r.version, 'createdAt', r.created_at) ORDER BY r.created_at), '[]'::jsonb)
                    FROM (SELECT * FROM cms.reviews WHERE status = 'pending' ORDER BY created_at LIMIT 50) r
                    JOIN cms.courses c ON c.id = r.course_id),
          'recent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'course', c.title, 'rating', r.rating, 'body', r.body,
                                     'status', r.status, 'version', r.version, 'createdAt', r.created_at) ORDER BY r.created_at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM cms.reviews WHERE status <> 'pending' ORDER BY created_at DESC LIMIT 20) r
                     JOIN cms.courses c ON c.id = r.course_id),
          'byCourse', (SELECT coalesce(jsonb_agg(jsonb_build_object('course', c.title, 'count', x.cnt, 'average', x.avg) ORDER BY x.cnt DESC, c.title), '[]'::jsonb)
                       FROM (SELECT course_id, count(*) cnt, round(avg(rating)::numeric, 2) avg FROM cms.reviews
                             WHERE status = 'published' GROUP BY course_id) x JOIN cms.courses c ON c.id = x.course_id)),
      'feedback', jsonb_build_object(
          'received', (SELECT count(*) FROM cms.feedback WHERE created_at >= t0 AND created_at < t1),
          'total', (SELECT count(*) FROM cms.feedback),
          'unresolved', (SELECT count(*) FROM cms.feedback WHERE status <> 'RESOLVED'),
          'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', category, 'n', cnt) ORDER BY cnt DESC, category), '[]'::jsonb)
                         FROM (SELECT category, count(*) cnt FROM cms.feedback WHERE created_at >= t0 AND created_at < t1 GROUP BY category) x),
          'recent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'category', f.category, 'message', f.message,
                                     'status', f.status, 'version', f.version, 'createdAt', f.created_at) ORDER BY f.created_at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM cms.feedback ORDER BY (status = 'RESOLVED'), created_at DESC LIMIT 30) f)),
      'demographics', jsonb_build_object(
          'age', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', age_bracket, 'n', cnt))
                   FROM (SELECT age_bracket, count(*) cnt FROM public.profiles WHERE age_bracket IS NOT NULL GROUP BY age_bracket) x)),
          'employment', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', employment_status, 'n', cnt))
                   FROM (SELECT employment_status, count(*) cnt FROM public.profiles WHERE employment_status IS NOT NULL GROUP BY employment_status) x)),
          'examInterest', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', k, 'n', cnt))
                   FROM (SELECT lower(exam_interest) k, count(*) cnt FROM public.profiles WHERE exam_interest IS NOT NULL GROUP BY lower(exam_interest)) x)))
    );
END;
$$;

COMMIT;
