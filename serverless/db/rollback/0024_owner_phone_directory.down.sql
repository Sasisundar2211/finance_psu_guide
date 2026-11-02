-- Rollback of 0024: the directory returns to its 0019 behaviour. Audit rows are kept.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_mask_phone(text)') IS NULL THEN
        RAISE EXCEPTION '0024 is not applied here; nothing to roll back';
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
            OR (p_filter = 'today' AND app_private.ist_day(u."createdAt") = p_today))
       AND (p_pattern IS NULL OR u.email ILIKE p_pattern OR u.name ILIKE p_pattern
            OR (to_jsonb(u) ->> 'phoneNumber') ILIKE p_pattern)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_list(p_user uuid, p_session uuid, p_nonce uuid,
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

DROP FUNCTION app_private.cms_mask_phone(text);

COMMIT;
