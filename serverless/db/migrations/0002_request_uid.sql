-- 0002 — identity from the Data API's verified claims, without loading pg_session_jwt
--
-- Why (E8, phase9-development, 2026-09-26): pg_session_jwt 0.5.0 is not preloaded;
-- it loads on the first auth.* call of a connection. When that first call happens
-- inside a SECURITY DEFINER function, the Data API's request.jwt.claims value is
-- lost for the request (the extension registers that setting with
-- GUC_NOT_WHILE_SEC_REST) and auth.uid() returns NULL. `authenticated` has no
-- USAGE on schema auth, so the identity cannot be read in the invoker wrapper
-- either. Reading the claims setting directly never loads the extension.
--
-- Trust boundary (DECISIONS.md D31.2/D31.3):
--   * request.jwt.claims is set by the Neon Data API (PostgREST-compatible) from a
--     JWT it has verified; unauthenticated requests never reach the database
--     (live E8: no JWT → HTTP 400). In pg_session_jwt's fallback mode (no JWK set,
--     as on this branch) auth.uid() returns exactly this value, so trust is unchanged.
--   * The setting is user-settable in any SQL session, so claims are honoured ONLY
--     on the Data API's own login role (session_user = 'authenticator'). Direct
--     connections (owner, psu_worker, operators) always get NULL. Only a superuser
--     can change session_user, and no client of this database is a superuser.
--   * No exposed function writes settings; the browser cannot set this value.
--
-- Unchanged: RLS enabled, all grants, session-key (nonce) validation, the
-- single-active-session claim (claim_session does not use claims), psu_worker.
-- Replaced functions keep their signature, SECURITY mode, owner, search_path and ACL.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.session_ok()') IS NULL
       OR to_regprocedure('app_private.require_current_session()') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles'
                      AND policyname = 'profiles_self_current_session') THEN
        RAISE EXCEPTION 'migration 0001 objects not found; apply 0001 first';
    END IF;
END $$;

-- Returns the caller's user id, or NULL for anything that is not a well-formed,
-- unexpired, `authenticated` claim set on a Data API connection. Never raises.
CREATE FUNCTION app_private.request_uid() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    raw    text;
    claims jsonb;
    sub    text;
BEGIN
    IF session_user::text <> 'authenticator' THEN
        RETURN NULL;                                   -- claims are trusted only from the Data API
    END IF;
    raw := nullif(current_setting('request.jwt.claims', true), '');
    IF raw IS NULL OR NOT pg_input_is_valid(raw, 'jsonb') THEN
        RETURN NULL;
    END IF;
    claims := raw::jsonb;
    IF jsonb_typeof(claims) IS DISTINCT FROM 'object'
       OR claims ->> 'role' IS DISTINCT FROM 'authenticated'
       OR jsonb_typeof(claims -> 'exp') IS DISTINCT FROM 'number'
       OR (claims ->> 'exp')::numeric <= extract(epoch FROM clock_timestamp()) THEN
        RETURN NULL;
    END IF;
    sub := claims ->> 'sub';
    IF sub IS NULL OR sub !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN NULL;
    END IF;
    RETURN sub::uuid;
END;
$$;

REVOKE ALL ON FUNCTION app_private.request_uid() FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.request_uid() TO authenticated;  -- used inside the RLS policy

-- Same definitions as 0001, with auth.uid() replaced by app_private.request_uid().
CREATE OR REPLACE FUNCTION app_private.session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.user_id = app_private.request_uid()
          AND p.active_session_nonce IS NOT NULL
          AND p.active_session_nonce::text =
              (nullif(current_setting('request.headers', true), '')::json ->> 'x-psu-session')
    )
$$;

CREATE OR REPLACE FUNCTION app_private.require_current_session() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.request_uid();
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF NOT app_private.session_ok() THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    RETURN uid;
END;
$$;

ALTER POLICY profiles_self_current_session ON public.profiles
    USING (user_id = app_private.request_uid() AND app_private.session_ok());

COMMIT;
