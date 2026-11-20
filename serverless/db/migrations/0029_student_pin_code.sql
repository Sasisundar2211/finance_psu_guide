-- 0029 — PIN Code on the student profile form (GitHub issue #47; DECISIONS.md D67; REQ-ACC-01/04 extension, REQ-CMS-08).
--
-- Additive only; 0028 is not modified. Backward compatible in both directions during a release:
--   * public.profiles gains one nullable column, pin_code text: a six-digit Indian postal PIN (first digit 1–9), kept
--     as text so it is never reformatted as a number. Existing rows stay NULL; nothing else on the row changes.
--   * my_student_profile() keeps "required" exactly as 0028 defined it, so the D66 pages (which only read "required")
--     never loop on a PIN they cannot save. It adds "pinCode" and "pinCodeRequired"; the new pages ask for the form
--     when either flag is true, so existing students are asked for the missing PIN on their next sign-in, with their
--     other answers prefilled and kept.
--   * complete_my_profile(4 args) is left untouched for the D66 pages. A new 5-argument overload validates the PIN,
--     then runs the 0028 save unchanged and stores the PIN only if that save succeeded (one transaction, row locked).
--   * The owner directory list and the audited student record show the PIN, behind the same owner check and audit.
-- Rollback: db/rollback/0029_student_pin_code.down.sql (refuses to drop PINs that students have already saved).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.complete_my_profile(text, text, text, text)') IS NULL THEN
        RAISE EXCEPTION '0029 requires 0028 (student profile completion)';
    END IF;
END;
$$;

ALTER TABLE public.profiles
    ADD COLUMN pin_code text CONSTRAINT profiles_pin_code_check CHECK (pin_code ~ '^[1-9][0-9]{5}$');

-- 0028 body + pinCode / pinCodeRequired ("required" itself is unchanged; see header).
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
                   'pinCode', p.pin_code,
                   'completedAt', p.profile_completed_at,
                   'required', p.profile_completed_at IS NULL
                               AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = uid),
                   'pinCodeRequired', p.pin_code IS NULL
                                      AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = uid))
        FROM public.profiles p JOIN neon_auth."user" u ON u.id = p.user_id
        WHERE p.user_id = uid);
END;
$$;

-- Returns invalid_pin_code, or whatever the 0028 save returns (ok | invalid_name | invalid_mobile |
-- invalid_qualification | invalid_referral). Nothing is saved unless every field, the PIN included, is valid.
CREATE FUNCTION app_private.complete_my_profile(p_full_name text, p_mobile text, p_qualification text, p_referral text,
                                                p_pin_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    v_pin text := regexp_replace(coalesce(p_pin_code, ''), '\s', '', 'g');
    result text;
BEGIN
    PERFORM 1 FROM public.profiles WHERE user_id = uid FOR UPDATE;
    IF v_pin !~ '^[1-9][0-9]{5}$' THEN
        RETURN 'invalid_pin_code';
    END IF;
    result := app_private.complete_my_profile(p_full_name, p_mobile, p_qualification, p_referral);
    IF result = 'ok' THEN
        UPDATE public.profiles SET pin_code = v_pin, updated_at = now() WHERE user_id = uid;
    END IF;
    RETURN result;
END;
$$;

CREATE FUNCTION public.complete_my_profile(p_full_name text, p_mobile text, p_qualification text, p_referral text,
                                           p_pin_code text)
RETURNS text
LANGUAGE sql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.complete_my_profile(p_full_name, p_mobile, p_qualification, p_referral, p_pin_code) $$;

-- 0028 list body + pinCode.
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
                       'pinCode', p.pin_code,
                       'profileComplete', p.profile_completed_at IS NOT NULL)
                   ORDER BY u."createdAt" DESC, u.id)
            FROM (SELECT * FROM neon_auth."user" u
                  WHERE app_private.cms_student_matches(u, p_filter, pattern, today)
                  ORDER BY u."createdAt" DESC, u.id LIMIT 25 OFFSET p_offset) u
            LEFT JOIN public.profiles p ON p.user_id = u.id), '[]'::jsonb));
END;
$$;

-- 0028 record body + pinCode (same owner check and audit row).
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
        'referralSource', p.referral_source, 'pinCode', p.pin_code, 'profileCompletedAt', p.profile_completed_at,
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
    app_private.complete_my_profile(text, text, text, text, text), public.complete_my_profile(text, text, text, text, text)
FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION
    app_private.complete_my_profile(text, text, text, text, text), public.complete_my_profile(text, text, text, text, text)
TO authenticated;

COMMIT;
