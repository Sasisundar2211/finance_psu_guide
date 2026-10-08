# D32 — per-account authentication limiter: security specification (for review)

Status: **SPECIFICATION ONLY — not implemented, not a decision.** Written 2026-09-29 at the client's request
(task 4). Nothing here is in `DECISIONS.md` until the client approves it. No migration, Worker code or
configuration exists for it.

Requirement anchors: REQ-ACC-01..04 (local + Google auth), D14/D19 (Google additive; email is the identifier),
D20 (single session), D31.1 (same-origin `/api/auth/*` proxy), D31.3 (Workers use only the least-privilege
role `psu_worker`, which runs named server-only functions), D18.2 layout rule (SECURITY DEFINER in
`app_private`, pinned `search_path`), D30 (no routine administration after handover).

## 1. Why it is needed

T0 (`tasks/evidence/t0-2026-09-29/T0-report.md`, PARTIAL) measured:
- Neon Auth limits **direct** callers at 5 sign-ins per ~10 s.
- It did **not** limit 8 sign-ins in 4.6 s sent **through our proxy**.
- The most likely cause is that the proxy supplies no client IP, and Better Auth skips its limiter when it
  has none (`tasks/reviews/neon-support-question.md`).

Other layers today:
- P-1, the single Free zone rule (300 per 10 s per IP), is a flood backstop, not a brute-force control.
- P-3 only shapes the client's behaviour.

So, until D32 exists, nothing we control limits password guessing against one account, or e-mail bombing of
one recipient, through our site.

## 2. Threats in scope

| # | Threat | D32 control | Not covered by D32 (who covers it) |
|---|---|---|---|
| A1 | Online password guessing on **one** account, from one or many IPs | Per-account attempt budget + escalating cool-down | — |
| A2 | Password **spraying**: a few guesses on each of many accounts | Only up to the per-account budget per account | P-1 per-IP flood rule; Neon's global limits (pending Q1); strong-password policy |
| A3 | **E-mail bombing** one recipient via reset / verification / sign-up | Per-recipient e-mail cap | — |
| A4 | **Brevo quota exhaustion** (300/day on Free) by many recipients, locking real students out of reset e-mails | Global e-mail budget with a reserve (§5.4) | Turnstile (not approved) |
| A5 | **Account enumeration** via D32 itself (responses, timing, counters) | Key and responses independent of account existence (§6) | Neon Auth's own responses (already neutral; tested E-suite) |
| A6 | **Victim lockout**: attacker keeps a student's password login cooling down | Cool-down capped at 15 min, never permanent; Google sign-in not throttled by D32 | Residual; see §8 |
| A7 | **Table growth**: attacker sprays millions of distinct e-mails to fill storage (0.5 GB Free) | Bounded row size, opportunistic pruning, P-1 bounds rate | — |

