# Production migration 0021 (D48 owner-managed homepage) — preparation evidence, 2026-10-25

Separate release from D46/0020 (evidence branch `evidence/production-0020-2026-10-17`). Preparation approved by the
owner on 2026-10-25 after D46 was accepted in production. **0021 is NOT applied.** The D48 website deploy (and D47) is
a separate later authorization; this preparation deploys nothing, enables no payment and publishes no content.

## 1. Release under test

| Item | Value |
|---|---|
| Release worktree | `D:/financepsuguide-0021-release`, detached at `f84bf296041cd797a328cb9256fca3b5b0e46614` (= `main`, PR #1 head, CI green) |
| Migration | `serverless/db/migrations/0021_homepage_content.sql` sha256 `28294034e982746f766b7c9ebd13bfed8a090fef443e8c0645b0df0f682c6256` |
| Rollback | `serverless/db/rollback/0021_homepage_content.down.sql` sha256 `2b449062fba25a12cb96da8befc2d30c1912564739f1d6e6bde0cb4c86a0517f` |
| Reviewed source | both files byte-identical to commit `1c18ae6` (PR #1, "D48 owner-managed homepage + CMS CRUD completion") |
| Other migrations | 0001..0020 byte-identical to the 0020 release commit `23b661c`; with 0020 applied, `plan` shows exactly 0021 pending |
| What 0021 changes | adds `cms.homepage_slots` (5 fixed rows, RLS on, no policy, no role privilege) and 6 `app_private` homepage functions; widens `cms.audit` `audit_target_check` with `'homepage'`; `cms_public_image` also serves an image a homepage slot uses. Additive only |
| Rollback note | the rollback keeps `'homepage'` in `audit_target_check` by design (audit history is never invalidated); the rehearsal expects exactly that one difference |

## 2. Tooling (`tooling/`, operator only, not shipped)

| File | Purpose |
|---|---|
| `01_backup_0021.sh` | guarded read-only dump → AES-256 → wrong-passphrase refusal → decrypt round trip → restore into a NEW disposable PostgreSQL 18 → digest comparison → `rehearse_0021.py` on the copy → manifest only if all passed. Derived from `01_backup_0020.sh` (release path, pinned SHA, names) |
| `rehearse_0021.py` | the REAL release `neon_prod.py` applies 0021 on the copy; data / function / grant / RLS / constraint / access / behaviour checks; rollback + re-apply round trip |
| `drift_0021.py` | READ-ONLY function drift, production vs a reference built from the repository (`0001..0020` before APPLY, `0021` after) |
| `verify_0021_prod.py` | READ-ONLY verifier (ledger + digests, homepage table, 0020 access figures, payment/customer counts); run before and after APPLY |
| `rowcounts_0021.py` | READ-ONLY post-APPLY row counts vs the backup log (only the ledger +1 and the new 5-row table may differ) |
| `test/run_tests.sh` | local tooling tests on a synthetic fake production (no Neon/R2/Cloudflare) |

## 3. Results (logs in `logs-2026-10-25/`)

| Check | Result | Log |
|---|---|---|
| Release worktree | `f84bf29`, clean; 20 migration files, last = 0021; vs `23b661c` only the two 0021 files differ — PASS | 01 |
| Checksums | migration `28294034…6256`, rollback `2b449062…517f` = PR #1 commit `1c18ae6` — PASS | 01 |
| Production ledger (READ ONLY) | applied 19 (0020 recorded, sha256 `9bd3fc58abc2`); pending exactly `0021_homepage_content.sql` — PASS | 01 |
| Ownership (READ ONLY) | migration role = owner of every app_private/cms/psu_meta function and table (`neondb_owner`), so the SECURITY DEFINER `cms_public_image` can read the new table — PASS | 01 |
| Pre-apply baseline (READ ONLY) | homepage table absent; owner 26/26 visible, 0/2 unpublished; 8 non-owners 0 readable; anonymous 0; orders 0, entitlements 0, mock entitlements 0, payment anomalies 0, price plans 0, profiles 5, users 9 | 01 |
| Function drift (READ ONLY) | 191 compared vs repository 0001..0020, none; `cms_public_image` identical — PASS | 01 |
| Fresh backup | read-only `pg_dump` 18.6, 46 tables / 478 TOC entries, AES-256, wrong passphrase refused, decrypt round trip; enc sha256 `b14aa1eeaedd…` — PASS | 02 |
| Restore into a new disposable PostgreSQL 18 (copy contains 0020) | 46/46 tables: row counts and content digests identical — PASS | 02 |
| Forward 0021 on the copy (real `neon_prod.py`) | applied 19 → ledger 20/20 by digest; 46 existing tables identical except ledger +1; new `cms.homepage_slots` 5 slots, all NULL, v1; +6 functions, only `cms_public_image` body changed; grants: psu_worker the 4 intended, anonymous/authenticated/PUBLIC none; RLS on, 0 policies, no table privilege; only `audit_target_check` changed — PASS | 02 |
| Access on the copy | all 9 users' readable assets + mocks and anonymous identical; owner 26/26 visible, 0/2 unpublished — PASS | 02 |
| Homepage behaviour on the copy (rolled back) | public `{}` untouched, owner list, non-owner 42501, stale nonce PSU01, versioned edit + audit, stale version PSU09, 7 constraint/input refusals, image public/private round trip — PASS | 02 |
| Rollback, then re-apply | functions, 46 table digests and access = pre-0021; constraints = pre-0021 except `audit_target_check` keeps `'homepage'` (by design); re-apply 20/20, definitions = first apply — PASS | 02 |
| Manifest accepted by the real `neon_prod.check_backup` | ACCEPTED (sha256 re-computed = manifest); created 2026-10-25 23:45:05 IST, **valid until 2026-10-26 05:45:05 IST** — PASS | 03 |
| SQL regression on the release commit (fresh PostgreSQL 18; includes `test_0021_homepage_content.py`, 11 tests, and the 0020 owner/student/expired/anonymous suite) | 418/418 OK, exit 0 — PASS | 04 |
| Tooling tests (synthetic fake production) | 14/14: happy path, wrong database, unexpected ledger (0019), changed 0020 digest, failed restore, 7 invalid manifests, `test_neon_prod.py` 22/22 — PASS | 05 |

Manifest: `E:/DevData/finance-psu-backups/production/production-[project]-20261025T234505-pre-0021.manifest.json`
(the encrypted dump and an owner-only passphrase file sit next to it, outside every repository).

No payment, customer or content record was written: the production steps above are read-only sessions; all writes
happened on the disposable copy (removed) and on local synthetic databases.

## 4. Guarded production command — NOT executed (owner runs it and types the confirmation)

```bash
cd /d/financepsuguide-0021-release/serverless/scripts
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan
#   must print: applied: 19; pending: 1   + 0021_homepage_content.sql (sha256 28294034e982)
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production migrate \
  --backup-manifest "E:/DevData/finance-psu-backups/production/production-<project>-20261025T234505-pre-0021.manifest.json"
#   the tool prints and requires:  APPLY 1 TO <project>
```

Stop if `plan` shows anything other than `applied: 19; pending: 1` with 0021, or the prompt asks for anything other
than `APPLY 1`. The manifest is accepted until **2026-10-26 05:45 IST** (6 h); after that rerun
`bash tooling/01_backup_0021.sh E:/DevData/finance-psu-backups/production`.

## 5. After APPLY (read-only)

```bash
T=/d/financepsuguide-0021-evidence/tasks/evidence/production-0021-2026-10-25/tooling
cd /d/financepsuguide-0021-release/serverless/scripts && python neon_prod.py --production plan   # applied 20; pending 0
python $T/verify_0021_prod.py       # ledger 20 incl. 0021 28294034e982; 5 slots, 0 overridden, public {}; rest = baseline
python $T/drift_0021.py 0021        # no drift vs 0001..0021
python $T/rowcounts_0021.py $T/../logs-2026-10-25/02-backup-restore-rehearsal.txt
```

The running website (`137d252e` = `37146d6`) does not call the homepage functions, so 0021 alone changes nothing a
visitor sees; the homepage editor and `/api/home` arrive with the D48 deploy (separate authorization).

## 6. Recovery

If APPLY fails, `neon_prod.py` runs each file in its own transaction: a failed 0021 leaves production at ledger 19.
The ledger row is written right after the file commits; if the connection drops in between (the 0019 SSL incident),
`verify_0021_prod.py` shows the homepage table present with ledger 19 — STOP and investigate, do not rerun migrate
(0021 is not re-runnable: its CREATE TABLE fails and rolls back, so a blind rerun changes nothing but proves nothing).
If 0021 applied but must be undone: `rollback/0021_homepage_content.down.sql` + delete its ledger row (rehearsed on the
copy: functions, data and access return to pre-0021; `audit_target_check` keeps `'homepage'`). Last resort: restore
the encrypted backup named in the manifest (passphrase file next to it, owner-only).

## 7. Refresh 2026-10-26 (the 2026-10-25 manifest expired 05:45 IST; APPLY still not authorized)

Logs: `logs-2026-10-26/`. Same release worktree `f84bf29` (clean), same tooling. Docker Desktop was restarted first
(machine reboot); the first drift run failed on a transient TLS reset of the Neon API identity call (no database read
happened) and the rerun passed — both are in log 01.

| Check | Result | Log |
|---|---|---|
| Ledger (READ ONLY) | applied 19 (0020 sha256 `9bd3fc58abc2`), pending exactly 0021 (`28294034e982`) — PASS | 01 |
| Checksums | migration `28294034…6256`, rollback `2b449062…517f` (unchanged, = `1c18ae6`) — PASS | 01 |
| Server-role ownership and permissions (READ ONLY) | migration role `neondb_owner` owns every app_private/cms/psu_meta function and table; `cms_public_image` SECURITY DEFINER, executable by `psu_worker` only (not anonymous/authenticated); `psu_worker` is not superuser, has no BYPASSRLS and is not a member of the owner role — PASS | 01 |
| Baseline (READ ONLY) | homepage table absent; owner 26/26, 0/2 drafts; 8 non-owners 0; anonymous 0; orders/entitlements/anomalies/plans 0; profiles 5, users 9 | 01 |
| Drift vs 0001..0020 | 191 compared, none — PASS | 01 |
| Fresh backup + restore (copy contains 0020) | enc sha256 `94cd4d2bf723…`; 46/46 tables identical — PASS | 02 |
| Copy rehearsal (forward, grants, RLS, constraints, access, behaviour, rollback, re-apply) | REHEARSAL PASS | 02 |
| Manifest | ACCEPTED by `neon_prod.check_backup`; created 2026-10-26 14:50:11 IST, **valid until 2026-10-26 20:50:11 IST** | 03 |
| SQL regression on `f84bf29` | 418/418 OK — PASS | 04 |
| Tooling tests | 14/14 — PASS | 05 |

**Current guarded command** (owner runs it and types the confirmation; replaces §4's manifest name):

```bash
cd /d/financepsuguide-0021-release/serverless/scripts
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan        # applied: 19; pending: 1 (0021)
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production migrate \
  --backup-manifest "E:/DevData/finance-psu-backups/production/production-<project>-20261026T145011-pre-0021.manifest.json"
#   the tool prints and requires:  APPLY 1 TO <project>
```

## 8. Production APPLY 2026-10-26 (owner-executed) and post-apply verification

The owner ran `neon_prod.py --production migrate` from the 0021 release worktree with the 14:50 manifest (enc sha256
`94cd4d2bf723…`) and typed the confirmation; ledger row `0021_homepage_content.sql` sha256 `28294034…6256`, applied
2026-10-26 10:26:42 UTC (15:56 IST). Logs: `logs-2026-10-26-post-apply/`. All checks READ ONLY.

| # | Check | Result |
|---|---|---|
| 1 | Plan | applied 20, pending 0 — PASS |
| 2 | 0020 intact | ledger row sha256 `9bd3fc58…b36a`, applied 2026-10-25 17:43:04 UTC (unchanged) — PASS |
| 3 | 0021 checksum | ledger row = reviewed `28294034…6256` — PASS |
| 4 | Homepage objects vs approved definitions | table owned by the migration role, RLS on, 0 policies, no privilege for PUBLIC/anonymous/authenticated/psu_worker; 5 slots, overrides NULL, v1; constraints identical to a reference built from repository 0001..0021; 6 functions with pinned search_path and the reviewed SECURITY modes; EXECUTE psu_worker = the 4 intended + `cms_public_image`, none for PUBLIC/anonymous/authenticated; `cms_public_homepage()` = `{}` — PASS (the first definitions run reported FAIL because the checker did not count PostgreSQL 18's NOT NULL constraint rows; production was identical to the reference; checker fixed and rerun — both runs in log 02) |
| 5 | Owner access | 26/26 published, 0/2 drafts — PASS |
| 6 | Anonymous and non-owner users | 8 non-owners 0 readable (0 pairs), anonymous 0 — unchanged — PASS |
| 7 | Customer / payment / content records | orders 0, entitlements 0, mock entitlements 0, anomalies 0, price plans 0, profiles 5, users 9 = baseline; row counts: no content/payment/account table changed — PASS |
| 8 | Drift and schema cache | 197 functions vs repository 0001..0021, no drift; live `/api/catalog`, `/api/courses`, `/api/announcements` 200, library 26 links, no console errors besides the known CF beacon — PASS |
| 9 | Integrity vs the pre-0021 backup | 46 → 47 tables (only `cms.homepage_slots`, 5 rows); ledger 19 → 20; no activity, content, payment or account table changed — PASS |

Website unchanged (Pages `137d252e` = `37146d6`); the D48 deploy that uses these objects is a separate release.
