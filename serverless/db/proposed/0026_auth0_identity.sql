-- PROPOSED 0026 — Auth0 identities beside Neon Auth (D62 proof of concept; NOT approved, never applied by
-- neon_dev.py / neon_prod.py, which read db/migrations/ only). Tested on a throwaway PostgreSQL 18.
--
-- 1. public.principal holds every internal user id. It is seeded with every neon_auth."user".id, so no existing id
--    changes and no student row moves. Every foreign key to neon_auth."user" moves to principal; the original
--    definitions are saved for the rollback. New Neon Auth users still get a principal (autofill trigger).
-- 2. app_private.identity_link maps an Auth0 phone subject ("sms|…") to one principal; a phone number belongs to at
--    most one principal and never merges into another account. Google stays on Neon Auth only (D62-2).
-- 3. app_private.ext_session: server-side sessions for Auth0 logins (only the SHA-256 of the cookie token is kept).
--    a0_sign_in claims the single active session in profiles exactly as claim_session does (D20), so the newest
--    login wins and the profiles trigger records the displaced nonce. Inserting the profile fires 0023's free grant.
-- 4. cms_actor accepts a live ext_session as well as a live neon_auth.session; the nonce and owner checks are unchanged.
-- Rollback: db/proposed/0026_auth0_identity.down.sql (refused while any principal has no Neon Auth user).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_mask_phone(text)') IS NULL THEN
        RAISE EXCEPTION '0026 requires 0024';
    END IF;
END;
$$;

CREATE TABLE public.principal (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.principal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.principal FROM PUBLIC, anonymous, authenticated, psu_worker;
INSERT INTO public.principal (id, created_at) SELECT id, "createdAt" FROM neon_auth."user";

-- What the rollback restores, byte for byte.
CREATE TABLE app_private.d62_saved (
    kind text NOT NULL CHECK (kind IN ('fk', 'function')),
    tbl  regclass,
    name text NOT NULL,
    def  text NOT NULL,
    PRIMARY KEY (kind, name)
);
REVOKE ALL ON app_private.d62_saved FROM PUBLIC, anonymous, authenticated, psu_worker;
INSERT INTO app_private.d62_saved (kind, name, def)
SELECT 'function', 'cms_actor', pg_get_functiondef('app_private.cms_actor(uuid, uuid, uuid, boolean)'::regprocedure);

-- A Neon Auth user created after this migration gets its principal on the first row any table writes for it.
CREATE FUNCTION app_private.principal_autofill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
    IF uid IS NOT NULL AND EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id = uid) THEN
        INSERT INTO public.principal (id) VALUES (uid) ON CONFLICT (id) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.principal_autofill() FROM PUBLIC, anonymous, authenticated, psu_worker;

DO $$
DECLARE
    r record;
    newdef text;
BEGIN
    FOR r IN
        SELECT c.conrelid::regclass AS tbl, c.conname, a.attname, pg_get_constraintdef(c.oid) AS def
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE c.contype = 'f' AND c.confrelid = 'neon_auth."user"'::regclass AND n.nspname <> 'neon_auth'
           AND cardinality(c.conkey) = 1
    LOOP
        INSERT INTO app_private.d62_saved (kind, tbl, name, def) VALUES ('fk', r.tbl, r.conname, r.def);
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
        -- Same definition, new target only: each key keeps its own ON DELETE/UPDATE rule (no blanket CASCADE).
        newdef := regexp_replace(r.def, 'REFERENCES neon_auth\."user"\(id\)', 'REFERENCES public.principal(id)');
        IF newdef = r.def THEN
            RAISE EXCEPTION '0026 cannot retarget foreign key %.%: %', r.tbl, r.conname, r.def;
        END IF;
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.conname, newdef);
        EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I ON %s FOR EACH ROW EXECUTE FUNCTION app_private.principal_autofill(%L)',
                       'd62_principal_' || r.conname, r.attname, r.tbl, r.attname);
    END LOOP;
    IF (SELECT count(*) FROM app_private.d62_saved WHERE kind = 'fk') = 0 THEN
        RAISE EXCEPTION '0026 found no foreign key to neon_auth.user';
    END IF;
END;
$$;

