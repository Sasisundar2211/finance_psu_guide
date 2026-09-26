# DRAFT — Neon support report (NOT SUBMITTED)

**Subject:** pg_session_jwt 0.5.0: `auth.uid()` returns NULL when the extension first loads inside a `SECURITY DEFINER` function called through the Data API; `authenticated` has no USAGE on schema `auth`

> Sanitized: no credentials, JWTs, cookies, emails or session values are included.
> Fill in the bracketed identifiers when submitting (they are not secrets, but are
> withheld from this draft): project `[PROJECT_ID]`, branch `[BRANCH_ID]`
> (non-default development branch), endpoint `[ENDPOINT_ID]`.

## Environment
- Region: AWS ap-southeast-1 (Singapore); Postgres **18.6**.
- **Neon Auth** (managed Better Auth) + **Neon Data API** enabled on the branch; Data API provider: Neon Auth; "Grant public schema access" **unchecked**.
- Extension **pg_session_jwt 0.5.0**; not in `shared_preload_libraries` or `session_preload_libraries`.
- `pg_session_jwt.jwk` is not set on the database, so the extension runs in its fallback mode (reads `request.jwt.claims`).
- Observed: 2026-09-26 (approx. 14:30–15:45 UTC).

## Summary
An RPC exposed through the Data API is a `SECURITY INVOKER` SQL wrapper that calls a `SECURITY DEFINER` function (owned by `neondb_owner`) in a non-exposed schema. The definer function calls `auth.uid()`. With a valid Neon Auth JWT, `auth.uid()` returns NULL **whenever that call is the first `auth.*` call on the backend connection**, and `current_setting('request.jwt.claims', true)` is then empty for the rest of the request. On a connection where the extension was already loaded, the same call returns the correct user. The result is intermittent authentication failures that depend on Data API connection reuse.

Separately, calling `auth.uid()` directly in `SECURITY INVOKER` code as `authenticated` fails with `42501 permission denied for schema auth`.

## Evidence (sanitized)
Temporary probes returned only booleans, role names, SQLSTATEs and backend PIDs. Each call used the same valid JWT; `auth.uid()` was the first `auth.*` call, and the only thing evaluated before it was whether `pg_session_jwt.audit_log` appears in `pg_settings` (i.e. whether the library is already loaded on that backend).

| Probe | Extension loaded before call | Result |
|---|---|---|
| `SECURITY DEFINER` (as `neondb_owner`, session_user `authenticator`) | **no** (fresh backend) | `auth.uid()` NULL, `request.jwt.claims` **empty** (8 of 8) |
| same, next call on the **same PID** | yes | `auth.uid()` correct, claims present |
| `SECURITY DEFINER`, backend already loaded | yes | correct (15 of 15; independent of any custom request header) |
| `SECURITY INVOKER` (as `authenticated`) | — | `42501 permission denied for schema auth` |

Fresh backends were produced by terminating the Data API's `authenticator` connections on the development branch between calls.

Catalog facts:
- Schema `auth` is owned by `cloud_admin` with a NULL ACL. `authenticated`, `anonymous` and `authenticator` lack USAGE; `neondb_owner` has USAGE but no grant option, so it cannot grant it.
- `auth.*` functions are C functions (`$libdir/pg_session_jwt`) with the default PUBLIC EXECUTE.
- `authenticated` role config: `statement_timeout=8s`.

## Likely mechanism (our reading; please confirm)
pg_session_jwt registers `request.jwt.claims` (and `pg_session_jwt.jwt`) as its own GUCs with `GUC_NOT_WHILE_SEC_REST` (`src/gucs.rs`). Because the library is loaded lazily, the Data API's per-request value is initially a placeholder. When the library first loads inside a `SECURITY DEFINER` function (`InLocalUserIdChange()`), converting the placeholder appears to fail or discard the value, so `request.jwt.claims` is empty and `auth.uid()` returns NULL for that request.

## Questions
1. Is this a known issue, and is preloading `pg_session_jwt` (for example via `session_preload_libraries`) available or planned for Data API branches?
2. Is `authenticated` intended to lack USAGE on schema `auth` when "Grant public schema access" is off? Your RLS examples call `auth.user_id()` from policies evaluated as `authenticated`.
3. Can you confirm that `request.jwt.claims` is set by the Data API **only** from a JWT whose signature, `exp` and issuer it has verified, on connections that log in as `authenticator`?
4. Is `session_user = 'authenticator'` a stable property of Data API requests that customers may rely on?
5. How should customers refresh the Data API schema cache after DDL? `NOTIFY pgrst, 'reload schema'` did not make new functions resolvable (`PGRST202`) within 180 s.

## Our current workaround (development only)
The workaround reads `sub` from `request.jwt.claims` in our own helper, without calling `auth.*`. The claims are trusted only when `session_user = 'authenticator'` and `role = 'authenticated'`, and only while `exp` is in the future and `sub` is a UUID; anything else yields NULL (fail closed). We would prefer to use `auth.uid()` once the initialization behavior is resolved.
