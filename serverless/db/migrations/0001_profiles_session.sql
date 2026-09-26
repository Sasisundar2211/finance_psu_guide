-- 0001 — profiles + single active session (Phase 9B slice)
--
-- Requirements: REQ-ACC-01..04 (mandatory verification, single active session,
-- additive Google login), DECISIONS.md D19, D20 and D31.2/D31.3.
--
-- Identity lives in the Neon-managed `neon_auth` schema (owned by role neon_auth).
-- This migration adds only the `profiles` row (the one identity-adjacent table D19
-- allows), the session claim used by the Worker, and Data API RPCs.
--
-- Live facts this relies on (phase9-development, 2026-09-26):
--   neon_auth."user".id, neon_auth.session.id, neon_auth.session."userId" are uuid;
--   session."createdAt"/"expiresAt" are timestamptz; auth.uid() returns uuid
--   (pg_session_jwt: JWT `sub`, from a validated session JWT or PostgREST's
--   request.jwt.claims); the migration owner neondb_owner owns the database,
--   has CREATEROLE, and is a member of neon_auth, authenticated and anonymous.
--
-- Layout rule (CLAUDE.md, D18.2): every SECURITY DEFINER function lives in the
-- non-exposed schema app_private with a pinned search_path; the exposed `public`
-- schema holds only SECURITY INVOKER wrappers. All grants are explicit.
--
-- Run as the database owner over the DIRECT connection, via scripts/neon_dev.py.

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous')
       OR to_regprocedure('auth.uid()') IS NULL THEN
        RAISE EXCEPTION 'Neon Data API is not enabled on this branch (roles authenticated/anonymous or auth.uid() missing)';
    END IF;
    IF to_regclass('neon_auth.session') IS NULL OR to_regclass('neon_auth."user"') IS NULL THEN
        RAISE EXCEPTION 'Neon Auth schema not found (neon_auth.session / neon_auth.user)';
    END IF;
END $$;

-- Least-privilege role for Pages Functions (D31.3). NOLOGIN here; the operator
-- script gives it LOGIN and a random password that never enters the repo.
-- A non-superuser owner cannot ALTER superuser/replication attributes, so the role
-- is created with safe attributes and a pre-existing one is verified, not altered.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker') THEN
        CREATE ROLE psu_worker NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker'
                  AND (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication)) THEN
        RAISE EXCEPTION 'pre-existing role psu_worker has unsafe attributes; refusing';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = 'psu_worker'::regrole) THEN
        RAISE EXCEPTION 'role psu_worker must not be a member of any role; refusing';
    END IF;
END $$;

CREATE SCHEMA app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;

CREATE TABLE public.profiles (
    user_id                   uuid PRIMARY KEY REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    -- Display identity only; never used to authenticate (D19). NULL until a free,
    -- valid one is set (signup name taken or invalid → the student picks another,
    -- set_username()). Format mirrors Django's stock username validator (the
    -- functional reference): letters, digits and @ . + - _ up to 150 characters.
    username                  text CHECK (username ~ '^[A-Za-z0-9@.+_-]{1,150}$'),
    active_session_id         uuid,
    active_session_created_at timestamptz,
    active_session_nonce      uuid,
    created_at                timestamptz NOT NULL DEFAULT now(),
    updated_at                timestamptz NOT NULL DEFAULT now(),
    CHECK ((active_session_id IS NULL) = (active_session_created_at IS NULL)
       AND (active_session_id IS NULL) = (active_session_nonce IS NULL))
);
-- Case-insensitive uniqueness, enforced by PostgreSQL (matches allauth's lookup).
CREATE UNIQUE INDEX profiles_username_ci ON public.profiles (lower(username));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profiles FROM PUBLIC, anonymous, authenticated;
-- No direct table grants: students reach their profile only through RPCs.

-- True only for the caller's currently claimed session (D20 via D31.2): the JWT
-- subject must match and the `x-psu-session` request header must equal the nonce.
-- request.headers is PostgREST's per-request setting; proven live by E8.
CREATE FUNCTION app_private.session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND p.active_session_nonce IS NOT NULL
          AND p.active_session_nonce::text =
              (nullif(current_setting('request.headers', true), '')::json ->> 'x-psu-session')
    )
