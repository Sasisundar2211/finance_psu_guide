-- 0028 — Student profile completion after sign-up (DECISIONS.md D63; REQ-ACC-01/04 extension; owner view REQ-CMS-08/D44).
--
-- The client replaced phone-OTP sign-up (D62, cancelled) with Google sign-up followed by a required profile form:
-- full name, e-mail (read-only, from the verified sign-in identity), mobile number, qualification and "how did you
-- hear about us". Numbered 0028 so it never shares a number with the cancelled D62 0026 and sorts after the
-- development-only 0027.
--
--   * public.profiles gains five nullable columns. Existing rows are untouched (NULL = not answered yet), so every
--     existing student, entitlement, order and session keeps working; the browser asks them to complete the form.
--   * The e-mail is never stored or accepted here: it is always read from neon_auth."user" (verified by Google or by
--     the e-mail link — an unverified account cannot claim a session, 0001).
--   * Mobile: a 10-digit Indian mobile stored as E.164 (+91…). It is NOT verified by OTP and is labelled so.
--   * Students reach the data only through two SECURITY DEFINER RPCs behind require_current_session() (D20): their own
--     row, current session only. Owners see the fields in the existing owner-only directory (mobile masked in the
--     list, full in the audited student record — D57).
-- Rollback: db/rollback/0028_student_profile_completion.down.sql (refuses to drop answers that were already given).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_mask_phone(text)') IS NULL
       OR to_regprocedure('app_private.require_current_session()') IS NULL THEN
        RAISE EXCEPTION '0028 requires 0024 (owner phone directory) and 0001 (profiles)';
    END IF;
END;
$$;

-- Option codes are a retained implementation choice pending client confirmation (D63); the form's <select> lists
-- the same codes (test/profile-completion.test.js keeps the two in step).
ALTER TABLE public.profiles
    ADD COLUMN full_name text
        CONSTRAINT profiles_full_name_check CHECK (length(full_name) BETWEEN 2 AND 100 AND full_name !~ '[[:cntrl:]]'),
    ADD COLUMN mobile text
        CONSTRAINT profiles_mobile_check CHECK (mobile ~ '^\+91[6-9][0-9]{9}$'),
    ADD COLUMN qualification text
        CONSTRAINT profiles_qualification_check CHECK (qualification IN
            ('CA', 'CMA', 'CS', 'MBA_FINANCE', 'MCOM', 'BCOM', 'PURSUING', 'OTHER')),
    ADD COLUMN referral_source text
        CONSTRAINT profiles_referral_source_check CHECK (referral_source IN
            ('GOOGLE', 'YOUTUBE', 'INSTAGRAM', 'TELEGRAM', 'WHATSAPP', 'LINKEDIN', 'FRIEND', 'OTHER')),
    ADD COLUMN profile_completed_at timestamptz,
    ADD CONSTRAINT profiles_completion_check CHECK (profile_completed_at IS NULL
        OR (full_name IS NOT NULL AND mobile IS NOT NULL AND qualification IS NOT NULL AND referral_source IS NOT NULL));

-- The caller's own form state. fullName falls back to the sign-in name (Google's profile name) as an editable prefill.
-- required: a student whose form is not complete yet; never an owner (owners are not students).
CREATE FUNCTION app_private.my_student_profile()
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

-- Save (or later edit) the caller's answers. Returns ok | invalid_name | invalid_mobile | invalid_qualification |
-- invalid_referral, so the form can say which field to fix. Lock first (D11.2 discipline) so two tabs serialize.
CREATE FUNCTION app_private.complete_my_profile(p_full_name text, p_mobile text, p_qualification text, p_referral text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    v_name text := regexp_replace(trim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
    v_mob text := regexp_replace(coalesce(p_mobile, ''), '[\s-]', '', 'g');
BEGIN
    PERFORM 1 FROM public.profiles WHERE user_id = uid FOR UPDATE;
    IF length(v_name) NOT BETWEEN 2 AND 100 OR v_name ~ '[[:cntrl:]]' OR v_name !~ '[[:alpha:]]' THEN
        RETURN 'invalid_name';
    END IF;
    -- Accept 9876543210, 09876543210, 919876543210 and +919876543210 (spaces/dashes ignored); store E.164.
    v_mob := CASE WHEN v_mob ~ '^[6-9][0-9]{9}$' THEN '+91' || v_mob
                WHEN v_mob ~ '^0[6-9][0-9]{9}$' THEN '+91' || substr(v_mob, 2)
                WHEN v_mob ~ '^91[6-9][0-9]{9}$' THEN '+' || v_mob
                ELSE v_mob END;
    IF v_mob !~ '^\+91[6-9][0-9]{9}$' THEN
        RETURN 'invalid_mobile';
    END IF;
    IF p_qualification IS NULL OR p_qualification NOT IN ('CA', 'CMA', 'CS', 'MBA_FINANCE', 'MCOM', 'BCOM', 'PURSUING', 'OTHER') THEN
        RETURN 'invalid_qualification';
    END IF;
    IF p_referral IS NULL OR p_referral NOT IN ('GOOGLE', 'YOUTUBE', 'INSTAGRAM', 'TELEGRAM', 'WHATSAPP', 'LINKEDIN', 'FRIEND', 'OTHER') THEN
        RETURN 'invalid_referral';
    END IF;
    UPDATE public.profiles
       SET full_name = v_name, mobile = v_mob, qualification = p_qualification, referral_source = p_referral,
           profile_completed_at = coalesce(profile_completed_at, now()), updated_at = now()
     WHERE user_id = uid;
    RETURN 'ok';
END;
$$;

CREATE FUNCTION public.my_student_profile()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_student_profile() $$;

CREATE FUNCTION public.complete_my_profile(p_full_name text, p_mobile text, p_qualification text, p_referral text)
RETURNS text
LANGUAGE sql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.complete_my_profile(p_full_name, p_mobile, p_qualification, p_referral) $$;

-- Owner directory (0024 bodies + the profile fields). Search also matches the profile name and mobile; a search is
-- already audited (0024) because it can match a phone number.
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
            OR (to_jsonb(u) ->> 'phoneNumber') ILIKE p_pattern
            OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id
                       AND (p.full_name ILIKE p_pattern OR p.mobile ILIKE p_pattern)))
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

-- 0019 body + the profile fields (full mobile: this record is the audited owner view, D57).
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

REVOKE ALL ON FUNCTION
    app_private.my_student_profile(), app_private.complete_my_profile(text, text, text, text),
    public.my_student_profile(), public.complete_my_profile(text, text, text, text)
FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION
    app_private.my_student_profile(), app_private.complete_my_profile(text, text, text, text),
    public.my_student_profile(), public.complete_my_profile(text, text, text, text)
TO authenticated;

COMMIT;