Out of scope: session theft (D20), token guessing on `/reset-password` (Neon tokens are single-use and
high-entropy; P-1 covers floods), Google OAuth abuse (Google's controls).

## 3. Where it runs

The limiter runs inside the existing `/api/auth/*` proxy Worker (`serverless/lib/auth-proxy.js`), before
the request is forwarded. The steps:

1. Parse the JSON body. This is already needed to forward it.
2. For a covered action (§4), read `email` and normalise it (§5.1).
3. Call **one** server-only Postgres function as `psu_worker` (§5.3). It atomically records the attempt and
   returns `{allowed, retry_after}`.
4. If `allowed = false`, answer **429**, with `retry-after: <n>` and a neutral JSON body. Do **not** call
   Neon Auth. P-3's countdown already handles this answer.
5. Otherwise forward as today. For sign-in, a **2xx** answer triggers one `reset` call (§5.3). No other
   outcome refunds the attempt.

No new technology is needed:
- **No** Durable Objects, KV, Redis, queues or cron.
- Workers KV is not atomic.
- Durable Objects and the Workers Rate Limiting binding are outside the approved stack (CLAUDE.md), and the
  binding counts per location, not globally.
- Postgres is already on the path and is the only atomic store we have.

## 4. Actions and limits (proposed values — client to confirm)

| Action (proxy path) | Counted when | Budget per account key | On exceed |
|---|---|---|---|
| `sign-in/email` | every POST with a well-formed e-mail, **before** forwarding | 5 attempts per 15-min window; a 2xx resets the window | cool-down 60 s, then 2×: 120, 240, 480, **900 s max**; 429 + Retry-After |
| `request-password-reset` | every POST | **Shared e-mail cap:** 3 per recipient per hour **and** 10 per recipient per day, across these three actions | 429 + Retry-After until the window frees a slot |
| `send-verification-email` | every POST | (same shared cap) | (same) |
| `sign-up/email` | every POST (it sends a verification e-mail) | (same shared cap) | (same) |
| `reset-password` (token) | not per account (no e-mail in body) | — | P-1 only |
| Google (`sign-in/social`, callback) | **not counted** | — | Google + Neon controls |

Why sign-in counts **attempts, not failures**:
- Counting failures needs the upstream result first. With the count taken afterwards, 50 parallel guesses
  would all pass the check before any failure is recorded (§7).
- Counting at check time and refunding only on success bounds parallel guessing to the budget.
- A legitimate student who signs in successfully is reset immediately, so they never feel the budget.

The limits are the rev 2/3 figures:
- 5 attempts per 15 minutes on one account is well above normal typing errors.
- It is far below what guessing needs.
- A shared IP does not matter here: the key is the account, not the IP.

**Change from rev 2 (decision point D32-4):** rev 2 answered capped e-mail actions with a *neutral 2xx*.
This spec proposes a **429 + Retry-After**:
- It does not enumerate: the counter exists for any address tried, whether or not the account exists (§6).
- It is honest to a real student, who otherwise believes an e-mail was sent.
- P-3 already renders it.

If the client prefers the neutral 2xx, only step 4 changes for e-mail actions.

## 5. Design

### 5.1 Key derivation
- `norm = lower(trim(email))`. This matches how Better Auth stores e-mails.
- Reject bodies whose `email` is missing, over 254 characters or not a string. Such bodies go to Neon
  unchanged, which rejects them. They count nowhere, so malformed input cannot create rows.
- `key = HMAC-SHA256(D32_KEY_SECRET, "d32:v1:" || norm)`: 32 bytes, computed in the Worker with WebCrypto.
- `D32_KEY_SECRET` is a Worker secret (`wrangler pages secret put`), never in the repo, logs or fixtures.
- Rotating the secret resets all counters. That is acceptable, and it is the documented emergency reset.
- The database never sees the e-mail address. Rows cannot be joined to `neon_auth.user` without the secret.

### 5.2 Data model (new migration, next free number; 0006 is currently proposed for owner-grant expiry)

```sql
CREATE TABLE app_private.auth_throttle (
  key            bytea       NOT NULL CHECK (octet_length(key) = 32),
  bucket         text        NOT NULL CHECK (bucket IN ('signin', 'email')),
  window_start   timestamptz NOT NULL,
  attempts       integer     NOT NULL CHECK (attempts >= 0),
  day_start      timestamptz NOT NULL,            -- email bucket: daily cap
  day_attempts   integer     NOT NULL DEFAULT 0 CHECK (day_attempts >= 0),
  strikes        smallint    NOT NULL DEFAULT 0 CHECK (strikes BETWEEN 0 AND 10),
  blocked_until  timestamptz,
  updated_at     timestamptz NOT NULL,
  PRIMARY KEY (key, bucket)
);
CREATE INDEX ON app_private.auth_throttle (updated_at);        -- pruning
CREATE TABLE app_private.auth_email_budget (                    -- global Brevo budget (A4)
  day date PRIMARY KEY, sent integer NOT NULL CHECK (sent >= 0));
```

- Both tables live in `app_private`: not exposed through the Data API, no grants to `anonymous`,
  `authenticated` or `psu_worker`.
- RLS is enabled with **no policies**. This is defence in depth: even an accidental grant returns nothing.
- Row size is about 110 bytes, so 1 M rows is about 110 MB (A7, §5.5).

### 5.3 Functions (all `SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, owner = migration role)

| Function | Grant | Behaviour |
|---|---|---|
| `app_private.d32_hit(p_key bytea, p_bucket text) RETURNS TABLE(allowed boolean, retry_after integer)` | `EXECUTE` to `psu_worker` only | **One statement**: `INSERT … ON CONFLICT (key, bucket) DO UPDATE … RETURNING`. It rolls the window if expired, applies `blocked_until`, increments `attempts` (and `day_attempts` for `email`), sets a new cool-down / strike when the budget is passed, and returns the verdict. Time is `now()` (database clock); the Worker's clock is never used. |
| `app_private.d32_reset(p_key bytea)` | `EXECUTE` to `psu_worker` only | `DELETE … WHERE key = p_key AND bucket = 'signin'` after a 2xx sign-in. |
| `app_private.d32_email_budget(p_reserve integer) RETURNS boolean` | `EXECUTE` to `psu_worker` only | Increments today's global counter atomically. Returns false once `sent` reaches `daily_limit - p_reserve` for sign-up/verification. Password reset may use the reserve (§5.4). |

- `REVOKE ALL … FROM PUBLIC` on every function.
- Inputs are validated inside: `p_bucket` must be in the set and the key must be 32 bytes, otherwise an
  exception is raised.
- The functions never return counters, only `allowed` and `retry_after` in whole seconds.
  - Sign-in cool-down: up to 900.
  - E-mail caps: the time until a slot frees. This can exceed an hour for the daily cap, so the Worker
    clamps the header to 3600, the limit the proxy and P-3 already enforce. The page then says "about 60
    minutes", and the next deliberate click re-checks.

Why a single upsert and not `SELECT … FOR UPDATE` then `UPDATE`:
- `INSERT … ON CONFLICT DO UPDATE` takes the row lock itself, including for the *first* attempt.
- For a brand-new key, a `SELECT … FOR UPDATE` has no row to lock, so two first attempts would race.
- It is one round-trip over Neon HTTP (about 10–30 ms), which matters for Worker CPU and wall time.

### 5.4 E-mail abuse controls
1. **Per-recipient cap**: 3/hour and 10/day across sign-up, verification and reset (A3).
2. **Global daily budget** (A4):
   - Brevo Free is 300/day.
   - Sign-up and verification stop at 300 − 50 = **250**.
   - Password reset may use the last 50, so a flood of sign-ups cannot stop real students from recovering
     their accounts.
   - Past the budget, the answer is 429, with Retry-After set to the seconds until the next UTC midnight,
     capped at 3600 and re-checked on the next click.
   - These figures must follow the Brevo plan actually bought (currently the Free tier).
3. No e-mail is ever resent automatically (P-3). Only a deliberate click after the wait resends.
4. Scripted sign-up from many recipients is still possible up to the global budget. Turnstile is the real
   control for that, and it needs separate approval (D32-6).

### 5.5 Pruning without cron (D30: no routine administration)
- Every `d32_hit` call, with probability 1/50 (Worker-side `crypto.getRandomValues`), also deletes up to
  200 rows older than 2 days. It does this with
  `DELETE … WHERE ctid IN (SELECT ctid … ORDER BY updated_at LIMIT 200)`, run in the same function as a
  second statement, after the verdict is computed.
- `auth_email_budget` keeps about 30 days of rows, pruned the same way.
- Expected size: normal use is well under 10 k rows. Under attack, growth is bounded by P-1's per-IP rate
  and by pruning, and §9 T-8 measures it.

## 6. Account-enumeration protection
- The key is derived from the normalised address, **whether or not the account exists**. The row, the
  budget and the 429 are identical for real and unknown addresses.
- The 429 body is constant (`{"code":"TOO_MANY_ATTEMPTS"}`) and the same for every action. It carries no
  count and no hint about the account.
- `d32_hit` runs **before** forwarding, for every covered request. Its latency is independent of account
  existence. D32 adds no timing difference; Neon's own timing is Neon's (already neutral in our tests).
- `d32_reset` runs only after a 2xx sign-in. That already proves the password, so it reveals nothing new.
- Reset, verification and sign-up keep Neon's neutral 2xx behaviour below the cap. The page's neutral
  text stays 2xx-only (task 5 fix, `c1bced0`).
- Logs: the Worker logs only `action`, `allowed` and `retry_after`. It never logs the e-mail or the key.

## 7. Concurrency
- Race: N parallel requests for one key. The upsert serialises them on the row lock, so exactly
  `budget` are allowed and the rest see `allowed = false`. This holds for the very first attempt too,
  because `ON CONFLICT` arbitrates the insert.
- Race: a success-reset against in-flight attempts. A reset deletes the row, and a concurrent hit either
  runs before it (then reset) or recreates a fresh row. Both are safe: at worst a legitimate student gets
  one extra attempt.
- No lost updates: no read-modify-write happens in the Worker. All arithmetic is inside the single
  statement.
- The Worker never retries `d32_hit` (a retry would double-count), and it never retries an upstream auth or
  e-mail request.
- No advisory locks, no serialisable isolation needed. `READ COMMITTED` plus the row lock is sufficient,
  and T-3 proves it.

## 8. Failure behaviour (decision D32-2)

| Failure | Proposed behaviour | Reasoning |
|---|---|---|
| `d32_hit` error or timeout (> 5 s; was 1.5 s until RC6.1 — a suspended Neon compute's cold start plus the HTTP round trip exceeded 1.5 s and failed the first covered request after idle closed, production 2026-10-08; counting and fail-closed semantics unchanged) on **sign-in** and the e-mail actions | **Fail closed: 503** "Sign-in is briefly unavailable, please try again", no forward | Neon Auth keeps its users and sessions in the same Neon database (`neon_auth` schema). If the throttle call cannot reach Postgres, sign-in is very likely failing anyway, so failing closed costs little availability and never opens an unlimited guessing window. |
| Same, on **e-mail** actions | **Fail closed: 503**, no e-mail sent | An outage must not become an unmetered e-mail relay. |
| Error only in `d32_reset` after a successful sign-in | Ignore; the student is signed in | The window expires by itself within ≤ 15 min. |
| `D32_KEY_SECRET` missing in the environment | Worker refuses covered actions with 503 and logs a config error | Fail closed, like `CMS_R2_PREFIX`. |
| **Client alternative** (rev 2 wording): fail **open** on sign-in | Forward without a check and log | Better availability during a partial DB fault, but it reopens A1 exactly when monitoring is weakest. **Recommend fail-closed**; the client decides. |

- The 503 is not a 429, so P-3 shows a normal error with no countdown, and no automatic retry happens.
- Google sign-in does not pass through D32 and stays available.

**Victim lockout (A6) residual:**
- An attacker who knows a student's e-mail can keep that account's *password* sign-in cooling down
  (≤ 15 min at a time) by sending 5 attempts per window.
- Mitigations: the cap (never permanent), "Continue with Google" stays available (additive, D14; not a
  gate), and a password-reset e-mail still works within its own budget.
- Keying on (e-mail, IP) would weaken A1 and break shared-IP fairness, so it is not proposed.
- If this proves real in production, the next step is Turnstile on sign-in after the budget is exhausted.
  That needs approval.

## 9. Tests required before D32 is "done" (none written yet)

| ID | Level | What proves it |
|---|---|---|
| T-1 | SQL (pytest + PG18, like 0001–0005 suites) | Budget 5 → 6th denied; cool-down 60/120/240/480/900 cap; window roll; `d32_reset` clears; e-mail 3/h and 10/day; global budget 250 + reset reserve 50 |
| T-2 | SQL | Grants: `anonymous`/`authenticated` cannot execute or select; `psu_worker` can execute only the three functions and cannot select either table; `search_path` pinned (checked in `pg_proc.proconfig`); RLS on with no policies |
| T-3 | SQL concurrency | 50 parallel connections × `d32_hit` on one **new** key → exactly 5 `allowed`; repeat on an existing key; repeat with interleaved `d32_reset` → never more than budget + 1 |
| T-4 | SQL | Invalid bucket / 31-byte key → exception; no row written |
| T-5 | Worker unit (vitest) | Normalisation and HMAC vectors; malformed e-mail not counted; 429 body and headers identical for existing and unknown addresses; no forward when denied; reset only on 2xx; 503 fail-closed on DB error/timeout and on a missing secret; **no automatic retry** of `d32_hit` or upstream; Google paths untouched |
| T-6 | Mutation | Remove the lock/upsert (read-then-write) → T-3 fails; count after forwarding → T-3/T-5 fail; log the e-mail → log-scan test fails |
| T-7 | Hosted, cms-dev, small | ≤ 8 wrong-password sign-ins on one throwaway address → 6th is 429 with Retry-After and P-3 countdown; a second address is unaffected; a correct sign-in after the cool-down succeeds and resets; ≤ 4 reset requests on one throwaway address → 4th 429. Spaced per the 2026-09-27 lesson; no bursts |
| T-8 | Staging (task 6 plan) | Throttle-table growth and `d32_hit` latency under the k6 auth scenarios |
| T-9 | Regression | E1–E9 36/36 unchanged; unit suite green |

## 10. Cost and capacity
- +1 Postgres round-trip per covered auth POST, +1 on a successful sign-in. That is CU time on the
  Neon plan.
- It is small next to the sign-in itself, and §9 T-8 measures it.
- Worker CPU: about 1 ms for HMAC plus JSON parse.

## 11. Decisions requested from the client
1. **D32-1:** approve the design (Worker + one atomic Postgres function, HMAC key, no new services).
2. **D32-2:** failure mode on sign-in: **fail-closed (recommended)** or fail-open.
3. **D32-3:** budgets: 5 attempts per 15 min, cool-down up to 15 min; e-mail 3/h, 10/day; global 250 + 50 reserve.
4. **D32-4:** capped e-mail actions answer 429 (recommended) or a neutral 2xx.
5. **D32-5:** accept the A6 victim-lockout residual as described.
6. **D32-6:** Turnstile: not now (needs separate approval). Revisit if A2/A4 are seen.

After approval: record D32 in `DECISIONS.md`, then implement test-first (T-1..T-6), deploy to cms-dev
only, run T-7, then T-8 on staging.
