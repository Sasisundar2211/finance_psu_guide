-- Rollback of 0028: the owner directory returns to its 0024 list and 0019 record; the two student RPCs are dropped.
-- The five profile columns are dropped only while no student has answered: once answers exist this refuses, so a
-- rollback can never silently delete student data (D28). A code-only rollback (promote the previous Pages deployment)
-- needs no database rollback: the old pages never call the new RPCs and ignore the extra directory fields.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.complete_my_profile(text, text, text, text)') IS NULL THEN
        RAISE EXCEPTION '0028 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE full_name IS NOT NULL OR mobile IS NOT NULL
               OR qualification IS NOT NULL OR referral_source IS NOT NULL OR profile_completed_at IS NOT NULL) THEN
        RAISE EXCEPTION '0028 rollback refused: students have saved profile answers; export them and get a client-confirmed retention decision first';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.cms_student_matches(u neon_auth."user", p_filter text, p_pattern text, p_today date)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT (p_filter = 'all'
            OR (p_filter = 'verified' AND u."emailVerified"
                AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))
            OR (p_filter = 'today' AND app_private.ist_day(u."createdAt") = p_today)
            OR (p_filter = 'phone-verified' AND (to_jsonb(u) ->> 'phoneNumberVerified') = 'true'
                AND nullif(to_jsonb(u) ->> 'phoneNumber', '') IS NOT NULL))
       AND (p_pattern IS NULL OR u.email ILIKE p_pattern OR u.name ILIKE p_pattern
            OR (to_jsonb(u) ->> 'phoneNumber') ILIKE p_pattern)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_list(p_user uuid, p_session uuid, p_nonce uuid,
                                             p_filter text, p_query text, p_offset integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER   -- writes the audit row for a phone view
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid;
    q text := trim(coalesce(p_query, ''));
    pattern text;
    today date := app_private.analytics_today();
BEGIN
    actor := app_private.cms_actor(p_user, p_session, p_nonce, true);
    IF coalesce(p_filter, '') NOT IN ('all', 'verified', 'today', 'phone-verified') THEN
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
    IF p_filter = 'phone-verified' OR q <> '' THEN  -- a search can match on the phone field, so it is audited too
        PERFORM app_private.cms_audit(actor, 'phone-directory-view', 'student', actor, jsonb_build_object('offset', p_offset, 'searched', q <> ''));
    END IF;
    RETURN jsonb_build_object(
        'filter', p_filter, 'offset', p_offset, 'limit', 25, 'today', today,
        'total', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.cms_student_matches(u, p_filter, pattern, today)),
        'items', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', u.id, 'email', u.email, 'name', nullif(trim(u.name), ''),
                       'phone', app_private.cms_mask_phone(to_jsonb(u) ->> 'phoneNumber'),
                       'phoneVerified', (to_jsonb(u) ->> 'phoneNumberVerified') = 'true',
                       'emailVerified', u."emailVerified", 'createdAt', u."createdAt",
                       'isOwner', EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))
                   ORDER BY u."createdAt" DESC, u.id)
            FROM (SELECT * FROM neon_auth."user" u
                  WHERE app_private.cms_student_matches(u, p_filter, pattern, today)
                  ORDER BY u."createdAt" DESC, u.id LIMIT 25 OFFSET p_offset) u), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_detail(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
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

DROP FUNCTION public.my_student_profile(), public.complete_my_profile(text, text, text, text),
    app_private.my_student_profile(), app_private.complete_my_profile(text, text, text, text);

ALTER TABLE public.profiles
    DROP CONSTRAINT profiles_completion_check,
    DROP COLUMN profile_completed_at, DROP COLUMN referral_source, DROP COLUMN qualification,
    DROP COLUMN mobile, DROP COLUMN full_name;

COMMIT;
