# P4 — D32 rev 4 local gate (2026-10-04) — LOCAL PASS; Neon steps BLOCKED (network)

Nothing applied to `phase9-development`, nothing deployed, production untouched. DECISIONS.md D32 (+ clarification C1),
spec `tasks/reviews/D32-security-spec-rev4.md` §1B. Migration **0012** (reserved) is new; **0013** stays applied and unrenumbered.

| Check | Result | Log |
|---|---|---|
| vitest (full) | 645/645 (582 → +63: `d32-worker.test.js` 56, parser 5, pages 2) | logs/vitest.txt |
| SQL (full, local PG 18.6) | 311/311 (225 → +86) | logs/sql.txt |
| SQL — D32 only | 86/86 (`test_d32_limiter` 71, `test_d32_concurrency` 15) | logs/sql-d32.txt |
| Branch guard offline | 14/14 | logs/guard-offline.txt |
| Branch guard live / migrate dry-run | **BLOCKED**: Neon API (443) OK, Postgres TCP 5432 times out from this network (all 3 endpoint IPs, 30 s) | logs/guard-live.txt, logs/migrate-dry-run.txt |
| Build | exit 0 | logs/build.txt |
| Browser UI (mock): blog 9, checkout 37, courses 12, mocks 16, papers 8, practice 10, resources 18, student 37, students 12 | 159/159 | logs/ui-*.txt |
| SQL mutation probes (T-12) | 13/13 caught (conditional increment, recovery, epoch-by-device-key, success ignores device, A2 fallback, 3600 clamp, reset deletes device rows, INSERT-only epoch, second recovery, overflow non-increment, blocked counted, unbounded prune, success creates epoch) | scratch copy, tree untouched |
| Worker mutation probes | 11/11 caught (forward before count, fail-open, success device key, td at sign-in, replay, device match, user binding, reset from body e-mail, 3600 clamp, handoff expiry, e-mail logged) | scratch copy, tree untouched |
| gitleaks (lib, test, db, scripts, docs, tasks/reviews) | no leaks except one pre-existing false positive: `scripts/measure-quota.mjs:131` fake password `pw-123456789` (commit d948d44, 2026-09-26) | logs/gitleaks-worktree.txt |

## Behaviour proven (SQL unless noted)
- **Fail closed:** any `d32_*` error/timeout/PSU32 or a missing secret/runner → 503 `limiter_unavailable`, nothing forwarded, `d32_hit` never retried (vitest).
- **Retry-After exact:** fresh block = 60/120/240/480/900; remaining cool-down = ceil, 1..900; overflow 1..10; e-mail hourly 1800 s, daily 79200 s (> 3600, unclamped), global = seconds to UTC midnight; the Worker header equals the function value (vitest).
- **Budgets:** account key ≠ device key; matching epoch → device bucket, else signin, in one call; epoch looked up by the account key only (decoy row keyed by the device key ignored); missing epoch = 0.
- **Ladder:** 5 forwarded → 6th denied 60 s, not counted; blocked requests never count or add strikes; exactly one recovery attempt per served cool-down; 900 s cap; strikes ≤ 10; after 15 min (not blocked) the full budget returns, strikes kept; decay after 24 h.
- **Success:** clears the signin row and the valid device row (counters exact across shards); returns coalesce(epoch, 0); creates no epoch row.
- **Reset:** clears signin, epoch upsert 0→1→2, concurrent resets → no lost update; device rows left to expire; old-epoch cookie → `device_valid = false`. `d32_reset_identity`: valid → normalised e-mail; expired/unknown/other-type/LIKE-pattern → NULL.
- **Storage:** 16 shards × 62500 = exactly 1,000,000 (CHECK + conditional increment, production build); bounded prune ≤ 20 in own shard, SKIP LOCKED, counter in the same transaction; recovery = admit → prune → exactly one retry (`pg_stat_xact_user_functions`: d32_admit = 2); then overflow 20 / 10 s per shard (serialised; 60 concurrent → exactly 20); a valid trusted device with no row at a full shard → PSU32 → 503, no overflow slot, no signin fallback.
- **Concurrency:** 50 same-key → 5 allowed, 1 row; 300 distinct keys in one shard → exactly 100 stored; 1,600 over 16 shards; reconcile view 0 mismatches after every run; no deadlocks (3 consecutive runs).
- **Grants:** nine `d32_*` functions (six contract + three helpers); SECURITY DEFINER + EXECUTE for `psu_worker` on exactly five; `d32_email_budget` and helpers: no grant (psu_worker → 42501); tables RLS on, no policies, no privileges; hostile default privileges still closed.
- **C1 (vitest):** sign-in 2xx → `d32_success` exactly once + 120 s handoff only; claim success → `__Host-psu-td` with the original epoch; claim failure / absent / expired / replayed / account / user / device mismatch / tampered → none; claim calls no `d32_*`; Google never yields a cookie.
- **UI:** parser accepts 1..86400 s; "about N hours" above 90 min; 503 → "Sign-in is briefly unavailable…".

## Physical footprint (§3.4, measured locally; staging re-measure = T-13)
PostgreSQL 18.6, 250,000 rows: heap 33.6 MB + indexes 20.9 MB = 54.5 MB → **218 B/row ≈ 208 MB at the 1,000,000-row logical cap**
(spec estimate 110–200 MB; the cap is logical and exact, the physical size is a measurement, not a limit).

## Implementation notes (spec §1B, contract unchanged)
Insert-before-increment lock order (the literal §3.2 order can deadlock); Retry-After bounded to the contract range for
callers that waited on a lock; e-mail windows start at the first counted send.
