# Production database migration — 2026-10-07 (incident, restore, RC3 migration, verification)

Target: Neon project **`tiny-mode-61261264`** (org Finance PSU Guide, `aws-ap-southeast-1`, PG 18), default branch
**`production`** (`br-young-dawn-azdxcqct`), endpoint **`ep-odd-hill-azmr9yq0`**. Separate from the development
project `wandering-pine-77607644`. Release line: **RC3 `2255ae9ed373ccde023501e86d0c70ae0e5ffca2`**
(`release/finance-psu-production-rc3`; gate `tasks/evidence/final-gate-rc3-2026-10-07/`). All times IST.

## Timeline

| Time | Event |
|---|---|
| ~15:11 | Data API enabled on `production` (roles `authenticated`/`anonymous`/`authenticator`, `pg_session_jwt` 0.5.0) |
| 15:11:59 | Encrypted pre-migration backup + restore verified (`logs/01-…`); copy rehearsal applied the files with **psql** |
| 15:12:27 | Typed confirmation `APPLY 13 TO tiny-mode-61261264` presented for approval (RC2 tool) |
| 15:12–15:17 | **Incident:** `neon_prod.py migrate` (RC2) committed 0001 then failed: `psycopg.errors.UndefinedTable: relation "psu_meta.applied_migrations" does not exist` |
| 15:17–15:19 | Read-only diagnosis: exactly 0001's 12 objects present (`app_private`, `public.profiles`, 8 functions, 1 policy, role `psu_worker`), no ledger, nothing from 0002+ |
| 15:19–15:38 | RC3 tooling fix (`2255ae9`) + full RC3 gate PASS (`final-gate-rc3-2026-10-07`); RC3 `plan` refuses the partial state |
| 15:47 | **Neon in-place restore** (approved, Option 1) to `2026-10-07T09:42:15Z` requested; Neon restored to **09:42:07Z** (15:12:07 IST); pre-restore state preserved as branch **`production-pre-restore-20261007`** (`br-late-night-az9s10sh`); endpoint unchanged |
| 15:48 | Post-restore read-only checks PASS: no `psu_meta`/`app_private`/`cms`/`psu_worker`/`profiles`; Data API active; roles + `pg_session_jwt` present; 0 users; RC3 `plan` 0/13 |
| 15:48:34 | Backup taken, manifest **invalidated** (rehearsal step did not run: Windows path bug in the operator script; `logs/02-…`) |
| 15:49:15 | Backup + restore verified + **copy rehearsal with the real RC3 `neon_prod.py`**: bootstrap, 13 applied and recorded, ledger 13/13, rerun 0 pending (`logs/03-…`, manifest `logs/pre-migration-manifest-154915.json`) |
| 15:53:45–15:53:50 | **Production migration on RC3** (run by the owner/operator with the typed confirmation, manifest `…154915`): 0001…0014 applied, ledger below |
| ~16:00 | Post-migration verification (read-only) **PASS** (`logs/04-…`) |

## Incident cause and fix

- `neon_prod.connect()` is autocommit and each migration wraps itself in `BEGIN/COMMIT`, so 0001 committed; the
  following ledger `INSERT` failed because the RC2 `neon_prod.py` never created the ledger (`neon_dev.py:149-151` does).
- Missed by: offline FakeDb that always reported the ledger as existing; the pre-migration rehearsal applying files
  with psql instead of through the tool.
- RC3: `ensure_ledger()` after the typed confirmation and before the first file; `pending()` refuses migration objects
  without a ledger. Regression: 5 offline tests + real-PG `db/tests/test_neon_prod_pristine.py` (reproduces the
  incident error on the RC2 tool). Rehearsals now drive the real tool (`tooling/rehearse_prod_tool.py`).
- Neither the ledger nor any migration was written or backfilled by hand; production was restored, then migrated.

## Ledger (production, read 2026-10-07)

| Migration | sha256 (prefix) | applied_at (IST) |
|---|---|---|
| 0001_profiles_session.sql | 06b33f2e3af2 | 15:53:45 |
| 0002_request_uid.sql | c5140c2f1d14 | 15:53:46 |
| 0003_owner_cms.sql | 217a5d255ede | 15:53:46 |
| 0004_cms_reader_access.sql | de5e7f8927fc | 15:53:47 |
| 0005_superseded_nonces_index.sql | 59afca286084 | 15:53:47 |
| 0007_my_courses.sql | c68c921fea17 | 15:53:47 |
| 0008_cms_content.sql | 217e35924e78 | 15:53:48 |
| 0009_practice_mocks_blog.sql | 7af225ae1c33 | 15:53:49 |
| 0010_orders_payments.sql | 28d45879e62e | 15:53:49 |
| 0011_renewal.sql | 9bbfcb2df895 | 15:53:49 |
| 0012_d32_limiter.sql | fa33142b8756 | 15:53:50 |
| 0013_mock_access_metadata.sql | 02194facdc7e | 15:53:50 |
| 0014_d32_sms_limits.sql | f0c502eaa463 | 15:53:50 |

## Post-migration verification (read-only) — PASS

`identify` OK; `plan` applied 13 / pending 0; ledger exactly 13 rows, every digest = RC3 file; `psu_worker` NOLOGIN,
NOINHERIT, no elevated attributes, member of no role; `psu_meta` not usable by PUBLIC; schemas `psu_meta`,
`app_private`, `cms`, `public`; **tables (29), functions (158, incl. SECURITY DEFINER + search_path), policies (1),
views (1) identical to a reference DB built from the same RC3 migrations**; RLS on all 29 app tables; only non-empty
table `app_private.auth_throttle_shard` = 16 (identical to the reference: D32 seed); 0 users, 0 sessions, no orders,
entitlements, courses, assets, mocks. Data API reachable: unauthenticated `GET /` → 400 "missing authentication
credentials … bearer token"; no public function executable by `anonymous` (by design). Authenticated Data API schema
exposure is verified in the production smoke (needs a production user).

## Artefacts

- Encrypted backups, manifests and the (owner-only) passphrase files stay **outside the repository** in
  `E:/DevData/finance-psu-backups/production/`; superseded/invalid manifests renamed (`.superseded-before-data-api`,
  `.superseded-before-restore`, `.invalid-rehearsal-not-run`). The committed manifest copy omits the passphrase path.
- `tooling/`: the operator scripts used (backup + restore rehearsal, real-tool copy rehearsal, post-migration verifier).
- No secret values in this folder (scanned).
