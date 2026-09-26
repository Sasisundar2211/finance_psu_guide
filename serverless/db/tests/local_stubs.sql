-- LOCAL TEST STUBS ONLY — never applied to Neon.
-- Emulates what Neon provides on a branch: the Neon Auth tables this slice reads
-- (column names/types copied from phase9-development on 2026-09-26) and the Data
-- API roles plus auth.user_id(), which reads the PostgREST JWT claims setting.
-- Whether Neon's real auth.user_id() behaves the same is proven by the live E2E.

CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anonymous NOLOGIN;

CREATE SCHEMA neon_auth;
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

CREATE SCHEMA auth;
CREATE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anonymous;
GRANT EXECUTE ON FUNCTION auth.user_id() TO authenticated, anonymous;
