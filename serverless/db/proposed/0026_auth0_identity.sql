-- PROPOSED 0026 — Auth0 identities beside Neon Auth (D62 proof of concept; NOT approved, never applied by
-- neon_dev.py / neon_prod.py, which read db/migrations/ only). Tested on a throwaway PostgreSQL 18.
--
-- 1. public.principal holds every internal user id. It is seeded with every neon_auth."user".id, so no existing id
--    changes and no student row moves. Every foreign key to neon_auth."user" moves to principal; the original
--    definitions are saved for the rollback. New Neon Auth users still get a principal (autofill trigger).
-- 2. app_private.identity_link maps an Auth0 subject ("sms|…", "google-oauth2|…") to one principal. A phone number
--    belongs to at most one principal. Google is linked to an existing Neon Auth account only when BOTH sides have a
--    verified e-mail and that account has no other Auth0 link; an unverified e-mail or a phone number never merges.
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
    subject      text NOT NULL CHECK (subject ~ '^(sms|google-oauth2)\|[A-Za-z0-9._-]{1,128}$'),
    principal_id uuid NOT NULL REFERENCES public.principal (id) ON DELETE CASCADE,
    phone_e164   text CHECK (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
    method       text NOT NULL CHECK (method IN ('new-phone', 'new-google', 'verified-email-match')),
    linked_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject),
    CHECK ((subject LIKE 'sms|%') = (phone_e164 IS NOT NULL))
);
CREATE UNIQUE INDEX identity_link_phone ON app_private.identity_link (phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE UNIQUE INDEX identity_link_one_google ON app_private.identity_link (principal_id) WHERE subject LIKE 'google-oauth2|%';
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

-- Called by the Worker only after it verified Auth0's ID token (signature, iss, aud, exp, nonce). Returns
-- status ok | conflict | invalid. conflict: the identity would collide with another account (no merge, no session).
CREATE FUNCTION app_private.a0_sign_in(p_subject text, p_phone text, p_email text, p_email_verified boolean,
                                       p_token_hash bytea)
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
    target uuid;
BEGIN
    IF p_subject IS NULL OR p_subject !~ '^(sms|google-oauth2)\|[A-Za-z0-9._-]{1,128}$'
       OR p_token_hash IS NULL OR octet_length(p_token_hash) <> 32
       OR (p_subject LIKE 'sms|%' AND (p_phone IS NULL OR p_phone !~ '^\+91[6-9][0-9]{9}$'))
       OR (p_subject LIKE 'google-oauth2|%' AND p_phone IS NOT NULL) THEN
        RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
    END IF;
    -- One subject, one decision at a time (two first logins of the same phone cannot create two accounts).
    PERFORM pg_advisory_xact_lock(hashtextextended('d62:' || p_subject, 0));
    IF p_phone IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('d62:' || p_phone, 0));
    END IF;

    SELECT l.principal_id INTO pid FROM app_private.identity_link l
     WHERE l.provider = 'auth0' AND l.subject = p_subject FOR UPDATE;
    IF NOT FOUND THEN
        IF p_subject LIKE 'sms|%' THEN
            IF EXISTS (SELECT 1 FROM app_private.identity_link l WHERE l.phone_e164 = p_phone) THEN
                RETURN QUERY SELECT 'conflict'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
            END IF;
            INSERT INTO public.principal DEFAULT VALUES RETURNING id INTO pid;
            INSERT INTO app_private.identity_link (provider, subject, principal_id, phone_e164, method)
            VALUES ('auth0', p_subject, pid, p_phone, 'new-phone');
            is_new := true;
        ELSE
            -- Existing Neon Auth student: link only on a verified e-mail on BOTH sides, never twice.
            IF p_email_verified IS TRUE AND p_email IS NOT NULL THEN
                SELECT u.id INTO target FROM neon_auth."user" u
                 WHERE lower(u.email) = lower(p_email) AND u."emailVerified";
            END IF;
            IF target IS NOT NULL THEN
                IF EXISTS (SELECT 1 FROM app_private.identity_link l
                            WHERE l.principal_id = target AND l.subject LIKE 'google-oauth2|%') THEN
                    RETURN QUERY SELECT 'conflict'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
                END IF;
                INSERT INTO public.principal (id) VALUES (target) ON CONFLICT (id) DO NOTHING;
                pid := target;
                INSERT INTO app_private.identity_link (provider, subject, principal_id, method)
                VALUES ('auth0', p_subject, pid, 'verified-email-match');
            ELSIF p_email IS NOT NULL AND EXISTS (SELECT 1 FROM neon_auth."user" u WHERE lower(u.email) = lower(p_email)) THEN
                -- Same address as an account we cannot prove is theirs: refuse rather than create a duplicate.
                RETURN QUERY SELECT 'conflict'::text, NULL::uuid, NULL::uuid, NULL::uuid, false; RETURN;
            ELSE
                INSERT INTO public.principal DEFAULT VALUES RETURNING id INTO pid;
                INSERT INTO app_private.identity_link (provider, subject, principal_id, method)
                VALUES ('auth0', p_subject, pid, 'new-google');
                is_new := true;
            END IF;
        END IF;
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

REVOKE ALL ON FUNCTION app_private.a0_sign_in(text, text, text, boolean, bytea), app_private.a0_session(bytea),
                       app_private.a0_sign_out(bytea) FROM PUBLIC, anonymous, authenticated;
GRANT EXECUTE ON FUNCTION app_private.a0_sign_in(text, text, text, boolean, bytea), app_private.a0_session(bytea),
                          app_private.a0_sign_out(bytea) TO psu_worker;

COMMIT;
