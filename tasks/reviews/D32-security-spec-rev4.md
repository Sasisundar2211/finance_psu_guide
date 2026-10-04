# D32 revision 4: per-account authentication limiter (for approval)

Status: **READY FOR CLIENT/ENGINEERING APPROVAL. Not implemented; no migration exists; not yet a decision.**

Rev 4 was accepted in principle on 2026-09-30, subject to three amendments (A1–A3 in §1A), which are applied here.
- Supersedes rev 3 (`D32-security-spec-rev3.md`, kept unchanged for the record), rev 1 and the audit §4 notes.
- Rev 1 sections not changed here still apply: threats A1–A5, key derivation, enumeration protection, logging, and the Google path being uncounted.
- Anchors: REQ-ACC-01..04, D14/D19, D20, D31.1, D31.3 (`psu_worker` runs named server-only functions), D18.2 (SECURITY DEFINER in `app_private`, pinned `search_path`), D30 (no cron).

## 1. What rev 4 corrects in rev 3

| # | Rev 3 problem | Rev 4 resolution (section) |
|---|---|---|
| 1 | `d32_hit` looked up the device epoch with the device **throttle** key, which is `HMAC(key ‖ device_id)` and cannot find `auth_device_epoch` (keyed by the account key). | `d32_hit` takes the **account key** and the **device throttle key** as separate arguments. The epoch is looked up by the account key; throttling uses the device key (§4, §6.1). |
| 2 | `d32_after_reset` claimed to clear every device throttle row. It cannot enumerate them: device keys are HMACs the database cannot derive. | After a verified reset it clears the account's **signin** row and **atomically upserts +1** the account's device epoch. Obsolete device rows are left to **expire naturally**; they are unusable anyway, because every cookie carrying the old epoch is now invalid (§5, §6.4). |
| 3 | A full shard went straight to overflow, even when it held expired rows. | Full-shard recovery: **one bounded prune** of expired rows in that shard (counter decremented in the same transaction), then **exactly one** retry of the admission, then overflow (§3.2). |
| 4 | The overflow "20 attempts per 10 s" had no defined storage and no concurrency rule. | Overflow state is **fixed columns on the 16 shard rows**. It is updated by a single `UPDATE … WHERE shard = $s RETURNING`, so concurrent callers serialise on that shard row (§3.3). |
| 5 | Function contracts were incomplete (no `d32_email_budget` details), and `d32_hit` was declared as returning only `(allowed, retry_after)` while the design also needed `device_valid`. | §6 enumerates **every** D32 function: arguments, return columns, grants, revoked privileges, `search_path`, and whether it is SECURITY DEFINER. `d32_hit` returns `(allowed, retry_after, device_valid)`. |
| 6 | Cool-down semantics were imprecise, with no rule for the attempt after a cool-down ends. | An exact state machine (§7), including **one recovery attempt** after each cool-down. |
| 7 | Creating an epoch for an account with no row was unspecified. | `INSERT … ON CONFLICT DO UPDATE … RETURNING`. A missing row means epoch **0**; the first reset makes it **1** (§5). |
| 8 | "About 110 MB" read like a hard limit. | **1,000,000 stored throttle rows is the exact logical cap**, enforced by the counters and a CHECK. About 110 MB is only an **estimate**; physical table plus index size is **measured in staging** (T-13) (§3.4). |

## 1A. Rev 4 amendments (2026-09-30)

| # | Amendment | Where |
|---|---|---|
| A1 | **Success clears the device budget too.** `d32_success(p_account_key, p_device_key DEFAULT NULL)` always deletes the account's `signin` row and, when the sign-in used a **valid** trusted device, also that exact `device` row. Both shard counters are adjusted in the same transaction. It returns `coalesce(epoch, 0)` and never creates an epoch row. The Worker passes `p_device_key` only when the matching `d32_hit` returned `device_valid = true`. | §4, §6.2, §7, T-2, T-5 |
| A2 | **Valid device at a full shard fails closed.** An existing valid-device row continues normally. A valid device whose row does not exist yet gets normal admission → bounded prune → exactly one retry. If the row still cannot be created, `d32_hit` raises SQLSTATE `PSU32` and the Worker answers **503**. It **never** uses the overflow budget, never falls back to the shared `signin` bucket, and never forwards without a throttle row. | §3.2, §3.5, §4, §6.1, T-5 |
| A3 | **Truthful e-mail Retry-After.** For recipient-hourly, recipient-daily and global-daily limits, `retry_after` is the actual earliest moment the action can become allowed, with **no 3600 clamp**. Sign-in behaviour is unchanged (≤ 900 s by construction). | §6.5, §6.6, §8, T-11 |

