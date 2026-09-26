-- 0001 — profiles + single active session (Phase 9B slice)
--
-- Requirements: REQ-ACC-01..04 (mandatory verification, single active session,
-- additive Google login), DECISIONS.md D19, D20 and D31.2/D31.3.
--
-- Identity lives in the Neon-managed `neon_auth` schema. This migration adds only
-- the `profiles` row (the one identity-adjacent table D19 allows), the session
-- claim used by the Worker, and one Data API read for the dashboard.
--
-- Preconditions (checked below, fail loudly):
--   * the Neon Data API is enabled on the branch (roles `authenticated`, `anonymous`
--     and function `auth.user_id()` exist);
--   * run as the database owner over the DIRECT connection, via scripts/migrate.py.

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       OR to_regprocedure('auth.user_id()') IS NULL THEN
        RAISE EXCEPTION 'Neon Data API is not enabled on this branch (role authenticated / auth.user_id() missing)';
    END IF;
    IF to_regclass('neon_auth.session') IS NULL OR to_regclass('neon_auth."user"') IS NULL THEN
        RAISE EXCEPTION 'Neon Auth schema not found (neon_auth.session / neon_auth.user)';
    END IF;
END $$;

-- Least-privilege role for Pages Functions (D31.3). NOLOGIN here; the operator
-- script gives it LOGIN and a random password that never enters the repo.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker') THEN
        CREATE ROLE psu_worker NOLOGIN;
    END IF;
END $$;

-- Non-exposed schema for SECURITY DEFINER functions (CLAUDE.md guardrail, D18.2).
CREATE SCHEMA app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;

CREATE TABLE public.profiles (
    user_id                   uuid PRIMARY KEY REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    -- Display identity only; never used to authenticate (D19). NULL until a free,
    -- valid one is set. Format mirrors Django's stock username validator (the
    -- functional reference): letters, digits and @ . + - _ up to 150 characters.
    username                  text CHECK (username ~ '^[A-Za-z0-9@.+_-]{1,150}$'),
    active_session_id         uuid,
    active_session_created_at timestamptz,
    active_session_nonce      uuid,
    created_at                timestamptz NOT NULL DEFAULT now(),
    updated_at                timestamptz NOT NULL DEFAULT now()
);
-- Case-insensitive uniqueness, matching allauth's username lookup.
CREATE UNIQUE INDEX profiles_username_ci ON public.profiles (lower(username));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profiles FROM PUBLIC, anonymous, authenticated;
-- No direct table grants: students read their profile only through my_profile().

-- True only for the caller's currently claimed session (D20 via D31.2): the JWT
-- identity must match and the `x-psu-session` request header must equal the nonce.
CREATE FUNCTION app_private.session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.user_id::text = auth.user_id()
          AND p.active_session_nonce IS NOT NULL
          AND p.active_session_nonce::text =
              (nullif(current_setting('request.headers', true), '')::json ->> 'x-psu-session')
    )
$$;

CREATE POLICY profiles_self_current_session ON public.profiles
    FOR SELECT TO authenticated
    USING (user_id::text = auth.user_id() AND app_private.session_ok());

-- Claim the single active session (D20 steps 2 and 5, D31.2). Called only by the
-- Worker after Neon Auth itself validated the session cookie (get-session).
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

    IF prof.active_session_created_at IS NOT NULL AND s_created < prof.active_session_created_at THEN
        -- An older (displaced) session can never re-claim control (D20 step 2).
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

-- Username policy at first claim: the signup form's username arrives as Neon
-- Auth's user `name`. Invalid or already-taken names leave username NULL
-- (never block login); the student picks another later.
CREATE FUNCTION app_private.try_set_username(p_user_id uuid, p_username text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_username !~ '^[A-Za-z0-9@.+_-]{1,150}$' THEN
        RETURN false;
    END IF;
    UPDATE public.profiles SET username = p_username, updated_at = now()
     WHERE user_id = p_user_id AND username IS NULL;
    RETURN FOUND;
EXCEPTION WHEN unique_violation THEN
    RETURN false;
END;
$$;

-- Dashboard read through the Data API (ordinary read: never via a Worker, D18.2).
-- A stale session gets SQLSTATE PSU01 ("session_conflict") → D17 route.
CREATE FUNCTION public.my_profile()
RETURNS TABLE (username text, email text, member_since timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF auth.user_id() IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF NOT app_private.session_ok() THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    RETURN QUERY
        SELECT p.username, u.email, p.created_at
        FROM public.profiles p JOIN neon_auth."user" u ON u.id = p.user_id
        WHERE p.user_id::text = auth.user_id();
END;
$$;

-- Explicit grants only ("Grant public schema access" stays off, D31).
REVOKE ALL ON FUNCTION app_private.session_ok() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.claim_session(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.try_set_username(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.my_profile() FROM PUBLIC;

GRANT USAGE ON SCHEMA app_private TO authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.session_ok() TO authenticated;        -- used inside RLS
GRANT EXECUTE ON FUNCTION app_private.claim_session(uuid, uuid, text) TO psu_worker;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_profile() TO authenticated;

COMMIT;
