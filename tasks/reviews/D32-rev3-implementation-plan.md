# D32 rev 3: implementation plan and test matrix (NOT approved; plan only)

Specification: `D32-security-spec-rev3.md`.
- **No code, migration or deployment happens until the client approves decisions D32-1..6** (decision sheet B1).
- This plan is what runs on approval, in order. Every step is test-first, and each step's gate must pass before the next.

## 1. Work breakdown

| Step | Deliverable | Files | Gate |
|---|---|---|---|
| 0 | Record the decision (the six rows as approved, with any amended limits) | `docs/DECISIONS.md` (D32) | Client approval recorded |
| 1 | Tests first (they fail before the migration exists) | `serverless/db/tests/test_d32_limiter.py`, `test_d32_concurrency.py` | Tests exist and fail for the right reason |
| 2 | Migration: tables, 16 seeded shard rows with `CHECK (rows <= 62500)`, four functions (`SECURITY DEFINER`, pinned `search_path`, EXECUTE for `psu_worker` only), RLS on with no policies | `serverless/db/migrations/00NN_d32_limiter.sql` + `rollback/00NN_d32_limiter.down.sql` | T-1..T-6, T-10 pass; the full SQL suite stays green; the structure allow-list updated deliberately |
| 3 | Worker: key derivation (WebCrypto HMAC), per-action wiring in `auth-proxy.js`, trusted-device cookie issue/verify, reset recovery, 429/503 responses, secrets `D32_KEY_SECRET` and `D32_DEVICE_SECRET` | `serverless/lib/d32.js` (new), `lib/auth-proxy.js`, `lib/session-claim.js` (device cookie after a successful claim) | T-7, T-8, T-9 pass; vitest green |
| 4 | Mutation checks (T-11) | — | Each planned mutation fails at least one test |
| 5 | Dev apply: verified backup → dry-run → apply to `phase9-development` → Data API schema refresh | `neon_dev.py migrate` | Backup restore digest-identical; migration applied |
| 6 | cms-dev deploy (Preview secrets set by the owner) + hosted T-12 (small, spaced) + E1–E9 | — | T-12 pass; E1–E9 36/0 |
| 7 | Staging T-13 (with capacity stages A1/SH, after their approval) | — | Measured contention and latency within the capacity plan's targets |

## 2. Test matrix

**Existing (rev 3 §8):** T-1..T-13.

**Concurrency and contention tests for the 16-counter cap (added here):**

| ID | Scenario (throwaway PG 18; shard cap lowered to a small value in a test-only build) | Pass condition |
|---|---|---|
| C-1 | 50 concurrent first attempts, **same** new key | One row stored; that shard's counter +1 exactly; 5 allowed |
| C-2 | 300 concurrent **distinct** new keys, all hashing to **one** shard (cap 100) | Exactly 100 admitted, 200 overflow; `rows = count(*)` = 100; CHECK never violated |
| C-3 | 1,600 concurrent distinct keys spread over **all 16** shards (cap 100 each) | Each shard ≤ 100, and per shard `rows = count(*)`; total ≤ 1,600 |
| C-4 | Insert storm + prune in parallel (keys pre-expired in the same shard) | The invariant holds after every transaction (checked by a reconciliation query after the run); no deadlock; `SKIP LOCKED` prune never blocks an attempt |
| C-5 | Insert races an `ON CONFLICT` loser (two transactions, same key, interleaved with advisory-lock choreography) | The loser's counter increment is undone in the same transaction; counter = rows |
| C-6 | Victim cool-down + a full shard flooded with new keys | The victim row survives until `expires_at`; the victim stays denied during its cool-down |
| C-7 | Contention timing: 16 workers × 500 new keys each, then the same volume on 1 shard (worst case) | Records p50/p95/p99 of `d32_hit` for spread vs single-shard. This **reports** numbers; the pass threshold is set at staging (T-13), not invented here |
| C-8 | Rollback while under load: `.down.sql` after a C-3 run | Drops the objects; later auth still works through the fallback (the Worker config flag off) |
| C-9 | Reconciliation query `SELECT shard, rows, (SELECT count(*) …) FROM auth_throttle_shard` | Zero mismatches after every concurrency test; this same query is shipped as an operator check |

**Worker-level contention:** T-7 adds a check that the Worker makes exactly one `d32_hit` round-trip per covered request, and never retries it.

## 3. Dependencies and risks

- **Neon internal schema** for reset tokens (`neon_auth.verification`), used by `d32_reset_identity`. T-10 pins it. If Neon changes it, recovery degrades to "wait out the cool-down", not to a security gap.
- **Two new Worker secrets** are required per environment. They are created by the client (D30): Preview for cms-dev, then Production at 9I.
- **Latency:** one extra database round-trip per covered request (about 10–30 ms on the Neon HTTP path). It is measured in T-12 (dev) and T-13 (staging).
- **Interaction with P-1:** a 300 per 10 s per-IP zone rule sits in front of D32. D32 does not replace it.

## 4. Estimated effort (after approval)
About 2 working days for steps 1–4, plus half a day for steps 5–6. Step 7 runs with the capacity stages.