$$;

CREATE POLICY profiles_self_current_session ON public.profiles
    FOR SELECT TO authenticated
    USING (user_id = auth.uid() AND app_private.session_ok());

-- Username policy: set only while empty, only if valid and free. Uniqueness is the
-- unique index; a concurrent winner surfaces here as unique_violation → 'taken'.
-- Returns ok | taken | invalid | already_set. Never blocks login.
CREATE FUNCTION app_private.try_set_username(p_user_id uuid, p_username text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_username IS NULL OR p_username !~ '^[A-Za-z0-9@.+_-]{1,150}$' THEN
        RETURN 'invalid';
    END IF;
    UPDATE public.profiles SET username = p_username, updated_at = now()
     WHERE user_id = p_user_id AND username IS NULL;
    IF NOT FOUND THEN
        RETURN 'already_set';
    END IF;
    RETURN 'ok';
EXCEPTION WHEN unique_violation THEN
    RETURN 'taken';
END;
$$;

-- Claim the single active session (D20 steps 2 and 5, D31.2). Called only by the
-- Worker (role psu_worker) after Neon Auth itself validated the session cookie.
-- Sessions are ordered by ("createdAt", id): identical timestamps still have one
-- deterministic winner, so a displaced session can never re-claim (no ping-pong).
-- Returns (status, nonce). status: ok | session_conflict | invalid_session | unverified.
CREATE FUNCTION app_private.claim_session(p_user_id uuid, p_session_id uuid, p_username text)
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

-- Current-session gate shared by every student RPC: PSU01 → D17 session_conflict route.
CREATE FUNCTION app_private.require_current_session() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF NOT app_private.session_ok() THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    RETURN auth.uid();
END;
$$;

CREATE FUNCTION app_private.my_profile()
RETURNS TABLE (username text, email text, member_since timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    RETURN QUERY
        SELECT p.username, u.email, p.created_at
        FROM public.profiles p JOIN neon_auth."user" u ON u.id = p.user_id
        WHERE p.user_id = uid;
END;
$$;

-- Duplicate-username recovery: a student whose signup name was taken or invalid
-- chooses another. Lock-first so concurrent attempts by the same student serialize.
CREATE FUNCTION app_private.set_username(p_username text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
BEGIN
    PERFORM 1 FROM public.profiles WHERE user_id = uid FOR UPDATE;
    RETURN app_private.try_set_username(uid, p_username);
END;
$$;

-- Exposed Data API surface: thin SECURITY INVOKER wrappers only.
CREATE FUNCTION public.my_profile()
RETURNS TABLE (username text, email text, member_since timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT * FROM app_private.my_profile() $$;

CREATE FUNCTION public.set_username(p_username text)
RETURNS text
LANGUAGE sql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.set_username(p_username) $$;

-- Explicit grants only ("Grant public schema access" stays off, D31). Revoked from
-- PUBLIC and, explicitly, from the Data API roles, so no default privilege survives.
REVOKE ALL ON FUNCTION
    app_private.session_ok(), app_private.try_set_username(uuid, text),
    app_private.claim_session(uuid, uuid, text), app_private.require_current_session(),
    app_private.my_profile(), app_private.set_username(text),
    public.my_profile(), public.set_username(text)
FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT USAGE ON SCHEMA app_private TO authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.session_ok() TO authenticated;        -- used inside RLS
GRANT EXECUTE ON FUNCTION app_private.my_profile(), app_private.set_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_profile(), public.set_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.claim_session(uuid, uuid, text) TO psu_worker;

COMMIT;
