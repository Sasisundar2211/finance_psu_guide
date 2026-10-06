# P4 — D32 hosted acceptance on cms-dev (2026-10-06) — PASS (development)

Deployment `5888e3ca` (commit `ce81c65`) on `https://cms-dev.finance-psu-guide.pages.dev`; database
`phase9-development` with 0012 applied 2026-10-05 21:58 IST after a fresh encrypted backup + restore rehearsal
(`D:/financepsu-backups/2026-10-05-pre-0012b`, outside the repo) and `verify_0012_dev.py --compare` **PASS 58/58**.
Production untouched. Database observations were read-only (row counts/attempts/epochs; no keys, no e-mails).

| Check | Result | Evidence |
|---|---|---|
| Automated smoke (unknown address) | **PASS 12/12**: 5 forwarded 401, 6th **429 `Retry-After: 60`** neutral body, still blocked not escalated, other address unaffected, no trusted-device/handoff cookie without a 2xx, malformed e-mail not counted | `logs/hosted-d32-smoke.txt` |
| Normal sign-in + claim handoff | **PASS**: after an e-mail+password sign-in the browser holds `__Host-psu-td` (owner confirmed in DevTools; value never shared) | owner observation 2026-10-06 13:28 IST |
| Trusted device accepted (server) | **PASS**: one wrong-password replay with that cookie (masked local dialog; cookie never printed/stored) → HTTP 401 and a **`device`** row (14:43:48 IST), `signin` unchanged. Cookie structure: v1, 22-char device id, 43-char MAC, epoch 0, issued ≈100 min earlier | `td_replay_result.json` (structure + status only) |
| Trusted device used by the browser | **PASS (confirmed browser test)**: the owner's single browser wrong-password attempt at ≈15:14 IST counted in a **`device`** row (15:14:12, shard 11) | read-only row listing |
| Verified reset → epoch upsert | **PASS**: epoch 0 → 1 (first reset), 1 → 2 (clean repeat); the reset request counted in the recipient's `email` row; the account's `signin` row cleared by the reset | read-only counts |
| Reset invalidates the old device | **PASS**: after the clean reset with **no sign-in in between**, the wrong attempt at 19:06:23 IST landed in **`signin`** (shard 4 = this account), not `device` | read-only row listing |
| Counter invariant | 0 mismatches at every observation | `d32_reconcile` |
| DB failure → 503 fail closed | Not induced on hosted (would require breaking the shared dev database); proven by unit tests (error, timeout, PSU32, missing secret/runner → 503, never forwarded) and Worker mutation probes 11/11 | `serverless/test/d32-worker.test.js` |

## Rows recorded as user activity, not fully attributable (owner's instruction — no cause inferred)
- 13:12:59 IST `signin` (this account): the first browser wrong-password attempt; did not use the device bucket.
- 15:13:37 IST `signin`, shard 7, 4 attempts (another account key).
- 15:15:44 IST `signin`, shard 4 (this account; cleared by the first reset).
- 15:37:34 IST `device`, shard 1, 1 attempt (after the first reset).

The 15:14:12 `device` row is the confirmed browser test; the clean reset sequence (19:05–19:06) is the confirmed
invalidation test.

**Result: P4 (D32 rev 4) CLOSED for development.** Production rollout remains a separate, gated step.
