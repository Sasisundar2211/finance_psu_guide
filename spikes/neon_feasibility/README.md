# Neon feasibility spike: validation only

**Status (25 September 2026): the harness is ready and self-tested. Neon itself is NOT yet validated,**
because no development credentials are configured. Nothing here touches Phase 9A, the Django
reference, or any Neon branch other than `phase9-development`.

**Decision context.** The approved Phase 9 documents (D18–D30) name Supabase. Neon Postgres,
Neon Auth and the Neon Data API replace it only after the critical tests below pass and the
client approves a new decision (D31). Nothing is taken from the rejected Next.js/Neon draft (D1).

## Setup (one time; nothing is pasted into chat)

1. Copy `neon.env.example` to **`D:\financepsuguide-neon\.env.neon.development`**. It is git-ignored (`.gitignore` rule `.env.*`, verified with `git check-ignore`).
2. Fill in two secrets:
   * `NEON_API_KEY`: used read-only.
   * `NEON_DATABASE_URL`: the **pooled** `phase9-development` string.
   * Optionally, `NEON_MIGRATION_DATABASE_URL` (the direct string) for DDL.
3. On **phase9-development only** (Neon Console):
   * Add `http://localhost:8788` under Auth > Domains.
   * Enable the Data API with Neon Auth as the provider, leaving "Grant public schema access" **unchecked**.
   * Keep email verification **on**. The harness doesn't need it off: its synthetic `@example.com` users are marked verified in SQL, and the verification gate is tested separately.

The only tooling is the repo's existing venv (psycopg with libpq 18, and PyJWT) plus the Neon REST API. No global installs, no Neon CLI, and no onboarding agent.

## Run order

```bash
cd D:/financepsuguide-neon/spikes/neon_feasibility
PY=D:/financepsuguide/.venv/Scripts/python.exe
$PY neon_check.py preflight   # read-only: branch identity, TLS, Auth discovery, Data API
$PY neon_check.py usage       # read-only: size and consumption vs Free limits
$PY neon_check.py setup       # feas_* fixture over the direct connection
$PY neon_check.py atomic
$PY neon_check.py auth
$PY neon_check.py session
$PY neon_check.py rls
$PY neon_check.py perf
$PY neon_check.py wake --held # read-only, ~15-20 min
$PY neon_check.py teardown --purge-auth-test-users
```

Every task first proves, through the Neon API, that the connection's endpoint belongs to **exactly `phase9-development`**, which must not be the default branch or protected. Otherwise it prints `UNSAFE` and stops before any query. Output never contains passwords, keys, JWTs, cookies or reset tokens. Add `--json-out file.json` to keep the evidence.

## Requirements, tests and success criteria

| # | Requirement | Task | Success criterion | Status |
|---|---|---|---|---|
| A1 | Email registration | auth | `sign-up/email` returns 2xx and a `neon_auth.user` row exists | Not run (no credentials) |
| A2 | Email verification | auth | With verification on, sign-in before verifying is refused (4xx). Completing the link needs a real inbox | Not run; link completion **needs an inbox** |
| A3 | Login / logout | auth | Correct password gives 200 and a session; wrong password gives 4xx; after `sign-out`, `get-session` is empty | Not run |
| A4 | Password recovery | auth | Reset request 200; reset with token 200; old password refused; new password works | Not run (completion depends on the token being readable on the branch; otherwise needs an inbox) |
| A5 | Google OAuth | auth | Initiation redirects to accounts.google.com with a client_id. Completion needs a human | Initiation not run; **completion untested** (client OAuth app needed) |
| A6 | Secure sessions | auth | HttpOnly cookie session; JWT verifies against the branch JWKS; `sub` equals the user; session row stored server-side | Not run |
| A7 | Single active session | session | After a second login, the first browser is refused (4xx) on its **next** RPC and sees 0 protected rows; the newest keeps working | Not run; design validated locally |
| B1 | RLS | rls | Anonymous read and write refused | Not run |
| B2 | Student isolation | rls | Other students' rows invisible; forged inserts and updates refused | Not run |
| B3 | Purchase authorization | rls | No content without an entitlement; after a verified payment only that course's content; expiry revokes; self-grant refused | Not run |
| B4 | Exam data protection | rls | Answer key unreadable; another student can't read or write an attempt | Not run |
| B5 | Admin protection | rls | Student refused by admin function and can't add themself as admin; listed admin allowed | Not run |
| B6 | Previous Papers fail closed | rls | 0 rows for every student, including paying ones, until an eligibility policy is approved | Not run |
| C1 | Atomic, idempotent purchase | atomic | 8 concurrent identical webhooks through the pooler give exactly 1 grant and 7 "duplicate"; order verified; a conflicting payment gives an audit row; wrong amount, currency or order grant nothing | Not run |
| C2 | Authoritative deadline | atomic | A save after the deadline finalizes the attempt; later saves are refused | Not run |
| C3 | Concurrent submit and scoring | atomic | Autosave waits for submit's row lock, then is refused; 2 concurrent submits return one identical stored score | Not run |
| D1 | Inactivity and wake-up | wake | Compute reaches `idle` with no traffic; cold reconnect succeeds within 3 retries (time recorded) | Not run |
| D2 | Connection recovery | wake --held | After a suspend, a new pooled connection succeeds (a held connection may break; clients must retry) | Not run |
| D3 | Pooling | preflight / atomic | Pooled and direct connections both verify TLS; C1–C3 pass through the pooler | Not run |
| D4 | Performance | perf | p50/p95 recorded for round trip, indexed read, autosave, payment grant, new connection, Data API RPC. Measured, not asserted (D7) | Not run |
| D5 | Storage and compute | usage | Actual size and consumption vs Free limits (100 CU-h/month, 0.5 GB, 5 GB egress) | Not run |

**Critical before Phase 9A may be amended:** preflight, A1, A3, A6, A7, B1–B6, C1–C3 and D1 PASS. A2, A4 and A5 must be at least partially validated, with the remaining gaps accepted in writing.

## Verified so far

* `test_offline.py`: **16/16 PASS**. Covers exact-branch enforcement: production refused; any other branch refused; default or protected refused even with the right name; the database name alone is not accepted; a migration URL on another endpoint is refused. It also covers service-URL derivation, TLS parameters, and redaction.
* `selftest-local` (Postgres 18.6, throwaway DB): **21/21 PASS**. This is harness evidence, not Neon evidence.
* **Mutation checks:** each of these makes its matching check FAIL:
  * removing the payment `FOR UPDATE`;
  * checking before locking in autosave;
  * dropping the nonce from RLS;
  * ignoring entitlement expiry;
  * a permissive `is_admin`;
  * opening Previous Papers.

## Not covered (open)

* The Cloudflare Workers runtime path (Neon serverless driver or Hyperdrive). Brevo as Neon Auth's email sender.
* Full Google OAuth. Backups and restore on Free (6-hour PITR, 1 manual snapshot, no scheduled backups).
