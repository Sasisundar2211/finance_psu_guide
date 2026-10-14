-- 0019 — Owner student directory filters and read-only student details (REQ-CMS-08 extension; DECISIONS.md D44).
--
-- ADDITIVE ONLY: two owner-only functions and one more audit target. No table, row or column is created or changed.
--   cms_student_list   — server-side filtered + paginated directory: filter 'all' | 'verified' | 'today', optional
--                        search (e-mail, name, or phone when the auth schema records one), 25 per page. 'verified' and
--                        'today' are EXACTLY the owner Analytics tiles "Total verified students" and "New
--                        registrations today" (0017: e-mail verified and not an owner; IST calendar day).
--   cms_student_detail — one student's read-only record from the existing sources of truth: neon_auth."user",
--                        public.profiles, cms.entitlements / mock_entitlements (same JSON as the Students tab) and
--                        cms.orders (summary columns only). Every view is audited (target 'student', action 'view').
-- Phone: neon_auth."user" has no phone column unless Neon Auth's phone-number plugin (D35) is enabled; the functions
-- read it through to_jsonb(), so they work either way and never invent a value. Never returned: passwords, tokens,
-- session ids or nonces, IP addresses, user agents, OAuth or Razorpay identifiers.
-- Rollback: db/rollback/0019_owner_student_details.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.analytics_today()') IS NULL
       OR to_regprocedure('app_private.cms_student_mock_access(uuid, uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION '0019 requires 0017 (analytics day helpers) and 0009 (mock access)';
    END IF;
END;
$$;

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement',
    'review', 'feedback', 'student'));

-- One predicate for the count and the page, so the total always matches the rows.
CREATE FUNCTION app_private.cms_student_matches(u neon_auth."user", p_filter text, p_pattern text, p_today date)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT (p_filter = 'all'
            OR (p_filter = 'verified' AND u."emailVerified"
                AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))
            OR (p_filter = 'today' AND app_private.ist_day(u."createdAt") = p_today))
       AND (p_pattern IS NULL OR u.email ILIKE p_pattern OR u.name ILIKE p_pattern
            OR (to_jsonb(u) ->> 'phoneNumber') ILIKE p_pattern)
$$;

CREATE FUNCTION app_private.cms_student_list(p_user uuid, p_session uuid, p_nonce uuid,
                                             p_filter text, p_query text, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    q text := trim(coalesce(p_query, ''));
    pattern text;
    today date := app_private.analytics_today();
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    IF coalesce(p_filter, '') NOT IN ('all', 'verified', 'today') THEN
        RAISE EXCEPTION 'INVALID_FILTER' USING ERRCODE = 'PSU09';
    END IF;
    IF q <> '' AND (length(q) < 2 OR length(q) > 254) THEN
        RAISE EXCEPTION 'QUERY_TOO_SHORT' USING ERRCODE = 'PSU09';
    END IF;
    IF p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
        RAISE EXCEPTION 'INVALID_OFFSET' USING ERRCODE = 'PSU09';
    END IF;
    IF q <> '' THEN
        pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    END IF;
    RETURN jsonb_build_object(
        'filter', p_filter, 'offset', p_offset, 'limit', 25, 'today', today,
        'total', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.cms_student_matches(u, p_filter, pattern, today)),
        'items', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', u.id, 'email', u.email, 'name', nullif(trim(u.name), ''),
                       'phone', nullif(to_jsonb(u) ->> 'phoneNumber', ''),
                       'emailVerified', u."emailVerified", 'createdAt', u."createdAt",
                       'isOwner', EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))
                   ORDER BY u."createdAt" DESC, u.id)
            FROM (SELECT * FROM neon_auth."user" u
                  WHERE app_private.cms_student_matches(u, p_filter, pattern, today)
                  ORDER BY u."createdAt" DESC, u.id LIMIT 25 OFFSET p_offset) u), '[]'::jsonb));
END;
$$;

CREATE FUNCTION app_private.cms_student_detail(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER   -- writes the audit row
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    u neon_auth."user";
    j jsonb;
    p public.profiles;
BEGIN
    SELECT * INTO u FROM neon_auth."user" WHERE id = p_student;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    j := to_jsonb(u);
    SELECT * INTO p FROM public.profiles WHERE user_id = p_student;
    PERFORM app_private.cms_audit(actor, 'view', 'student', p_student, '{}'::jsonb);
    RETURN jsonb_build_object(
        'id', u.id, 'email', u.email, 'name', nullif(trim(u.name), ''), 'username', p.username,
        'emailVerified', u."emailVerified",
        'phoneRecorded', j ? 'phoneNumber',                         -- false: this auth schema has no phone field
        'phone', nullif(j ->> 'phoneNumber', ''),
        'phoneVerified', CASE WHEN j ? 'phoneNumberVerified' THEN (j ->> 'phoneNumberVerified')::boolean END,
        'registeredAt', u."createdAt",
        'lastSignInAt', p.active_session_created_at,               -- newest claimed session (D20)
        'suspended', coalesce((j ->> 'banned')::boolean, false)
                     AND (j ->> 'banExpires' IS NULL OR (j ->> 'banExpires')::timestamptz > now()),
        'suspendedUntil', j ->> 'banExpires',
        'isOwner', EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id),
        'courses', coalesce((SELECT jsonb_agg(app_private.cms_entitlement_json(e) ORDER BY e.granted_at DESC)
                             FROM cms.entitlements e WHERE e.user_id = p_student), '[]'::jsonb),
        'mocks', app_private.cms_student_mock_access(p_user, p_session, p_nonce, p_student),
        'orders', coalesce((SELECT jsonb_agg(jsonb_build_object(
                                'product', o.product_title, 'type', o.target_type, 'amountPaise', o.amount_paise,
                                'currency', o.currency, 'status', o.status, 'validityDays', o.validity_days,
                                'createdAt', o.created_at, 'verifiedAt', o.verified_at) ORDER BY o.created_at DESC)
                            FROM (SELECT * FROM cms.orders WHERE user_id = p_student
                                  ORDER BY created_at DESC LIMIT 50) o), '[]'::jsonb));
END;
$$;

REVOKE EXECUTE ON FUNCTION
    app_private.cms_student_matches(neon_auth."user", text, text, date),
    app_private.cms_student_list(uuid, uuid, uuid, text, text, integer),
    app_private.cms_student_detail(uuid, uuid, uuid, uuid)
FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.cms_student_list(uuid, uuid, uuid, text, text, integer),
    app_private.cms_student_detail(uuid, uuid, uuid, uuid)
TO psu_worker;

COMMIT;