CREATE TABLE app_private.identity_link (
    provider     text NOT NULL CHECK (provider = 'auth0'),
    subject      text NOT NULL CHECK (subject ~ '^sms\|[A-Za-z0-9._-]{1,128}$'),
    principal_id uuid NOT NULL REFERENCES public.principal (id) ON DELETE CASCADE,
    phone_e164   text NOT NULL CHECK (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
    method       text NOT NULL CHECK (method = 'new-phone'),
    linked_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);
CREATE UNIQUE INDEX identity_link_phone ON app_private.identity_link (phone_e164);

-- D62-6: one row per suspended account (owner action, or the student's own deletion request). Nothing is erased.
CREATE TABLE app_private.suspension (
    principal_id uuid PRIMARY KEY REFERENCES public.principal (id) ON DELETE CASCADE,
    kind         text NOT NULL CHECK (kind IN ('owner', 'deletion-request')),
    reason       text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
    by_actor     uuid NOT NULL,                -- the owner, or the student for a deletion request; no FK (outlives accounts)
    at           timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_private.suspension ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.suspension FROM PUBLIC, anonymous, authenticated, psu_worker;
ALTER TABLE app_private.identity_link ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.identity_link FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE TABLE app_private.ext_session (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_id uuid NOT NULL REFERENCES public.principal (id) ON DELETE CASCADE,
    token_hash   bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at   timestamptz NOT NULL,
    revoked_at   timestamptz
);
ALTER TABLE app_private.ext_session ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.ext_session FROM PUBLIC, anonymous, authenticated, psu_worker;

-- Called by the Worker only after it verified Auth0's ID token (signature, iss, aud, exp) for an SMS identity and the
-- exact number typed. Returns status ok | conflict | suspended | invalid. conflict: the number belongs to another subject.
CREATE FUNCTION app_private.a0_sign_in(p_subject text, p_phone text, p_token_hash bytea)
RETURNS TABLE (status text, user_id uuid, session_id uuid, nonce uuid, created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    pid    uuid;
    is_new boolean := false;
    sid    uuid;
    s_at   timestamptz;
    n      uuid;
BEGIN
    IF p_subject IS NULL OR p_subject !~ '^sms\|[A-Za-z0-9._-]{1,128}$'
       OR p_phone IS NULL OR p_phone !~ '^\+91[6-9][0-9]{9}$'
       OR p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
    END IF;
    -- One subject and one number, one decision at a time (two first logins cannot create two accounts).
    PERFORM pg_advisory_xact_lock(hashtextextended('d62:' || p_subject, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('d62:' || p_phone, 0));

    SELECT l.principal_id INTO pid FROM app_private.identity_link l
     WHERE l.provider = 'auth0' AND l.subject = p_subject FOR UPDATE;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM app_private.identity_link l WHERE l.phone_e164 = p_phone) THEN
            RETURN QUERY SELECT 'conflict'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
        END IF;
        INSERT INTO public.principal DEFAULT VALUES RETURNING id INTO pid;
        INSERT INTO app_private.identity_link (provider, subject, principal_id, phone_e164, method)
        VALUES ('auth0', p_subject, pid, p_phone, 'new-phone');
        is_new := true;
    ELSIF EXISTS (SELECT 1 FROM app_private.identity_link l WHERE l.subject = p_subject AND l.phone_e164 <> p_phone) THEN
        RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM app_private.suspension x WHERE x.principal_id = pid) THEN
        RETURN QUERY SELECT 'suspended'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
    END IF;

    INSERT INTO app_private.ext_session (principal_id, token_hash, expires_at)
    VALUES (pid, p_token_hash, now() + interval '7 days')
    RETURNING id, created_at INTO sid, s_at;

    -- D20: this login is the newest, so it takes the single active session (the 0004 trigger records the old nonce).
    INSERT INTO public.profiles (user_id) VALUES (pid) ON CONFLICT ON CONSTRAINT profiles_pkey DO NOTHING;
    PERFORM 1 FROM public.profiles p WHERE p.user_id = pid FOR UPDATE;
    UPDATE public.profiles p
       SET active_session_id = sid, active_session_created_at = s_at, active_session_nonce = gen_random_uuid(),
           updated_at = now()
     WHERE p.user_id = pid
    RETURNING p.active_session_nonce INTO n;

    RETURN QUERY SELECT 'ok'::text, pid, sid, n, is_new;
END;
$$;

-- The Worker's view of an Auth0 cookie: the live session it names, if any, and its nonce while it is the active
-- session (NULL once a newer login displaced it: the browser then sees "signed in on another device").
CREATE FUNCTION app_private.a0_session(p_token_hash bytea)
RETURNS TABLE (user_id uuid, session_id uuid, nonce uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT e.principal_id, e.id, p.active_session_nonce
      FROM app_private.ext_session e
      LEFT JOIN public.profiles p ON p.user_id = e.principal_id AND p.active_session_id = e.id
     WHERE e.token_hash = p_token_hash AND e.revoked_at IS NULL AND e.expires_at > now()
$$;

CREATE FUNCTION app_private.a0_sign_out(p_token_hash bytea)
RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH r AS (UPDATE app_private.ext_session e SET revoked_at = now()
                WHERE e.token_hash = p_token_hash AND e.revoked_at IS NULL RETURNING e.principal_id, e.id),
         p AS (UPDATE public.profiles p SET active_session_id = NULL, active_session_created_at = NULL,
                                            active_session_nonce = NULL, updated_at = now()
                 FROM r WHERE p.user_id = r.principal_id AND p.active_session_id = r.id RETURNING 1)
    SELECT EXISTS (SELECT 1 FROM r)   -- true when a live session was revoked; p runs regardless (data-modifying CTE)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_actor(p_user uuid, p_session uuid, p_nonce uuid, p_owner boolean)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_user IS NULL OR p_session IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM neon_auth.session s
     WHERE s.id = p_session AND s."userId" = p_user AND s."expiresAt" > now();
    IF NOT FOUND THEN
        PERFORM 1 FROM app_private.ext_session e
         WHERE e.id = p_session AND e.principal_id = p_user AND e.revoked_at IS NULL AND e.expires_at > now();
        IF NOT FOUND THEN
            RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
        END IF;
    END IF;
    PERFORM 1 FROM public.profiles p
     WHERE p.user_id = p_user AND p.active_session_id = p_session
       AND p.active_session_nonce IS NOT NULL AND p.active_session_nonce = p_nonce;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    IF p_owner AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_user) THEN
        RAISE EXCEPTION 'owner_required' USING ERRCODE = '42501';
    END IF;
    RETURN p_user;
END;
$$;

REVOKE ALL ON FUNCTION app_private.a0_sign_in(text, text, bytea), app_private.a0_session(bytea),
                       app_private.a0_sign_out(bytea) FROM PUBLIC, anonymous, authenticated;
GRANT EXECUTE ON FUNCTION app_private.a0_sign_in(text, text, bytea), app_private.a0_session(bytea),
                          app_private.a0_sign_out(bytea) TO psu_worker;

-- ---------------------------------------------------------------------------------------------------------------------
-- D62 approved development build (DECISIONS.md D62-2/5/6/7, owner approval 2026-11-11). Every function replaced below is
-- saved first, byte for byte, and restored by the rollback.
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO app_private.d62_saved (kind, name, def)
SELECT 'function', f::text, pg_get_functiondef(f)
  FROM unnest(ARRAY[
      'app_private.claim_session(uuid,uuid,text)',
      'app_private.my_profile()',
      'app_private.review_eligible(uuid,uuid)',
      'app_private.cms_student_list(uuid,uuid,uuid,text,text,integer)',
      'app_private.cms_student_detail(uuid,uuid,uuid,uuid)',
      'app_private.cms_student_search(uuid,uuid,uuid,text)',
      'app_private.cms_student_access(uuid,uuid,uuid,uuid)',
      'app_private.cms_grant_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)',
      'app_private.cms_grant_mock_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)'
  ]::regprocedure[]) AS f;

-- Owner grants accept any student principal (phone-only included): only their "student exists" check changes.
DO $$
DECLARE
    f regprocedure;
    d text;
    nd text;
BEGIN
    FOREACH f IN ARRAY ARRAY['app_private.cms_grant_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)',
                             'app_private.cms_grant_mock_access(uuid,uuid,uuid,uuid,uuid,timestamptz,text)']::regprocedure[] LOOP
        d := pg_get_functiondef(f);
        nd := replace(d, 'FROM neon_auth."user" WHERE id = p_student', 'FROM public.principal WHERE id = p_student');
        IF nd = d THEN
            RAISE EXCEPTION '0026: % has no Neon Auth student check to retarget', f;
        END IF;
        EXECUTE nd;
    END LOOP;
END;
$$;

-- Every student, whatever the provider. Phone: only a VERIFIED number (Auth0 link, or Neon Auth's plugin when verified);
-- never a guess. Methods: what this account can actually sign in with. Last sign-in: newest session this site recorded.
CREATE FUNCTION app_private.d62_students()
RETURNS TABLE (id uuid, email text, name text, email_verified boolean, registered_at timestamptz, phone text,
               methods text[], last_sign_in timestamptz, suspended boolean, is_owner boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT ids.id, u.email, coalesce(nullif(trim(u.name), ''), pf.username), u."emailVerified",
           coalesce(u."createdAt", pr.created_at),
           coalesce(l.phone_e164, CASE WHEN (to_jsonb(u) ->> 'phoneNumberVerified') = 'true'
                                       THEN nullif(to_jsonb(u) ->> 'phoneNumber', '') END),
           array_remove(ARRAY[
               CASE WHEN EXISTS (SELECT 1 FROM neon_auth.account a WHERE a."userId" = ids.id AND a."providerId" = 'credential')
                    THEN 'email-password' END,
               CASE WHEN EXISTS (SELECT 1 FROM neon_auth.account a WHERE a."userId" = ids.id AND a."providerId" = 'google')
                    THEN 'google' END,
               CASE WHEN l.subject IS NOT NULL THEN 'phone-otp' END], NULL),
           greatest(pf.active_session_created_at,
                    (SELECT max(e.created_at) FROM app_private.ext_session e WHERE e.principal_id = ids.id),
                    (SELECT max(ns."createdAt") FROM neon_auth.session ns WHERE ns."userId" = ids.id)),
           EXISTS (SELECT 1 FROM app_private.suspension x WHERE x.principal_id = ids.id)
             OR (coalesce((to_jsonb(u) ->> 'banned')::boolean, false)
                 AND (to_jsonb(u) ->> 'banExpires' IS NULL OR (to_jsonb(u) ->> 'banExpires')::timestamptz > now())),
           EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = ids.id)
      FROM (SELECT p.id FROM public.principal p UNION SELECT nu.id FROM neon_auth."user" nu) ids
      LEFT JOIN public.principal pr ON pr.id = ids.id
      LEFT JOIN neon_auth."user" u ON u.id = ids.id
      LEFT JOIN public.profiles pf ON pf.user_id = ids.id
      LEFT JOIN app_private.identity_link l ON l.principal_id = ids.id
$$;

-- D20 claim, unchanged except: a suspended account gets no nonce.
CREATE OR REPLACE FUNCTION app_private.claim_session(p_user_id uuid, p_session_id uuid, p_username text)
RETURNS TABLE (status text, nonce uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    s_created timestamptz;
    verified  boolean;
    prof      public.profiles%ROWTYPE;
BEGIN
    SELECT s."createdAt" INTO s_created
    FROM neon_auth.session s
    WHERE s.id = p_session_id AND s."userId" = p_user_id AND s."expiresAt" > now();
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'invalid_session'::text, NULL::uuid; RETURN;
    END IF;

    SELECT u."emailVerified" INTO verified FROM neon_auth."user" u WHERE u.id = p_user_id;
    IF verified IS NOT TRUE THEN
        RETURN QUERY SELECT 'unverified'::text, NULL::uuid; RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM app_private.suspension x WHERE x.principal_id = p_user_id) THEN
        RETURN QUERY SELECT 'suspended'::text, NULL::uuid; RETURN;
    END IF;

    INSERT INTO public.profiles (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
    -- Lock first, then decide (same discipline as D11.2): concurrent claims serialize.
    SELECT * INTO prof FROM public.profiles WHERE user_id = p_user_id FOR UPDATE;

    IF prof.username IS NULL AND p_username IS NOT NULL THEN
        PERFORM app_private.try_set_username(p_user_id, p_username);
    END IF;

    IF prof.active_session_id = p_session_id THEN
        -- Same session again (another tab, a reload): keep the nonce, no displacement.
        RETURN QUERY SELECT 'ok'::text, prof.active_session_nonce; RETURN;
    END IF;

    IF prof.active_session_id IS NOT NULL
       AND (s_created, p_session_id) < (prof.active_session_created_at, prof.active_session_id) THEN
        -- Older (or tie-losing) session: it can never re-claim control (D20 step 2).
        RETURN QUERY SELECT 'session_conflict'::text, NULL::uuid; RETURN;
    END IF;

    UPDATE public.profiles
       SET active_session_id = p_session_id,
           active_session_created_at = s_created,
           active_session_nonce = gen_random_uuid(),
           updated_at = now()
     WHERE user_id = p_user_id
    RETURNING active_session_nonce INTO prof.active_session_nonce;
    RETURN QUERY SELECT 'ok'::text, prof.active_session_nonce;
END;
$$;

-- A phone-only student has a profile but no Neon Auth user: same columns, e-mail NULL.
CREATE OR REPLACE FUNCTION app_private.my_profile()
RETURNS TABLE (username text, email text, member_since timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    RETURN QUERY
        SELECT p.username, u.email, p.created_at
        FROM public.profiles p LEFT JOIN neon_auth."user" u ON u.id = p.user_id
        WHERE p.user_id = uid;
END;
$$;

-- The student's own sign-in methods and verified number (D62-5: a student may see their own number).
CREATE FUNCTION app_private.my_identity()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    s record;
BEGIN
    SELECT * INTO s FROM app_private.d62_students() d WHERE d.id = uid;
    RETURN jsonb_build_object('phone', s.phone, 'phoneVerified', s.phone IS NOT NULL, 'email', s.email,
                              'emailVerified', s.email_verified, 'methods', to_jsonb(coalesce(s.methods, '{}'::text[])));
END;
$$;
CREATE FUNCTION public.my_identity()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_identity() $$;

-- Reviews: a verified e-mail OR a verified (linked) phone.
CREATE OR REPLACE FUNCTION app_private.review_eligible(p_user uuid, p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    SELECT (EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id = p_user AND u."emailVerified")
            OR EXISTS (SELECT 1 FROM app_private.identity_link l WHERE l.principal_id = p_user))
       AND EXISTS (SELECT 1 FROM cms.courses c WHERE c.id = p_course AND c.status = 'published')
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
    result jsonb;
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
    WITH m AS (
        SELECT * FROM app_private.d62_students() s
         WHERE (p_filter = 'all'
                OR (p_filter = 'verified' AND (s.email_verified IS TRUE OR s.phone IS NOT NULL) AND NOT s.is_owner)
                OR (p_filter = 'today' AND app_private.ist_day(s.registered_at) = today)
                OR (p_filter = 'phone-verified' AND s.phone IS NOT NULL))
           AND (pattern IS NULL OR s.email ILIKE pattern OR s.name ILIKE pattern OR s.phone ILIKE pattern))
    SELECT jsonb_build_object(
        'filter', p_filter, 'offset', p_offset, 'limit', 25, 'today', today,
        'total', (SELECT count(*) FROM m),
        'items', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', x.id, 'email', x.email, 'name', x.name,
                       'phone', app_private.cms_mask_phone(x.phone), 'phoneVerified', x.phone IS NOT NULL,
                       'emailVerified', x.email_verified, 'createdAt', x.registered_at,
                       'methods', to_jsonb(x.methods), 'lastSignInAt', x.last_sign_in, 'suspended', x.suspended,
                       'isOwner', x.is_owner)
                   ORDER BY x.registered_at DESC, x.id)
            FROM (SELECT * FROM m ORDER BY m.registered_at DESC, m.id LIMIT 25 OFFSET p_offset) x), '[]'::jsonb))
      INTO result;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_detail(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER   -- writes the audit row (the full number leaves only here)
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    s record;
    p public.profiles;
    x app_private.suspension;
BEGIN
    SELECT * INTO s FROM app_private.d62_students() d WHERE d.id = p_student;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    SELECT * INTO p FROM public.profiles WHERE user_id = p_student;
    SELECT * INTO x FROM app_private.suspension WHERE principal_id = p_student;
    PERFORM app_private.cms_audit(actor, 'view', 'student', p_student, '{}'::jsonb);
    RETURN jsonb_build_object(
        'id', s.id, 'email', s.email, 'name', s.name, 'username', p.username,
        'emailVerified', s.email_verified,
        'phoneRecorded', true,
        'phone', s.phone, 'phoneVerified', s.phone IS NOT NULL,
        'methods', to_jsonb(s.methods),
        'phoneLinked', EXISTS (SELECT 1 FROM app_private.identity_link l WHERE l.principal_id = p_student),
        'registeredAt', s.registered_at,
        'lastSignInAt', s.last_sign_in,
        'suspended', s.suspended,
        'suspension', CASE WHEN x.principal_id IS NOT NULL
                           THEN jsonb_build_object('kind', x.kind, 'reason', x.reason, 'at', x.at) END,
        'isOwner', s.is_owner,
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

-- Access-tool search: every student; matching on the phone field is audited exactly as the directory does.
CREATE OR REPLACE FUNCTION app_private.cms_student_search(p_user uuid, p_session uuid, p_nonce uuid, p_query text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    q text := trim(coalesce(p_query, ''));
    pattern text;
BEGIN
    IF length(q) < 2 OR length(q) > 254 THEN
        RAISE EXCEPTION 'QUERY_TOO_SHORT' USING ERRCODE = 'PSU09';
    END IF;
    pattern := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    PERFORM app_private.cms_audit(actor, 'phone-directory-view', 'student', actor, jsonb_build_object('searched', true, 'tool', 'access'));
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email, 'name', s.name,
                         'emailVerified', s.email_verified, 'createdAt', s.registered_at,
                         'phone', app_private.cms_mask_phone(s.phone)) ORDER BY s.email NULLS LAST, s.id)
        FROM (SELECT * FROM app_private.d62_students() d
               WHERE d.email ILIKE pattern OR d.name ILIKE pattern OR d.phone ILIKE pattern
               ORDER BY d.email NULLS LAST, d.id LIMIT 25) s), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_student_access(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s record;
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    SELECT * INTO s FROM app_private.d62_students() d WHERE d.id = p_student;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN jsonb_build_object(
        'user', jsonb_build_object('id', s.id, 'email', s.email, 'name', s.name, 'emailVerified', s.email_verified,
                                   'phone', app_private.cms_mask_phone(s.phone)),
        'courses', coalesce((SELECT jsonb_agg(app_private.cms_entitlement_json(e) ORDER BY e.granted_at DESC)
                             FROM cms.entitlements e WHERE e.user_id = p_student), '[]'::jsonb));
END;
$$;

-- D62-6 lock-out: record the suspension, end every session this site issued, and clear the current nonce so every
-- protected call (RLS, CMS, checkout) fails on its next request. Nothing is erased; last sign-in stays derivable.
CREATE FUNCTION app_private.d62_lock_out(p_student uuid, p_kind text, p_reason text, p_by uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO public.principal (id) VALUES (p_student) ON CONFLICT (id) DO NOTHING;
    INSERT INTO app_private.suspension (principal_id, kind, reason, by_actor) VALUES (p_student, p_kind, p_reason, p_by)
    ON CONFLICT (principal_id) DO UPDATE SET kind = EXCLUDED.kind, reason = EXCLUDED.reason,
                                             by_actor = EXCLUDED.by_actor, at = now();
    UPDATE app_private.ext_session SET revoked_at = now() WHERE principal_id = p_student AND revoked_at IS NULL;
    UPDATE public.profiles SET active_session_id = NULL, active_session_created_at = NULL, active_session_nonce = NULL,
                               updated_at = now()
     WHERE user_id = p_student;
END;
$$;

CREATE FUNCTION app_private.d62_check_target(p_student uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF length(trim(coalesce(p_reason, ''))) < 3 OR length(p_reason) > 500 THEN
        RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app_private.d62_students() d WHERE d.id = p_student) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_student) THEN
        RAISE EXCEPTION 'OWNER_ACCOUNT' USING ERRCODE = 'PSU09';  -- an owner is never locked out from the directory
    END IF;
END;
$$;

CREATE FUNCTION app_private.cms_student_suspend(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
BEGIN
    PERFORM app_private.d62_check_target(p_student, p_reason);
    PERFORM app_private.d62_lock_out(p_student, 'owner', trim(p_reason), actor);
    PERFORM app_private.cms_audit(actor, 'suspend', 'student', p_student, jsonb_build_object('reason', trim(p_reason)));
    RETURN app_private.cms_student_detail(p_user, p_session, p_nonce, p_student);
END;
$$;

CREATE FUNCTION app_private.cms_student_unsuspend(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    prev app_private.suspension;
BEGIN
    PERFORM app_private.d62_check_target(p_student, p_reason);
    DELETE FROM app_private.suspension WHERE principal_id = p_student RETURNING * INTO prev;
    IF prev.principal_id IS NULL THEN
        RAISE EXCEPTION 'NOT_SUSPENDED' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.cms_audit(actor, 'unsuspend', 'student', p_student,
                                  jsonb_build_object('reason', trim(p_reason), 'previousKind', prev.kind));
    RETURN app_private.cms_student_detail(p_user, p_session, p_nonce, p_student);
END;
$$;

-- Unlink the phone sign-in: the number is freed and this account can no longer sign in with it. Its sessions end.
CREATE FUNCTION app_private.cms_student_unlink_phone(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    gone text;
BEGIN
    PERFORM app_private.d62_check_target(p_student, p_reason);
    DELETE FROM app_private.identity_link WHERE principal_id = p_student RETURNING phone_e164 INTO gone;
    IF gone IS NULL THEN
        RAISE EXCEPTION 'NOT_LINKED' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE app_private.ext_session SET revoked_at = now() WHERE principal_id = p_student AND revoked_at IS NULL;
    UPDATE public.profiles SET active_session_id = NULL, active_session_created_at = NULL, active_session_nonce = NULL,
                               updated_at = now()
     WHERE user_id = p_student AND active_session_id IN (SELECT e.id FROM app_private.ext_session e WHERE e.principal_id = p_student);
    PERFORM app_private.cms_audit(actor, 'unlink-phone', 'student', p_student,
                                  jsonb_build_object('reason', trim(p_reason), 'phone', app_private.cms_mask_phone(gone)));
    RETURN app_private.cms_student_detail(p_user, p_session, p_nonce, p_student);
END;
$$;

-- A student's own deletion request (Data API): suspend, end every session, unlink the phone sign-in, audit. No erasure
-- (D28; the retention matrix is a separate legal decision). The owner reviews it in the directory.
CREATE FUNCTION app_private.request_account_deletion(p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    why text := left(coalesce(nullif(trim(p_reason), ''), 'Student requested account deletion'), 500);
BEGIN
    IF length(why) < 3 THEN why := 'Student requested account deletion'; END IF;
    IF EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = uid) THEN
        RAISE EXCEPTION 'OWNER_ACCOUNT' USING ERRCODE = 'PSU09';
    END IF;
    PERFORM app_private.d62_lock_out(uid, 'deletion-request', why, uid);
    DELETE FROM app_private.identity_link WHERE principal_id = uid;
    PERFORM app_private.cms_audit(uid, 'deletion-request', 'student', uid, '{}'::jsonb);
    RETURN jsonb_build_object('status', 'suspended');
END;
$$;
CREATE FUNCTION public.request_account_deletion(p_reason text)
RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.request_account_deletion(p_reason) $$;

REVOKE ALL ON FUNCTION app_private.d62_students(), app_private.d62_lock_out(uuid, text, text, uuid),
                       app_private.d62_check_target(uuid, text),
                       app_private.my_identity(), public.my_identity(),
                       app_private.request_account_deletion(text), public.request_account_deletion(text),
                       app_private.cms_student_suspend(uuid, uuid, uuid, uuid, text),
                       app_private.cms_student_unsuspend(uuid, uuid, uuid, uuid, text),
                       app_private.cms_student_unlink_phone(uuid, uuid, uuid, uuid, text)
    FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.my_identity(), public.my_identity(),
                          app_private.request_account_deletion(text), public.request_account_deletion(text) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.cms_student_suspend(uuid, uuid, uuid, uuid, text),
                          app_private.cms_student_unsuspend(uuid, uuid, uuid, uuid, text),
                          app_private.cms_student_unlink_phone(uuid, uuid, uuid, uuid, text) TO psu_worker;

COMMIT;
