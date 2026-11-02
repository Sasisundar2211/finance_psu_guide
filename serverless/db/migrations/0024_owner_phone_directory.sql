-- 0024 — Owner-only verified-phone directory (DECISIONS.md D57; issue #27, D35).
--
-- The Students directory gains a 'phone-verified' filter. Every list row now carries a masked number, built in the database, so
-- a full number leaves only through the existing audited student record. Viewing the filter and every search are audited, because a search also matches on the phone field; the audit row never holds the search text. cms_actor(..., true) keeps
-- all of this owner-only. It reads the phone fields through to_jsonb because neon_auth."user" has them only while Neon Auth's
-- phone-number plugin is enabled; with it off the filter is simply empty. No identity data is copied into our tables.
-- Rollback: db/rollback/0024_owner_phone_directory.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_grant_free_courses()') IS NULL THEN
        RAISE EXCEPTION '0024 requires 0023';
    END IF;
END;
$$;

-- Last four digits only. A short or malformed value is hidden entirely.
CREATE FUNCTION app_private.cms_mask_phone(p text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN p ~ '^\+[0-9]{8,15}$' THEN repeat('•', length(p) - 4) || right(p, 4) WHEN nullif(p, '') IS NULL THEN NULL ELSE '••••' END
$$;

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

REVOKE ALL ON FUNCTION app_private.cms_mask_phone(text) FROM PUBLIC, anonymous, authenticated, psu_worker;

COMMIT;
