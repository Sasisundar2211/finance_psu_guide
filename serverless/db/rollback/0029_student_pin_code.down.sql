-- Rollback of 0029: my_student_profile() and the owner directory return to their 0028 bodies; the 5-argument
-- complete_my_profile is dropped (the 0028 4-argument save is untouched by 0029 and stays). The pin_code column is
-- dropped only while no student has saved a PIN: once PINs exist this refuses, so a rollback can never silently delete
-- student data (D28). A code-only rollback (promote the D66 Pages deployment) needs no database rollback: the D66
-- pages read only "required" and call the 4-argument save, both unchanged by 0029.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.complete_my_profile(text, text, text, text, text)') IS NULL THEN
        RAISE EXCEPTION '0029 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE pin_code IS NOT NULL) THEN
        RAISE EXCEPTION '0029 rollback refused: students have saved PIN codes; export them and get a client-confirmed retention decision first';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.my_student_profile()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    RETURN (
        SELECT jsonb_build_object(
                   'fullName', coalesce(p.full_name, nullif(trim(u.name), '')),
                   'email', u.email,
                   'mobile', p.mobile,
                   'qualification', p.qualification,
                   'referralSource', p.referral_source,
                   'completedAt', p.profile_completed_at,
                   'required', p.profile_completed_at IS NULL
                               AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = uid))
        FROM public.profiles p JOIN neon_auth."user" u ON u.id = p.user_id
        WHERE p.user_id = uid);
END;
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
                       'isOwner', EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id),
                       'fullName', p.full_name,
                       'mobile', app_private.cms_mask_phone(p.mobile),
                       'qualification', p.qualification, 'referralSource', p.referral_source,
                       'profileComplete', p.profile_completed_at IS NOT NULL)
                   ORDER BY u."createdAt" DESC, u.id)
            FROM (SELECT * FROM neon_auth."user" u
                  WHERE app_private.cms_student_matches(u, p_filter, pattern, today)
                  ORDER BY u."createdAt" DESC, u.id LIMIT 25 OFFSET p_offset) u
            LEFT JOIN public.profiles p ON p.user_id = u.id), '[]'::jsonb));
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
        'fullName', p.full_name, 'mobile', p.mobile, 'qualification', p.qualification,
        'referralSource', p.referral_source, 'profileCompletedAt', p.profile_completed_at,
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

DROP FUNCTION public.complete_my_profile(text, text, text, text, text),
    app_private.complete_my_profile(text, text, text, text, text);

ALTER TABLE public.profiles DROP COLUMN pin_code;

COMMIT;
