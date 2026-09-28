# N2 — R2 (migration 0005) applied to `phase9-development` only

- Review: SQL body unchanged from the reviewed proposal (`d984b6d`); only the header comment was updated to
  its approved status. Files moved `db/proposed/` → `db/migrations/0005_superseded_nonces_index.sql` and
  `db/rollback/0005_superseded_nonces_index.down.sql`; test renamed `db/tests/test_0005_superseded_index.py`.
- **Production: not applied.**

## Steps (2026-09-29 IST)

| Time | Step | Result | Evidence |
|---|---|---|---|
| 02:37:31–02:37:58 | **Verified backup** + restore rehearsal (`rehearse_restore.sh`, new `KEEP_DUMP_DIR`) | kept `D:\financepsu-backups\2026-09-29\phase9-development-20260929T023745.dump` (88 880 B, SHA-256 `404d9819…ce47`, outside every repo); the same bytes restored into a disposable PG 18: **21 tables identical** (row counts + content digests); ledger 0001–0004 | `backup-and-rehearsal-before-0005.txt` |
| 02:37:55 | Rollback rehearsal on the copy (0005 up → down → second down refused → up; 0004 down/up) | PASS | same |
| 02:40:26–02:40:29 | `neon_dev.py migrate --dry-run` then `migrate` (branch guard: `phase9-development`) | 0005 applied; ledger 0001–0005 | terminal output quoted in the report |
| 02:41 | Measure on dev (EXPLAIN ANALYZE inside rolled-back transactions) | 14 rows / 1 page: planner keeps a 1-buffer Seq Scan (0.06 ms) — correct at this size; with seqscan disabled the prune uses `superseded_nonces_superseded_at_idx`; `psu_worker` still cannot read the table | `dev-measure.txt` |
| — | Performance at scale (throwaway PG 18.6, 200 003 rows, 3 expired) | prune **1 277 → 7 buffers** | `db/tests/test_0005_superseded_index.py` |
| 02:42 | Hosted E1–E9 (logins fire the 0004 trigger that prunes) | **36 PASS / 0 FAIL**; E5 displacement PSU01 etc. | `e2e-E1-E9-after-0005.txt` |
| 02:45:07–02:45:21 | Post-apply rehearsal on a fresh copy of the migrated dev DB | 21 tables identical; 0005 down/up and 0004 down/up PASS | `rehearsal-after-0005.txt` |

Tests: SQL 79/79 (throwaway PG 18.6, 0005 now applied by the base fixture); `neon_dev`/preflight 14/14;
`rehearse_restore.sh` guard negative test: `KEEP_DUMP_DIR` inside the repo → refused, nothing written.

## Finding (documentation, no data risk)

Rolling back 0004 alone (post-apply rehearsal) drops the table and with it the index, but leaves 0005's ledger
row. **Rollback order is therefore: 0005 down, then 0004 down.** Recorded in the rollback procedure; neither
affects access (the Worker degrades to 401 / "Open PDF" as documented in the 0004 review).

## Rollback of 0005 on dev (if ever needed)

1. `neon_dev.py verify` → `branch=phase9-development`.
2. Apply `db/rollback/0005_superseded_nonces_index.down.sql` as the migration owner (direct URL).
3. Check: index absent, ledger without 0005; displacing login still records its nonce.
Rehearsed twice on disposable copies (before and after the apply). Full restore path: the kept dump above.
