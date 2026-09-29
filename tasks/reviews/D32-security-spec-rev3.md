# D32 revision 3: per-account authentication limiter (for approval)

Status: **SPECIFICATION ONLY. Not implemented, not a decision.**
- Supersedes rev 1 (`D32-security-spec.md`) and the rev 2 fixes in `release-gate-audit-2026-09-29.md` §4.
- Rev 1 sections not changed here still apply: threats A1–A5, key derivation §5.1, enumeration §6, logging, and the Google path being uncounted.
- Anchors: REQ-ACC-01..04, D14/D19 (Google additive, e-mail identifier), D20, D31.1, D31.3 (`psu_worker` runs named server-only functions), D18.2 (SECURITY DEFINER in `app_private`, pinned `search_path`), D30 (no cron and no routine administration).

## 1. What rev 3 corrects

| Rev 2 defect | Rev 3 correction |
|---|---|
| **Storage cap not atomic.** "At the cap, a new key overflows" implied a `count(*)` check before insert. Two concurrent first attempts could both see `count < cap` and both insert. Pruning could also race the count. | **Sharded, transactional row counters** (§3). Each of 16 shard rows holds the exact number of stored keys in that shard. A new key is admitted only by `UPDATE … SET rows = rows + 1 WHERE shard = s AND rows < cap_per_shard RETURNING`, a conditional increment under the row lock. That runs in **the same transaction** as the insert, and any undo of it or any prune decrement also happens in that transaction. **Invariant: `shard.rows = count(*)` of that shard's stored keys, at every commit.** |
| **Trusted-device cookie under-specified**: its secret, what it binds to, how it is revoked, and its theft impact. | §4: a separate secret; bound to the account key, device id, issue time and a per-account **epoch**; issued only after a verified sign-in plus claim; revoked for all of the account's devices by bumping the epoch; never forwarded to Neon; a stolen cookie adds only one device budget. |
| **Password-reset recovery trusted client data.** Rev 2 had the reset page send the e-mail, to be used "only as a throttle key". A caller could then clear **someone else's** cool-down by pairing a victim's e-mail with any valid token of their own. | §5: the account is derived **server-side from the reset token itself**, looked up by a server-only function. The clearing happens **only after Neon Auth accepted the reset (2xx)**. No client-supplied e-mail is used. |

## 2. Where it runs (unchanged)

It runs inside the `/api/auth/*` proxy Worker, before forwarding. It uses one server-only Postgres call per covered request, plus one after a successful sign-in or reset. There are no new services (no Durable Objects, KV, Turnstile, queues or cron). The Google path is not counted.

## 3. Data model and atomic cap

All of this lives in `app_private`:
- RLS enabled with **no** policies.
- No grants to `anonymous`, `authenticated` or `psu_worker` on the tables.
- `psu_worker` gets `EXECUTE` on the four functions in §3.2 only.

```sql
CREATE TABLE app_private.auth_throttle (
  key bytea NOT NULL CHECK (octet_length(key) = 32),
  bucket text NOT NULL CHECK (bucket IN ('signin', 'device', 'email')),
  shard smallint NOT NULL CHECK (shard BETWEEN 0 AND 15),        -- = get_byte(key, 0) % 16
  window_start timestamptz NOT NULL, attempts integer NOT NULL CHECK (attempts >= 0),
  day_start timestamptz NOT NULL, day_attempts integer NOT NULL DEFAULT 0 CHECK (day_attempts >= 0),
  strikes smallint NOT NULL DEFAULT 0 CHECK (strikes BETWEEN 0 AND 10),
  last_block_at timestamptz, blocked_until timestamptz,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (key, bucket));
CREATE INDEX ON app_private.auth_throttle (shard, expires_at);
CREATE TABLE app_private.auth_throttle_shard (                      -- 16 rows, created by the migration
  shard smallint PRIMARY KEY CHECK (shard BETWEEN 0 AND 15),
  rows integer NOT NULL CHECK (rows >= 0 AND rows <= 62500));     -- 16 × 62,500 = 1,000,000 hard cap
CREATE TABLE app_private.auth_device_epoch (                        -- trusted-device revocation
  key bytea PRIMARY KEY CHECK (octet_length(key) = 32), epoch integer NOT NULL DEFAULT 0);
CREATE TABLE app_private.auth_email_budget (day date PRIMARY KEY, sent integer NOT NULL CHECK (sent >= 0));
```