## 1B. Rev 4 clarification C1 (client, 2026-10-04): trusted-device issuance across sign-in and claim

§4 requires `__Host-psu-td` to be issued only after an upstream 2xx sign-in **and** a successful `/api/session/claim`, with the epoch returned by `d32_success`. These are two requests, and only the sign-in request holds the epoch and `device_valid`. The client clarified (not a redesign):

- **Sign-in request:** after an upstream 2xx, the Worker calls `d32_success` **exactly once** (the approved cleanup). It does **not** issue `__Host-psu-td`. It sets a short-lived **handoff** cookie `__Host-psu-tdh` (`Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=120`). The handoff carries only the device id, issue time, epoch and the `device_valid` result. Its MAC (`D32_DEVICE_SECRET`, domain `"tdh:v1"`) binds it to the account key and the Neon user id, which are not stored in it. It is not a trusted-device cookie: it is never read by `d32_hit`, never forwarded to Neon, and authorises nothing.
- **Claim request:** only after the claim succeeds, the Worker verifies and consumes the handoff (same account key from the Neon-verified session e-mail, same user id, unexpired; for `device_valid = true`, the request's own trusted-device cookie must name the same device). It then issues or rotates `__Host-psu-td` with the **epoch from the original `d32_success`**, and expires the handoff. The claim never calls `d32_success` or any other `d32_*` function.
- **Failure:** claim fails → no trusted-device cookie, and the handoff is expired. Missing, invalid, expired or mismatched handoff → the claim proceeds normally with no trusted-device cookie. Replay (the request already carries the trusted-device cookie this handoff produced: same device, `issued_at` ≥ the handoff's) → no second issuance. Google sign-in has no `d32_success` and therefore no handoff, so it never yields a trusted-device cookie.
- **Tests (Worker, before implementation):** 2xx + claim success → cookie issued with the original epoch; claim failure → none; handoff absent / expired / replayed / account mismatch / device mismatch → none; `d32_success` called exactly once per successful sign-in; the claim clears no limiter rows; an old-epoch cookie stays invalid after a reset.

**Implementation notes (resolved implementation choices; the §3.2/§6 contract is unchanged):**
- **Lock order.** `d32_admit` inserts the new row **before** the conditional shard increment, and removes its own row when the shard is full. Every D32 transaction therefore takes throttle-row locks before shard locks, and never waits on a throttle row while it holds a shard lock. The literal §3.2 order (increment, then insert) can deadlock against an existing-key caller that is pruning in the same shard. The counter is still exact at every commit.
- **Retry-After bounds.** A caller that waited on a row lock has an older `now()` than a block or overflow window a concurrent caller has just written. Its `retry_after` is therefore bounded to the contract range: 1..900 s (sign-in) and 1..10 s (overflow).
- **E-mail.** The routine prune runs before the global budget row is locked, which keeps the same lock order. `window_start`/`day_start` are set at the first **counted** send, so "oldest counted send + 1 h" is exact.

## 2. Where it runs (unchanged)

It runs inside the `/api/auth/*` proxy Worker, before forwarding. There is one server-only Postgres call per covered request, plus one after a successful sign-in or a verified reset. There are no new services (no Durable Objects, KV, Turnstile, queues or cron). Google sign-in is not counted.

## 3. Data model, admission, overflow, storage

All of this lives in `app_private`:
- RLS enabled with **no** policies.
- **No table grants** to `anonymous`, `authenticated` or `psu_worker`.
- Only the functions granted in §6 are callable by `psu_worker`.

```sql
CREATE TABLE app_private.auth_throttle (
  key            bytea NOT NULL CHECK (octet_length(key) = 32),   -- account key, or device key for bucket 'device'
  bucket         text  NOT NULL CHECK (bucket IN ('signin', 'device', 'email')),
  shard          smallint NOT NULL CHECK (shard BETWEEN 0 AND 15), -- = get_byte(key, 0) % 16
  window_start   timestamptz NOT NULL,
  attempts       integer  NOT NULL CHECK (attempts >= 0),          -- forwarded attempts in the window
  recovery_used  boolean  NOT NULL DEFAULT false,                  -- §7: the one post-cool-down attempt
  day_start      timestamptz NOT NULL,
  day_attempts   integer  NOT NULL DEFAULT 0 CHECK (day_attempts >= 0),   -- 'email' only
  strikes        smallint NOT NULL DEFAULT 0 CHECK (strikes BETWEEN 0 AND 10),
  last_block_at  timestamptz,
  blocked_until  timestamptz,
  expires_at     timestamptz NOT NULL,
  PRIMARY KEY (key, bucket));
CREATE INDEX auth_throttle_shard_expiry ON app_private.auth_throttle (shard, expires_at);

CREATE TABLE app_private.auth_throttle_shard (          -- exactly 16 rows, inserted by the migration
  shard                  smallint PRIMARY KEY CHECK (shard BETWEEN 0 AND 15),
  rows                   integer NOT NULL CHECK (rows >= 0 AND rows <= 62500),   -- 16 × 62,500 = 1,000,000
  overflow_window_start  timestamptz NOT NULL DEFAULT 'epoch',
  overflow_attempts      integer NOT NULL DEFAULT 0 CHECK (overflow_attempts >= 0));

CREATE TABLE app_private.auth_device_epoch (            -- a row exists only after a verified reset
  key   bytea PRIMARY KEY CHECK (octet_length(key) = 32),   -- ACCOUNT key
  epoch integer NOT NULL CHECK (epoch >= 1));

CREATE TABLE app_private.auth_email_budget (            -- one row per UTC day
  day date PRIMARY KEY, sent integer NOT NULL CHECK (sent >= 0));
```

### 3.1 Invariant
For every shard `s`, **at every commit**:

`auth_throttle_shard.rows = count(*) FROM auth_throttle WHERE shard = s`.

Every insert or delete of an `auth_throttle` row changes the shard counter **in the same transaction**. The migration also ships a reconciliation query (T-6).

### 3.2 Admission of a new key (inside the calling function's transaction)
1. `UPDATE auth_throttle_shard SET rows = rows + 1 WHERE shard = $s AND rows < 62500 RETURNING shard`. This is a conditional increment under the shard-row lock.
2. **If no row is returned (the shard is full): full-shard recovery.**
   1. Delete up to **20** rows of shard `$s` with `expires_at < now()`, locked `FOR UPDATE SKIP LOCKED`.
   2. `UPDATE auth_throttle_shard SET rows = rows - <deleted> WHERE shard = $s`.
   3. Repeat step 1 **exactly once**.
3. **If there is still no row:**
   - for the account `signin` bucket (no valid device cookie): overflow (§3.3); no throttle row is written for this key;
   - for a **valid trusted device** whose `device` row does not exist: **fail closed**. `d32_hit` raises SQLSTATE `PSU32` (`D32_STORAGE_EXHAUSTED`) and the Worker answers **503** (§3.5). No overflow, no fallback to the shared `signin` bucket, no forwarding without a throttle row.
4. **If admitted:** `INSERT … ON CONFLICT (key, bucket) DO UPDATE … RETURNING (xmax = 0) AS inserted`. If a concurrent first attempt won (`inserted = false`), then `UPDATE auth_throttle_shard SET rows = rows - 1 WHERE shard = $s` in this same transaction.
5. **Routine prune**, after the verdict, for any call (existing or new key): the same bounded delete of up to 20 expired rows in the caller's shard, with the counter decremented in the same transaction. A prune never waits on a live attempt, because of `SKIP LOCKED`.

### 3.3 Overflow window (fixed state, serialised on the shard row)
Overflow is used only when admission fails after recovery. It applies to a **new** key without a valid trusted-device cookie.

```sql
UPDATE app_private.auth_throttle_shard
   SET overflow_window_start = CASE WHEN now() >= overflow_window_start + interval '10 seconds'
                                    THEN now() ELSE overflow_window_start END,
       overflow_attempts     = CASE WHEN now() >= overflow_window_start + interval '10 seconds'
                                    THEN 1 ELSE overflow_attempts + 1 END
 WHERE shard = $s
RETURNING overflow_attempts, overflow_window_start;
```

- The verdict: `allowed = overflow_attempts <= 20`. When denied, `retry_after = ceil(overflow_window_start + 10 s − now())`, at least 1.
- Denied calls **do** increment `overflow_attempts`, which is harmless (the value is only compared against 20), and it keeps the statement single and unconditional.
- **Concurrency:** it is a single UPDATE on one row, so concurrent callers serialise on that shard row's lock. The window rolls over atomically. No read-modify-write happens in the Worker.
- The event is logged by the Worker as `d32_overflow` (no key and no e-mail). It is an under-attack signal.

### 3.4 Storage
- **The logical cap is exact:** 1,000,000 stored throttle rows (16 × 62,500), enforced by §3.2 and the `CHECK`.
- **Physical size is an estimate only:** about 110 bytes per row plus the index suggests about 110–200 MB at the cap. Physical table plus index size is **measured in staging** (T-13) and reported. It is not claimed as a limit.
- `auth_device_epoch` grows only with verified resets (real accounts holding a valid reset token), not with attack volume.
- `auth_email_budget` has one row per day. It is pruned to 30 days inside `d32_email_hit`.

### 3.5 Residual availability behaviour during complete shard storage exhaustion
If a shard stays full after its bounded prune and one retry (an attacker has filled it with un-expired rows, the case §3.4 bounds):
- **existing** throttle rows (a student already mid-window, or a device already tracked) continue normally;
- **new untrusted sign-ins** in that shard share the overflow budget (20 per 10 s per shard);
- **a trusted device signing in for the first time in its throttle window** gets **503** ("Sign-in is briefly unavailable, please try again"). It is not silently downgraded to a weaker or shared budget. Google sign-in and password reset remain available;
- this ends as soon as rows expire and are pruned (at most about 30 min after the attack stops, per `expires_at`).

This trades a rare, attack-induced availability loss for never forwarding an unthrottled password attempt. It is part of decision D32-5.

## 4. Trusted device

The cookie is `__Host-psu-td`, with `Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000` (90 days). These attributes are fixed and are **not** relaxed for any test tool.

**Value:** `v1.<device_id>.<issued_at>.<epoch>.<mac>`, where
`mac = HMAC-SHA256(D32_DEVICE_SECRET, "td:v1" ‖ account_key ‖ device_id ‖ issued_at ‖ epoch)`.

**Verification order** (Worker, then database):
1. **Worker:** parse the cookie; check its age is at most 90 days; compute `account_key` from this request's e-mail; verify the MAC in constant time. **Any failure → the cookie is ignored**: shared `signin` budget, `device_valid = false`, never an error.
2. **Worker:** compute `device_key = HMAC(D32_KEY_SECRET, "d32:dev:v1" ‖ account_key ‖ device_id)`.
3. **Database:** `d32_hit(p_account_key, 'signin', p_device_key, p_device_epoch)`.
   - Inside it: `current_epoch = coalesce((SELECT epoch FROM auth_device_epoch WHERE key = p_account_key), 0)`.
   - If `p_device_epoch = current_epoch`, the **device** bucket keyed by `p_device_key` is used, and `device_valid = true`. If that device row does not exist and cannot be admitted after one prune and one retry, `PSU32` → 503 (§3.2, §3.5).
   - Otherwise the account's **signin** bucket is used, and `device_valid = false`.
   - All of this happens in **one call**.

**Security properties:**
- **Issuance:** only after an upstream 2xx sign-in **and** a successful claim, with the epoch returned by `d32_success`. It is re-issued (rotated `issued_at`) on each successful password sign-in.
- **Success clears:** the Worker calls `d32_success(account_key, device_key)`, passing `device_key` **only** when this request's `d32_hit` returned `device_valid = true`. The account `signin` row and that device row are deleted.
- **Account binding:** a cookie for account A never validates for account B (the MAC and the device key both include the account key).
- **Theft impact:** a stolen cookie gives at most one extra device budget.
- **Revocation:** a verified reset (epoch +1), or rotating `D32_DEVICE_SECRET` (revokes every device).
- **Never forwarded** to Neon: `neonAuthCookies` forwards only `__Secure-neon-auth.*` (unchanged, tested). The cookie is not readable by page script.

## 5. Verified password-reset recovery and epoch upsert
1. `POST /api/auth/reset-password` arrives as `{token, newPassword}`.
2. **Before forwarding:** `d32_reset_identity(token)` → the account's normalised e-mail for a valid, unexpired reset token, else NULL.
3. The request is forwarded **unchanged**. Neon Auth alone decides whether the reset succeeds.
4. **Only on an upstream 2xx**, and only if step 2 returned an e-mail, the Worker computes `account_key` and calls `d32_after_reset(account_key)`. In **one transaction** it:
   - deletes the account's `signin` row, if any, and decrements its shard counter;
   - **upserts the epoch:**
     ```sql
     INSERT INTO app_private.auth_device_epoch AS e (key, epoch) VALUES (p_account_key, 1)
     ON CONFLICT (key) DO UPDATE SET epoch = e.epoch + 1
     RETURNING e.epoch;
     ```
     With no existing row (epoch treated as 0), this creates epoch **1**. With an existing row, it increments it. Concurrent resets serialise on the conflict row lock, so there are no lost updates.
   - **leaves the account's device throttle rows untouched.** They expire naturally at their `expires_at` and stay counted in the shard until pruned. They are unusable, because every cookie with the old epoch now fails validation.
5. **Fails safe:** if Neon's verification schema changes, `d32_reset_identity` returns NULL, nothing is cleared, and the student waits out the cool-down (at most 15 min). T-10 pins the schema assumption.

## 6. Function contracts (complete)

Common to all six functions:
- `LANGUAGE plpgsql` (or sql), owner = the migration role.
- `SET search_path = pg_catalog, pg_temp`. Every object reference is schema-qualified.
- `REVOKE ALL ON FUNCTION … FROM PUBLIC, anonymous, authenticated, psu_worker`, then only the grants listed.
- Inputs are validated inside: key lengths of 32 bytes, bucket and kind values. Invalid input raises SQLSTATE `22023` and writes nothing.
- The database clock (`now()`) only.

| # | Function | Kind | Arguments | Returns | EXECUTE granted to |
|---|---|---|---|---|---|
| 6.1 | `app_private.d32_hit` (raises `PSU32` for a valid device that cannot be admitted, §3.5) | SECURITY DEFINER | `p_account_key bytea` (32 B, required); `p_bucket text` (`'signin'` only in this version; `'email'` goes through 6.5); `p_device_key bytea DEFAULT NULL` (32 B when present); `p_device_epoch integer DEFAULT NULL` (≥ 0 when present) | `TABLE(allowed boolean, retry_after integer, device_valid boolean)`, exactly one row. `retry_after` is 0 when allowed, else whole seconds 1..900 | `psu_worker` |
| 6.2 | `app_private.d32_success` | SECURITY DEFINER | `p_account_key bytea` (32 B, required); `p_device_key bytea DEFAULT NULL` (32 B when present; passed only after `device_valid = true`) | `TABLE(epoch integer)`: `coalesce(auth_device_epoch.epoch, 0)`. **Never creates an epoch row.** Side effects in one transaction: delete `(p_account_key, 'signin')` if present; if `p_device_key` is present, delete `(p_device_key, 'device')` if present; each deletion decrements its own shard counter | `psu_worker` |
| 6.3 | `app_private.d32_reset_identity` | SECURITY DEFINER, `STABLE` | `p_token text` (1..512 chars) | `text`: the normalised e-mail for a valid, unexpired reset token, else NULL. Read-only | `psu_worker` |
| 6.4 | `app_private.d32_after_reset` | SECURITY DEFINER | `p_account_key bytea` | `TABLE(epoch integer)`: the new epoch, after the upsert (§5) | `psu_worker` |
| 6.5 | `app_private.d32_email_hit` | SECURITY DEFINER | `p_account_key bytea` (recipient key); `p_kind text` in (`'signup'`, `'verification'`, `'reset'`) | `TABLE(allowed boolean, retry_after integer)`. In one transaction: the recipient check (3/hour, 10/day), then the global budget via 6.6. The recipient row is counted **only if both allow**. `retry_after` (A3) = seconds until the **earliest** moment every failing limit allows again: hourly = oldest counted send in the hour + 1 h; daily = `day_start` + 24 h; global = next UTC midnight. When several fail, it is the **latest** of those moments. **No clamp** | `psu_worker` |
| 6.6 | `app_private.d32_email_budget` | **SECURITY INVOKER** (internal helper) | `p_kind text`; `p_daily_limit integer`; `p_reserve integer` | `TABLE(allowed boolean, retry_after integer)`. A conditional `UPDATE … SET sent = sent + 1 WHERE day = current_date AND sent < limit(kind)` (upsert on the first call of the day). `signup`/`verification` stop at `limit − reserve`; `reset` may use the reserve. `retry_after` = exact seconds to the next UTC midnight (**no clamp**, A3) | **none**: called only from 6.5, which runs as the owner |

**Internal helpers** (SECURITY INVOKER, no grants, callable only from the functions above because they run as the owner):
- `app_private.d32_admit(p_key bytea, p_bucket text, p_shard smallint) → boolean` (§3.2);
- `app_private.d32_overflow(p_shard smallint) → TABLE(allowed boolean, retry_after integer)` (§3.3);
- `app_private.d32_prune(p_shard smallint) → integer` (at most 20 rows, counter kept exact).

The **only SECURITY DEFINER functions are 6.1–6.5**. All helpers are SECURITY INVOKER, with `EXECUTE` revoked from PUBLIC and the API and worker roles.

## 7. Cool-down semantics (exact state machine, per throttle row)

Constants: budget **B = 5**; window **W = 15 min**; ladder **L = [60, 120, 240, 480, 900] s**, where strike *n* ≥ 5 uses 900; strike decay **D = 24 h**.

On each covered request (`d32_hit` on the chosen row, which is locked):

| Order | Condition | Action | Verdict |
|---|---|---|---|
| 1 | `last_block_at < now() − D` | `strikes = 0` (decay) | continue |
| 2 | `blocked_until > now()` | nothing counted, no strike | **deny**, `retry_after = blocked_until − now()` |
| 3 | `blocked_until ≤ now()` (or NULL) **and** `now() ≥ window_start + W`, whatever `attempts` is | window roll: `window_start = now(), attempts = 0, recovery_used = false` (strikes kept; they only decay by rule 1) | continue |
| 4 | `attempts < B` | `attempts += 1` (the request is **forwarded**) | **allow** |
| 5 | `attempts ≥ B` **and** a cool-down has already been served (`blocked_until` not NULL and `≤ now()`) **and** `recovery_used = false` | `recovery_used = true` (**exactly one recovery attempt** is forwarded, even inside the original window) | **allow** |
| 6 | Otherwise (`attempts ≥ B`, and either no cool-down yet, or recovery already used) | `strikes += 1` (max 10), `blocked_until = now() + L[min(strikes, 5)]`, `last_block_at = now()`, `recovery_used = false` | **deny** (this request is not counted) |

Plus two rules outside the table:
- **Success** (an upstream 2xx sign-in) → `d32_success` clears the **shared account throttle** (`signin` row) and, when the sign-in used a valid trusted device, **that device's throttle** (`device` row). Each counter drops by one per deleted row. The next failure on either starts a fresh row, at strike 0. A success on a trusted device therefore also lifts an attacker-induced lockout on the account's shared `signin` bucket.
- **`expires_at`** = `greatest(window_start + W, coalesce(blocked_until, 'epoch')) + 30 min`, and also at least `last_block_at + D` while `strikes > 0`, so that strikes can actually decay instead of the row expiring early.

Resulting behaviour for one account under repeated failures:
- 5 failed forwarded attempts;
- 6th request: denied, cool-down 60 s;
- after 60 s, **1** recovery attempt is forwarded;
- if it fails, the next request is denied with 120 s;
- then 1 recovery attempt, then 240 s, then 480 s, then 900 s;
- each further failure repeats **900 s**, which is the maximum;
- once 15 min have passed since the window started and no cool-down is running, the window rolls and the full budget of 5 returns; the strikes stay, so the next cool-down continues up the ladder;
- after 24 h without a new block, strikes return to 0.

A success at any point clears the account's `signin` row and the used device's row.

**E-mail buckets** (6.5) use windows of 3 per hour and 10 per day. They have no strikes and no recovery attempt: `retry_after` is the **exact** time until the action can be allowed again, with no clamp (A3).

## 8. Proposed limits (decision D32-3)

| Item | Value |
|---|---|
| Sign-in budget | B = 5 forwarded attempts per 15-min window, per account (`signin`) and per trusted device (`device`) |
| Cool-down ladder | 60 → 120 → 240 → 480 → **900 s max**; one recovery attempt after each cool-down |
| Strike decay | 24 h without a new block |
| E-mail per recipient | 3/hour, 10/day across sign-up, verification and reset; counted only when actually allowed |
| Global e-mail budget | Follows the Brevo plan. On Free (300/day): 250 for sign-up and verification, plus a 50 reserve usable by reset only |
| Storage cap | **Exactly** 1,000,000 stored throttle rows (logical) |
| Overflow | 20 attempts per 10 s **per shard**, for new keys without a valid device cookie, once the shard is full after recovery |
| Failure mode (D32-2) | Any `d32_*` error or timeout → **503 fail-closed** for covered actions; Google unaffected |
| Response (D32-4) | 429 `{"code":"TOO_MANY_ATTEMPTS"}` + `Retry-After`, identical for known and unknown e-mails. **Sign-in:** unchanged, ≤ 900 s. **E-mail:** the exact wait, **unclamped** (up to about 24 h). Implementing D32 must widen P-3's client parser (`psu-auth.js`, which currently accepts ≤ 3600 and otherwise shows 10 s) to accept these values, and format long waits ("about N hours") in the page. The proxy's 0–3600 validation of **relayed Neon headers** stays as is; D32's 429 is generated by the Worker, not relayed |

## 9. The six decisions (for approval)

| # | Decision | Recommendation |
|---|---|---|
| D32-1 | Architecture: proxy Worker + the five granted functions in §6, HMAC keys, sharded exact cap with full-shard recovery, fixed overflow state, no new services | Approve |
| D32-2 | Limiter database failure: fail **closed** (503) or fail open | Fail closed |
| D32-3 | The limits in §8, including the §7 state machine | Approve or amend |
| D32-4 | Capped e-mail actions answer 429 + Retry-After, or a neutral 2xx | 429 |
| D32-5 | Trusted device (§4, with success clearing that device's budget, A1) and verified reset (§5, epoch upsert, device rows expire naturally). Accept the residuals: (a) a victim on a **new** device can be cooled down for at most 15 min, with Google and verified reset still available; (b) during complete storage exhaustion of a shard, a trusted device without an existing throttle row gets **503** instead of a weaker budget (§3.5, A2) | Approve |
| D32-6 | Turnstile: not now | Not now |

## 10. Tests (T-1..T-13, rev 4; none written yet)

All T-1..T-6 and T-10 are SQL tests on a throwaway PG 18; concurrency tests use parallel connections. Shard caps are lowered in a test-only build.

| ID | Proves |
|---|---|
| **T-1 Cool-down ladder** | 5 forwarded failures allowed; the 6th request is denied with 60 s and not counted. While blocked, requests are denied without counting and without new strikes. After expiry, **exactly one** recovery attempt is allowed, even inside the original window; a second request right after it (no success) is denied with 120 s. Then 240, 480, 900, and 900 again (the cap). Strikes reset after 24 h without a block. `expires_at` keeps the row alive for the decay. The window rolls whenever the account is not blocked and 15 min have elapsed, even at `attempts = 5`: the next day's student gets a full budget, not a lone recovery attempt. Strikes are kept across a roll |
| **T-2 Success clears** | `d32_success` deletes the `signin` row (counter −1), and the next failure starts at strike 0. It returns epoch 0 with no epoch row, and **creates no row**. **A1:** (a) failures on a trusted device, then a successful login, then its next failure starts from a **clean device budget** (attempt 1, strike 0); (b) an attacker-induced `signin` lockout (blocked, strikes > 0) is **cleared** by a successful trusted-device login; (c) `p_device_key` omitted → only the `signin` row is deleted; (d) after clearing both rows (in the same or different shards), `rows = count(*)` for every shard |
| **T-3 Same-key concurrency** | 50 connections hit one **new** key: exactly one row stored, counter +1, at most 5 allowed. The same test on an existing key |
| **T-4 Exact shard-counter invariant** | Cap 100 on one shard. 300 concurrent distinct new keys → exactly 100 admitted and 200 overflow-handled. After the run, `rows = count(*)` for every shard; the CHECK is never violated; the reconciliation query returns 0 mismatches |
| **T-5 Full shard + expired rows + concurrent inserts** (+ **A2**: a full shard with **no** expired rows and a valid device whose row does not exist → one prune, one retry, then `PSU32`, the Worker answers 503, no overflow slot consumed, no `signin` row touched, **no forward**; a valid device whose row **already exists** in that full shard continues normally) | A full shard with 30 expired rows. 50 concurrent new keys → the first admissions recover by pruning (at most 20 per recovery), each retries admission **exactly once**, the rest overflow. The counter stays exact throughout. An un-expired victim row is **never** removed |
| **T-6 Prune and reconciliation** | The routine prune deletes at most 20 expired rows in the caller's own shard only, and decrements the counter in the same transaction. `SKIP LOCKED` never blocks a live attempt. The reconciliation query ships with the migration |
| **T-7 Overflow concurrency and window rollover** | With the shard full and no expired rows: 60 concurrent overflow calls within one window → exactly 20 allowed. After 10 s the window rolls over and 20 more are allowed. Denied calls get `retry_after` of 1..10. Both overflow columns change only through the single UPDATE |
| **T-8 Trusted device** | *Worker:* a forged MAC, another account's cookie, an age over 90 days, a malformed cookie → shared bucket, `device_valid = false`. *SQL:* `d32_hit` with the correct `p_account_key` and a matching epoch → device bucket; a mismatched epoch → signin bucket in the same call. The **epoch is looked up by the account key, never by the device key** (a test passes a device key that equals no account key). Cookie attributes are asserted exactly (`__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`). The cookie is never forwarded upstream |
| **T-9 Verified reset + epoch invalidation** | Only an upstream 2xx **and** a server-derived account clears anything. An attacker's own token plus a victim's e-mail does **not** clear the victim. After a reset: the signin row is gone; the epoch is incremented; a cookie with the old epoch → `device_valid = false`; the device throttle rows are **still present** and expire normally |
| **T-10 First-time epoch + reset identity** | For an account with no epoch row, `d32_after_reset` creates epoch 1. Two concurrent resets on a fresh account → epoch 2, no lost update, no duplicate-key error. `d32_reset_identity`: a valid token → the e-mail; expired, unknown or other-type token → NULL (pins Neon's verification schema) |
| **T-11 Contracts and grants** | For each of 6.1–6.6: exact argument types, return columns (`d32_hit` returns `allowed, retry_after, device_valid`), `prosecdef` (true only for 6.1–6.5), `proconfig` = the pinned `search_path`, and the ACL (EXECUTE for `psu_worker` on 6.1–6.5 only; none on 6.6 or the helpers; nothing for `anonymous` or `authenticated`). No table privileges for any API or worker role; RLS on with no policies. E-mail: 3/h, 10/day, global 250 + 50 reset reserve; a recipient is not counted when the global budget denies. **A3 exact Retry-After:** (a) hourly recipient limit: 3 sends at t0, t0+10 min, t0+20 min; a 4th at t0+30 min → `retry_after` = 1800 s (until t0+60 min); (b) daily recipient limit: the 10th counted send, then the next request → `retry_after` = seconds until `day_start` + 24 h, which is **> 3600** and not clamped; (c) global budget exhausted at 22:00 UTC → `retry_after` = 7200 s to UTC midnight, and after midnight the new day allows; (d) the Worker's `Retry-After` header equals the function value exactly, and P-3's widened parser shows "about N hours" |
| **T-12 Mutation + hosted** | *Mutations:* admission without the conditional increment → T-4 fails; skipping full-shard recovery → T-5 fails; overflow with read-then-write → T-7 fails; epoch lookup by device key → T-8 fails; `d32_success` ignoring `p_device_key` → T-2(a) fails; a full-shard valid device falling back to overflow or `signin` → T-5 (A2) fails; clamping the e-mail Retry-After to 3600 → T-11 (A3b) fails; deleting device rows on reset → T-9 fails; no upsert (INSERT only) → T-10 fails; a second recovery attempt allowed → T-1 fails. *Hosted cms-dev, small and spaced:* the 6th wrong sign-in → 429 with a countdown; a trusted device still signs in; a verified reset clears and revokes; E1–E9 still 36/36 |
| **T-13 Staging** | Under the A1 and SH scenarios: `d32_hit` latency, shard-row contention (spread vs a single hot shard), overflow behaviour, and the **measured physical size of the table plus indexes** at a known row count, extrapolated to the 1,000,000 cap and reported |

**After approval:** record D32 in `DECISIONS.md` → migration (next free number) with a rollback script → tests first (T-1..T-11) → implementation → mutations (T-12) → dev apply after a verified backup → cms-dev hosted (T-12) → staging (T-13) with the capacity stages.
