-- LOCAL TEST STUBS ONLY — never applied to Neon. Run by a superuser before the
-- migration, which then runs as a NON-superuser owner modelled on neondb_owner.
--
-- Mirrors phase9-development as audited on 2026-09-26:
--   * schema neon_auth owned by role neon_auth; the owner role is a member of
--     neon_auth, authenticated and anonymous (roles are created by the test).
--   * column names/types of neon_auth."user" / neon_auth.session.
--   * auth.user_id() → text and auth.uid() → uuid. Live they are C functions in
--     pg_session_jwt, which fall back to PostgREST's request.jwt.claims `sub`
--     when no session JWT was initialised; these stubs implement that fallback.
--     Whether the live Data API populates the claims (and request.headers) is
--     proven only by the live E2E (E8).

CREATE SCHEMA neon_auth AUTHORIZATION neon_auth;
CREATE TABLE neon_auth."user" (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           text NOT NULL UNIQUE,
    name            text NOT NULL,
    "emailVerified" boolean NOT NULL DEFAULT false,
    "createdAt"     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE neon_auth.session (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token       text NOT NULL UNIQUE,
    "userId"    uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "expiresAt" timestamptz NOT NULL
);
-- Better Auth linked sign-in methods ("providerId": credential | google | …); D62 directory reads it.
CREATE TABLE neon_auth.account (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "accountId"  text NOT NULL,
    "providerId" text NOT NULL,
    "userId"     uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    "createdAt"  timestamptz NOT NULL DEFAULT now()
);
-- Better Auth verification tokens (D32 d32_reset_identity; columns as audited on
-- phase9-development 2026-10-03). A password-reset row is
-- identifier = 'reset-password:<token>', value = the user's id.
CREATE TABLE neon_auth.verification (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identifier  text NOT NULL,
    value       text NOT NULL,
    "expiresAt" timestamptz NOT NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE neon_auth."user" OWNER TO neon_auth;
ALTER TABLE neon_auth.session OWNER TO neon_auth;
ALTER TABLE neon_auth.account OWNER TO neon_auth;
ALTER TABLE neon_auth.verification OWNER TO neon_auth;

CREATE SCHEMA auth;
CREATE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT CASE WHEN auth.user_id() ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
                  THEN auth.user_id()::uuid END $$;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
GRANT EXECUTE ON FUNCTION auth.user_id(), auth.uid() TO PUBLIC;