The `CHECK (rows <= 62500)` backs the cap in the schema itself: even a buggy function cannot exceed it.

### 3.1 `d32_hit` algorithm

One transaction, `READ COMMITTED`, `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, database clock only.

1. **Existing key:** `UPDATE auth_throttle … WHERE key = $k AND bucket = $b RETURNING …`. This takes the row lock and applies §6's rules: window roll, "denied during cool-down without counting", strike decay.
2. **New key** (step 1 found no row):
   1. `UPDATE auth_throttle_shard SET rows = rows + 1 WHERE shard = $s AND rows < 62500 RETURNING shard`.
      - **No row returned means the shard is full.** Apply the overflow rule (§6.4) and write nothing for this key.
   2. `INSERT … ON CONFLICT (key, bucket) DO UPDATE … RETURNING (xmax = 0) AS inserted`.
      - If a concurrent first attempt won the insert (`inserted = false`), run `UPDATE auth_throttle_shard SET rows = rows - 1 WHERE shard = $s` **in this same transaction**.
3. **Bounded prune, same transaction, same shard only:** delete up to 20 rows of shard `$s` with `expires_at < now()`, using `FOR UPDATE SKIP LOCKED`, and decrement the shard row by the number deleted. Pruning only one's own shard keeps each counter's arithmetic local. `SKIP LOCKED` means a prune never waits on a live attempt.
4. Return `(allowed boolean, retry_after integer)` only. No counters leave the database.

Resulting properties:
- The cap is exact, not approximate.
- Storage is bounded (1,000,000 × about 110 B, about 110 MB) regardless of attack rate.
- An existing row, such as a victim's cool-down, is **never evicted** before `expires_at`.
- Contention is spread over 16 rows: at the cap-filling rate of about 560 new keys/s, that is about 35 conditional updates per second per shard.

### 3.2 Functions (all `REVOKE ALL … FROM PUBLIC`; `EXECUTE` for `psu_worker` only)

| Function | Purpose |
|---|---|
| `app_private.d32_hit(p_key bytea, p_bucket text, p_device_epoch integer DEFAULT NULL) → (allowed, retry_after)` | §3.1. For `device`, `p_device_epoch` must equal the account's current epoch. Otherwise the call returns `device_valid = false` and the Worker falls back to the `signin` bucket. |
| `app_private.d32_success(p_key bytea)` | After a 2xx sign-in: deletes the account's `signin` row (shard counter decremented in the same transaction). Returns the current device epoch, for issuing the cookie. |
| `app_private.d32_reset_identity(p_token text) → text` | §5: the normalised e-mail of the account the **unexpired** reset token belongs to, else NULL. Read-only. |
| `app_private.d32_after_reset(p_key bytea)` | After a 2xx reset: clears `signin` and `device` rows for the account, and increments its device epoch, which revokes all of its trusted devices. |

`d32_email_budget` works as in rev 1 §5.4, except that only e-mails actually **allowed** are counted.

## 4. Trusted device

The cookie is `__Host-psu-td`, with `Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000` (90 days).

**Value:** `v1.<device_id>.<issued_at>.<epoch>.<mac>`
- `device_id` is 16 random bytes, base64url.
- `mac = HMAC-SHA256(D32_DEVICE_SECRET, "td:v1" ‖ account_key ‖ device_id ‖ issued_at ‖ epoch)`.

**Security properties:**
- `D32_DEVICE_SECRET` is **separate** from `D32_KEY_SECRET`. It is a Pages secret, never in the repo, logs or fixtures. Rotating it revokes every trusted device.
- **Issuance:** only after an upstream **2xx** sign-in **and** a successful session claim. It is reissued (rotated `issued_at`) on each successful password sign-in.
- **Verification** happens in the Worker, in constant time:
  - The cookie must be at most 90 days old, and the MAC must match the account key derived from the e-mail in this request, so a cookie for account A never helps against account B.
  - The epoch must equal the account's current epoch, checked atomically inside `d32_hit`.
  - A malformed or invalid cookie is simply ignored: the shared `signin` budget applies. It is never an error that reveals anything.
- **Budget:** a valid cookie uses the `device` bucket, keyed by `HMAC(key ‖ device_id)`, with the same limits as `signin`. So:
  - a student on their own device is unaffected by an attacker exhausting the shared bucket;
  - a **stolen** cookie gives the thief one extra device budget (5 per 15 min), no more.
- **Revocation:** a verified password reset (§5), or secret rotation.
- **Never forwarded:** the proxy forwards only `__Secure-neon-auth.*` cookies (`neonAuthCookies`, unchanged, and tested). The cookie is not readable by page script, since it is HttpOnly.
- **Storage:** no per-device row, except the device bucket's throttle row, which lives under the same cap.

## 5. Verified password-reset recovery

1. `POST /api/auth/reset-password` arrives with `{token, newPassword}`.
2. **Before forwarding**, the Worker calls `d32_reset_identity(token)`.
   - This reads Neon Auth's own verification record server-side (the pattern the e2e suite already relies on).
   - It returns the account's e-mail only for a valid, unexpired reset token. The caller already holds that token, so this discloses nothing new.
3. The request is forwarded **unchanged**. Neon Auth alone decides whether the reset succeeds.
4. **Only on an upstream 2xx**, and only if step 2 returned an account, the Worker computes that account's key and calls `d32_after_reset`:
   - the cool-down is cleared;
   - all of the account's trusted devices are revoked.
5. **Fails safe.** If Neon changes its internal verification schema, `d32_reset_identity` returns NULL: nothing is cleared, and the student waits out the cool-down, at most 15 min. That is a lost convenience, never a security gap. Test T-10 pins the schema assumption so a Neon change is noticed.

## 6. Proposed limits (decision D32-3)

| Item | Value |
|---|---|
| Sign-in budget per account (`signin`) and per trusted device (`device`) | 5 attempts per 15-min window, counted **before** forwarding; a 2xx sign-in clears the account bucket |
| Cool-down ladder | 60 → 120 → 240 → 480 → **900 s cap** |
| During a cool-down | Denied **without counting**; no new strike |
| Strike decay | Strikes reset to 0 after 24 h without a new block |
| Expiry | `signin` and `device` rows: 30 min after the later of window end and `blocked_until`. `email` rows: 24 h |
| E-mail per recipient | 3/hour and 10/day across sign-up, verification and reset; only **allowed** sends count |
| Global e-mail budget | Follows the Brevo plan. On Free (300/day): sign-up and verification stop at 250; reset may use the last 50 |
| Hard cap and overflow (§6.4) | 1,000,000 stored keys. At a full shard, a new key without a trusted-device cookie shares **one** overflow budget of 20 attempts per 10 s across the whole shard. This is logged as an under-attack condition |
| Failure mode (D32-2) | `d32_*` error or timeout (the 10 s client timeout, `2ec3edd`; proposed tighter 1.5 s for these calls) → **503 fail-closed** for covered actions; Google sign-in unaffected |
| Response (D32-4) | 429 `{"code":"TOO_MANY_ATTEMPTS"}` with `Retry-After` (clamped to 3600), identical for existing and unknown e-mails; P-3's countdown renders it |

## 7. The six decisions (for approval)

| # | Decision | Recommendation |
|---|---|---|
| **D32-1** | Architecture: proxy Worker + four server-only Postgres functions, HMAC keys, sharded exact cap, no new services | Approve |
| **D32-2** | On a limiter database failure: fail **closed** (503) or fail open | Fail closed |
| **D32-3** | The limits in §6 | Approve as proposed, or amend |
| **D32-4** | Capped e-mail actions answer **429 + Retry-After** (honest), or a neutral 2xx (hides the cap from a real student too) | 429 |
| **D32-5** | Trusted-device cookie (§4) and verified reset recovery (§5). Accept the residual: a victim on a **new** device can still be cooled down for at most 15 min, with Google and verified reset still available | Approve |
| **D32-6** | Turnstile: not now. Revisit only if overflow (§6.4) or A2/A4 abuse is observed; it needs separate approval as new technology | Not now |

## 8. Tests required before D32 is "done" (none written yet)

| ID | Level | Proves |
|---|---|---|
| T-1 | SQL | Budget 5, then the 6th is denied. Ladder 60/120/240/480/900 with the cap. Denied-during-cool-down attempts do not count or add strikes. Strike decay after 24 h. Window roll. `d32_success` clears |
| T-2 | SQL | Grants: API roles cannot execute or select anything; `psu_worker` has EXECUTE on the 4 functions only and SELECT on no table. `search_path` pinned. RLS on with no policies |
| T-3 | SQL concurrency | 50 connections × `d32_hit` on one **new** key → exactly 5 allowed and exactly **one** row stored, with the shard counter +1 (not +50) |
| **T-4** | **SQL concurrency (atomic cap)** | Shard cap set to 100 in a test build. 300 concurrent **distinct** new keys → exactly 100 admitted, 200 overflow. `shard.rows = count(*)` afterwards. Concurrent prune + insert storm → invariant holds and the CHECK is never hit. The migration's reconciliation query returns 0 mismatches |
| T-5 | SQL | Flooding with new keys never removes an existing un-expired row (a victim's cool-down survives a full shard) |
| T-6 | SQL | Expiry and bounded prune (at most 20 per call, own shard only, counter decremented). E-mail rows at 24 h |
| T-7 | Worker unit | HMAC and normalisation vectors. Malformed e-mails not counted. The 429 is identical for known and unknown e-mails. No forward when denied. 503 fail-closed on a database error, a timeout or a missing secret. No automatic retry. The Google path is untouched |
| **T-8** | **Worker unit (trusted device)** | A valid cookie uses the device bucket. Rejected, falling back to shared: forged MAC; another account's cookie; expired (> 90 days); stale epoch; malformed. Verification is constant-time. The cookie is never forwarded upstream. It is issued only after a 2xx sign-in plus claim, and rotated on success |
| **T-9** | **Worker unit + SQL (verified reset)** | Clearing happens only after an upstream 2xx **and** a server-derived account. A victim's cool-down is **not** cleared by an attacker's own valid token plus the victim's e-mail. Upstream 4xx → nothing cleared. After a reset, all trusted devices are revoked (epoch +1) |
| T-10 | SQL | `d32_reset_identity` against Neon's verification record: valid token → account; expired, unknown or other-type token → NULL. Pins the schema assumption |
| T-11 | Mutation | Admit a new key without the conditional increment → T-4 fails. Count after forwarding → T-3/T-7 fail. Use a client e-mail for reset clearing → T-9 fails. Skip the epoch check → T-8 fails. Log the e-mail → the log-scan test fails |
| T-12 | Hosted cms-dev (small, spaced) | At most 8 wrong sign-ins on one throwaway address → the 6th gets 429 with the countdown; another address is unaffected; the trusted device still signs in; a verified reset clears the cool-down; E1–E9 still 36/36 |
| T-13 | Staging (capacity plan) | Throttle-table size and shard contention, plus `d32_hit` latency, under the A1 and SH scenarios |

After approval: record D32 in `DECISIONS.md` → migration (next free number) with a rollback script → implement test-first (T-1..T-11) → cms-dev → T-12. Staging T-13 runs only with the capacity stages.
