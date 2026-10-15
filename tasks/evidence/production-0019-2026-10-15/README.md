# Migration 0019 (D44) — production release tooling and evidence — PREPARED, NOT APPLIED

| | |
|---|---|
| Release candidate | `04b1a8af93bde38ecdf4478c4f1736dde69ff117` (`content/aai-junior-executive-model-sets`) |
| Migration | `0019_owner_student_details.sql`, sha256 `a3a61b7efd534de1438247d8d0405aa2b86ff59c93dbf28331c5c0665a63f3b7` |
| Production before | RC7 `b13e91d`, Pages `eea5caa1`, Neon ledger 17/17 (verified read-only 2026-10-15 with `neon_prod.py --production plan`: applied 17, pending 1 = 0019) |
| Status | Tooling verified locally. **0019 is NOT applied to production.** Owner approval required. |
| Release worktree | `D:/financepsuguide-0019-deploy` (detached at the release candidate; holds the git-ignored `.env.neon.production` / `.env.neon.development`) |

## What 0019 changes

**Additive:**
- `app_private.cms_student_list` and `app_private.cms_student_detail`: SECURITY DEFINER, `search_path` pinned, EXECUTE granted to `psu_worker` only.
- Helper `app_private.cms_student_matches`: no grants.
- `cms.audit` CHECK widened by `'student'`. Re-adding the CHECK validates existing audit rows under a brief exclusive lock on `cms.audit`.

No table, column or row is created or changed. RC7 application code does not call the new functions.

## Files

| File | Purpose |
|---|---|
| `tooling/01_backup_0019.sh` | Production encrypted backup + restore verification + 0019 rehearsal on the disposable copy (see "Differences from RC7") |
| `tooling/rehearse_0019.py` | Rehearsal checker run by step 6: the real release `neon_prod.py` applies exactly 0019 on the copy; asserts ledger 18/18 by digest, unchanged row counts (ledger +1), grants, audit CHECK, the helper on the real `neon_auth."user"` shape, and the rollback round trip |
| `tooling/verify_prod_post_migrate_0019.py` | READ-ONLY post-migration verifier (`snap` before, `verify` after) |
| `tooling/test/run_tests.sh` | Local tests of the backup/rehearsal workflow (test copy of `01_backup_0019.sh` with only `SL=` and the checker path changed) |
| `tooling/test/make_fakeprod.py`, `tooling/test/fake_serverless/scripts/neon_prod.py` | Test fixtures: local fake-production database; stub identity |
| `tooling/test/test_verify_0019.py` | Verifier tests (optional restored-backup case via `PSU_RESTORED_BACKUP_MANIFEST`) |
| `logs/` | Redacted results (project/endpoint ids and per-table counts removed) |

**Never committed:** encrypted dumps, manifests, passphrase files, `.env.neon.*`.
- Backups live in `E:/DevData/finance-psu-backups/production/`, with passphrases in `keys/` (owner-only).

## Results (2026-10-15)

| Check | Result | Log |
|---|---|---|
| 0019 SQL tests | 16/16 | `02-sql-tests.txt` |
| Full SQL suite on the release tree (PostgreSQL 18.6) | 394/394 | `02-sql-tests.txt` |
| Production backup 19:41:51 IST: read-only dump, encrypted, wrong passphrase refused, decrypt round trip, restore into disposable PG 18, 46 tables identical | PASS | `01-production-backup-rehearsal.txt` |
| 0019 on that copy with the real tool + rollback round trip | PASS | same |
| (earlier 19:40 run: rehearsal checker bug, manifest retired as `*.superseded-rehearsal-checker-bug`) | n/a | `01a-…` |
| Tooling tests: happy path; refusals for incorrect database, unexpected migrations, changed applied migration, failed restore; no manifest on any failure | 6/6 | `03-tooling-tests.txt` |
| `neon_prod.check_backup` refusals (other project, other endpoint, missing dump, digest mismatch, > 6 h, restore not verified) + valid accepted | 7/7 | `03-tooling-tests.txt` |
| `serverless/scripts/test_neon_prod.py` (identity, ledger, backup, typed confirmation, secrets) | 22/22 | `03-tooling-tests.txt` |
| Verifier: PASS after 0019; FAIL on wrong checksum, missing function, helper granted, unrelated worker grant, authenticated/anonymous/PUBLIC grant, old audit CHECK, added row, changed row; INFO-only for sign-in housekeeping; not-migrated FAIL; refused identity never connects | 14/14 | `04-verifier-tests.txt` |
| Verifier on a local restore of the real 19:41 production backup (snap → real-tool 0019 → verify) | PASS (46 tables) | `04-verifier-tests.txt` |

## Differences from the RC7 tooling (`production-safe-mode-2026-10-10/tooling/`)

1. **`01_backup_0019.sh` = RC7 `01_backup.sh` with these changes only:**
   - release worktree `SL=/d/financepsuguide-0019-deploy/serverless`;
   - backup name suffix `-pre-0019`;
   - the checker `rehearse_0019.py`;
   - header/step text;
   - **one hardening:** no manifest is written unless the copy rehearsal passed. RC7 wrote a manifest with `copy_rehearsal_neon_prod_migrate: false` that `neon_prod.py migrate` would still have accepted.

   Identity guard, read-only dump, encryption parameters, wrong-passphrase test, restore, digest comparison and manifest format are unchanged.
2. **`rehearse_0019.py` replaces `rehearse_sm.py`.** It uses the same stubs (identity, backup precondition, Data API refresh, typed confirmation) and 0019-specific assertions, and adds the rollback round trip.
3. **`verify_prod_post_migrate_0019.py` is snapshot-based**, unlike RC7's reference-schema comparison, so it also works on a restored copy. A restore with `--no-acl` resets the grants of pre-existing functions, which would break a whole-schema comparison. Same conventions as RC7: release `neon_prod.identify`/`connect`, READ ONLY session, PASS/FAIL lines, no secrets or rows printed.
4. **`run_tests.sh`** writes its work directory outside the repository (`$PSU_TEST_WORK` or `mktemp -d`). The backup script refuses a keep directory inside the repositories.

## Operator commands (owner-run, Git Bash, in order, all inside ONE 6-hour window)

```bash
E=/d/financepsuguide-0019-evidence/tasks/evidence/production-0019-2026-10-15/tooling
PY=/d/financepsuguide/.venv/Scripts/python.exe
KEEP=E:/DevData/finance-psu-backups/production
# Docker Desktop running; release worktree D:/financepsuguide-0019-deploy clean at 04b1a8a.

# 1. Fresh encrypted backup + restore verification + 0019 rehearsal on a disposable copy.
#    Required: exit 0, "REHEARSAL PASS", "copy migration rehearsal: PASS"; note the manifest path it prints.
bash "$E/01_backup_0019.sh" "$KEEP"

# 2. Read-only snapshot for the verifier (BEFORE migrating).
"$PY" "$E/verify_prod_post_migrate_0019.py" snap "$KEEP/before-0019.json"

# 3. Read-only plan. Required: "applied: 17; pending: 1" and "+ 0019_owner_student_details.sql (sha256 a3a61b7efd53)".
cd /d/financepsuguide-0019-deploy/serverless/scripts && "$PY" neon_prod.py --production plan

# 4. Apply. Type exactly the line it shows: APPLY 1 TO <production project id>.
"$PY" neon_prod.py --production migrate --backup-manifest "<manifest path from step 1>"

# 5. Read-only verification. Required: "RESULT: PASS" (INFO lines for sign-in housekeeping are expected).
"$PY" "$E/verify_prod_post_migrate_0019.py" verify "$KEEP/before-0019.json"

# 6. Ledger: "applied: 18; pending: 0".
"$PY" neon_prod.py --production plan
```

**Local re-verification (no production access):**

```bash
bash "$E/test/run_tests.sh"
cd "$E/test" && PSU_RESTORED_BACKUP_MANIFEST="<a pre-0019 manifest>" "$PY" -m unittest test_verify_0019 -v
```

## Backup expiry

- `neon_prod.py migrate` refuses a manifest older than **6 hours** (`MAX_BACKUP_AGE`).
- The 19:41:51 IST backup's manifest expires at **01:41 IST on 2026-10-16**. After that, step 1 must be re-run.
- Take the backup (step 1) immediately before the apply, not earlier in the day. Any data written between the backup and the apply is not in the backup.
- Old encrypted dumps are kept (never deleted by the tooling). Retention/cleanup of `E:/DevData/finance-psu-backups/production/` is an owner decision.

## Rollback

0019 adds functions only. RC7 code does not call them, so **leaving them in place is harmless** after an application rollback.

To remove them (rehearsed twice on copies; there is no `neon_prod.py` rollback command, so this is manual operator SQL with the owner connection):
1. Apply `serverless/db/rollback/0019_owner_student_details.down.sql`. It drops the 3 functions and keeps `'student'` in the audit CHECK; audit history is never deleted.
2. `DELETE FROM psu_meta.applied_migrations WHERE name = '0019_owner_student_details.sql'`.
3. `neon_prod.py --production plan` must then show `applied: 17; pending: 1`.

## Remaining approvals before production

1. Owner approval of production migration 0019 (CONFLICT_REGISTER CR-36).
2. The owner runs steps 1–6 above (typed confirmation in step 4).
3. Application deploy of the D44 UI, and the D41–D43 site changes on the same branch: separate approval and gate. The D43 reader policy, AAI restructure/publication (owner rights attestation, `--license-kind`) and the "AAI Junior Executive" label (CR-22) are not part of this migration.
