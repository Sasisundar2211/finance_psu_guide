# Production migration 0020 — D46 owner full learning access (prepared 2026-10-17, NOT applied)

Status: **release gate reached — STOP before apply.** The owner authorizes the production execution separately.
Production at preparation time: Pages deployment `137d252e` (commit `37146d6`), migration ledger 18/18 (through 0019),
AAI: 26 published MCQ_PDF + 2 drafts (Topics 29, 30), exactly one `cms.owners` member (the verified owner account).
No website redeploy, payment configuration change, entitlement change or owner-membership change is part of this release.

| Item | Value |
|---|---|
| Release commit | `23b661c78d838a3a01a6008b1cee112932939f15` (branch `fix/d46-owner-full-access`, worktree `D:/financepsuguide-0020-release`, detached, clean) |
| `0020_owner_full_access.sql` SHA-256 | `9bd3fc58abc23b8e6933065d75cb125a5812ff4edc3c7b3371e20799e899b36a` |
| `0020_owner_full_access.down.sql` SHA-256 | `171b697e7c8c7f8688ace0f1a29f480e3a1fcf449ff975199b7440333a7b0f5d` |
| Encrypted backup | `E:/DevData/finance-psu-backups/production/production-[project]-20261017T232820-pre-0020.dump.enc` (enc sha256 `09c45d76…6d4a42`, plaintext sha256 `b837dd22…f9d95bc`) |
| Manifest | `E:/DevData/finance-psu-backups/production/production-[project]-20261017T232820-pre-0020.manifest.json` — accepted by the real `neon_prod.check_backup`; **valid until 2026-10-18 05:28 IST** (6-hour rule; take a fresh backup with `tooling/01_backup_0020.sh` after that) |
| Passphrase | `E:/DevData/finance-psu-backups/production/keys/<backup name>.pass` (owner-only; never in the repo) |
| Expected ledger after apply | 19/19: 0001…0005, 0007…0020 (no 0006 file), every row's digest equal to the file |

## 1. Security review of 0020 (least privilege, SECURITY DEFINER safety)

- **Exactly five bodies change** (`CREATE OR REPLACE`, same signatures): `cms_can_read`, `cms_can_practice`, `cms_can_take_mock` (SECURITY INVOKER predicates), `my_courses`, `mock_test_detail` (SECURITY DEFINER). Proven on the restored production copy: of 193 functions, exactly these 5 differ; security mode, volatility, `search_path` and ACL identical (log 04).
- **search_path**: all five pin `search_path=pg_catalog, pg_temp`. Every relation is schema-qualified (`cms.*`, `app_private.*`); the only unqualified name is the CTE `held` inside `my_courses`. Built-ins resolve from `pg_catalog`.
- **Grants (production, read-only)**: the three predicates have no EXECUTE grantee besides the owning role (callable only from definer code); `app_private.my_courses()` / `mock_test_detail(uuid)` are EXECUTE by `authenticated` only (reached through the `public.*` SECURITY INVOKER wrappers); `anonymous` has no USAGE on `app_private`. `CREATE OR REPLACE` keeps these ACLs (verified on the copy, before = after).
- **Current-session validation**: the owner clause is evaluated for an actor that was already proven — `cms_actor()` (Neon Auth session unexpired and owned by the user + `profiles.active_session_id` + matching D20 nonce) for the reader/asset key, `require_current_session()` (claims trusted only from `authenticator`, nonce header = `profiles.active_session_nonce`) for the RPCs. A stale nonce is refused `PSU01` (proven on the production copy). `p_actor` NULL (anonymous) never matches an owner.
- **Owner identity**: `cms.owners` membership only — no e-mail literal or comparison anywhere in 0020 (grep: none), nothing client-side. No migration or app function writes `cms.owners` (grep: none); the table has RLS and no privileges for `anonymous`/`authenticated`/`psu_worker` (production, read-only) — membership is operator-only, so there is no escalation path.
- **Bounded bypass**: reading stays behind `cms_is_visible` (published, rights cleared, approved, chapter/subject not archived); mocks require `status = 'published'`; practice requires a live chapter and subject. Drafts are reachable only through the existing audited owner preview routes (unchanged). Private R2: unchanged — keys still issued only by `cms_student_asset_key`.
- **No payment artefacts**: no INSERT/UPDATE anywhere in 0020; `cms_create_order`, `cms_payment_captured` and the webhook Worker are untouched.
- **Drift**: production function definitions vs the repository's 0001…0019 — 191 functions compared, identical (text, security, volatility, config, EXECUTE grantees); `neon_prod.py plan` (read-only): applied 18 with matching digests, pending exactly 0020 (logs 01, 03).

## 2. Results

| Check | Result | Log |
|---|---|---|
| `neon_prod.py --production plan` (READ ONLY) | applied 18; pending 1: `0020_owner_full_access.sql` | 01 |
| Tooling tests (fake production with owner/paid/expired/unpaid students, PDFs, draft, mock): happy path, wrong database, unexpected migrations, changed applied migration, failed restore, 7 manifest refusals, `test_neon_prod.py` (22) | 14/14 PASS | 02 |
| Function drift, production vs repository | 191 compared, 0 drift | 03 |
| Production backup: read-only dump (46 tables), AES-256 encrypt, wrong passphrase refused, decrypt round trip, restore into disposable PostgreSQL 18, digests | 46/46 tables identical | 04 |
| Forward rehearsal on restored production (real `neon_prod.py`) | ledger 19/19 by digest; data unchanged except ledger +1; owner 0/26 → 26/26 visible PDFs, 0 drafts; my_courses 1/1 course with `ownerAccess`; 26/26 asset keys; stale nonce PSU01; 7 non-owner users' access identical; anonymous identical | 04 |
| Rollback rehearsal | down.sql + ledger row removal → all 193 function definitions and all 46 table digests equal pre-0020 (no entitlement/order/data change); access = pre-0020; re-apply → 19/19, definitions = first apply | 04 |
| Regression (release worktree 23b661c) | SQL 407/407 · vitest 935/935 · scripts 71/71 · Django reference 559/559 | 05 |
| Secret scan (gitleaks): evidence folder + 0020 code changes | no leaks found | 06 |

Note: production has no user with an active paid grant today, so "paid student can read" cannot be shown on real production rows; it is covered by the SQL suite and the fake-production rehearsal, and needs a test student for authenticated acceptance (§5).

## 3. Production command (owner-authorized step)

```bash
cd /d/financepsuguide-0020-release/serverless/scripts
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan        # wakes the compute; must say pending 1: 0020
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production migrate \
  --backup-manifest "E:/DevData/finance-psu-backups/production/production-<project>-20261017T232820-pre-0020.manifest.json"
```

Required typed confirmation (the tool prints it; `<project>` is the production project id):

```
APPLY 1 TO <project>
```

Expected output: `+ 0020_owner_full_access.sql applied`, `ledger verified: 19/19`, Data API schema refresh requested.
No Pages deployment follows: `137d252e` keeps serving and reads the new behaviour from the database.

## 4. Recovery procedure

1. **Refused before apply** (identity, ledger, manifest, confirmation): nothing written. Fix the cause; a manifest older than 6 h needs a fresh `01_backup_0020.sh`.
2. **Failure while the file runs**: 0020 is one `BEGIN … COMMIT`; PostgreSQL rolls it back. `plan` shows 0020 pending; re-run.
3. **Connection lost after the file committed but before the ledger row** (the 0019 SSL incident shape): `plan` shows 0020 pending although the functions are new. 0020 is only `CREATE OR REPLACE` — re-running `migrate` (fresh manifest if > 6 h) re-applies identical bodies and writes the ledger row. Do not hand-insert ledger rows.
4. **Post-apply ledger mismatch**: the tool stops with "STOP and investigate"; do nothing else, report.
5. **Functional rollback** (owner access must be withdrawn): apply the rehearsed rollback — restores the exact 0019 bodies, changes no data:
   ```bash
   cd /d/financepsuguide-0020-release/serverless/scripts
   /d/financepsuguide/.venv/Scripts/python.exe -c "import neon_prod as n; e=n.load_env(); ep,b=n.identify(e); c=n.connect(e); \
   c.execute(open('../db/rollback/0020_owner_full_access.down.sql', encoding='utf-8').read()); \
   c.execute(\"DELETE FROM psu_meta.applied_migrations WHERE name='0020_owner_full_access.sql'\"); n.refresh(e, b); print('rolled back')"
   /d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan   # applied 18; pending 1: 0020
   ```
6. **Website**: unaffected; `137d252e` stays live (rollbacks available: `68a7a3e0`, `eea5caa1`).
7. **Data restore** (not expected — 0020 changes no rows): decrypt the backup with its passphrase file and restore per DEPLOYMENT.md §10 / `rehearse_restore.sh`.

## 5. After the owner applies 0020 (not part of this gate)

Owner sign-in → Admin/CMS loads → every published course, all eligible PDFs (26 now, 28 after step 6) and mocks open without
payment → unpaid / expired students still refused (needs test-student sessions; a paid-student check needs an audited
temporary grant + revoke, only with owner approval) → publish Topics 29 and 30 individually in the CMS (no restructure
script, no re-upload) → 28/28 published and entitlement-protected → D45 numeric order 1…30 intact. D46 is not
production-complete until this authenticated acceptance passes.

## 6. Refresh 2026-10-20 (the 2026-10-17 backup expired; 0020 still NOT applied)

Re-run with the unchanged tooling and release worktree (`23b661c`, clean). Logs: `logs-2026-10-20/`.

| Check | Result | Log |
|---|---|---|
| Production ledger (read-only, 2026-10-18 and 2026-10-20) | applied 18; pending 1: `0020_owner_full_access.sql` (sha256 9bd3fc58abc2) | 04 |
| Fresh backup: read-only dump (46 tables, 478 TOC entries), AES-256 encrypt, wrong passphrase refused, decrypt round trip | PASS (enc sha256 `6941bc85e074…`) | 04 |
| Restore into a new disposable PostgreSQL 18 | 46/46 tables: row counts and content digests identical | 04 |
| Forward 0020 on the restored copy (real `neon_prod.py`) | ledger 19/19 by digest; data identical except ledger +1; exactly the 5 intended function bodies changed; ACL/security/search_path identical; owner 0/26 → 26/26 readable, 0 drafts; 8 non-owner users + anonymous identical | 04 |
| Rollback on the copy, then re-apply | 193 function definitions and 46 table digests = pre-0020; re-apply 19/19, definitions = first apply | 04 |
| Function drift, production vs repository 0001…0019 (READ ONLY) | 191 compared, 0 drift; the 5 targets present and identical | 03 |
| Tooling tests (fake production) + `test_neon_prod.py` (22) | all PASS | 02 |

New manifest: `E:/DevData/finance-psu-backups/production/production-[project]-20261020T123609-pre-0020.manifest.json`
(created 2026-10-20 12:37 IST; **valid until about 18:36 IST on 2026-10-20** — after that, rerun `tooling/01_backup_0020.sh`).
The §3 command is unchanged except for this manifest path. 0020 remains a separate release from D47 (application-only).

## 7. Refresh 2026-10-25 (owner-approved preparation; APPLY not authorized; 0020 still NOT applied)

Same tooling and release worktree (`23b661c78d838a3a01a6008b1cee112932939f15`, clean). Logs: `logs-2026-10-25/`.
Since 2026-10-25 `main` = `f84bf29` carries 0020 **and** 0021: the APPLY below must run from the 0020-only release
worktree, never from `main` (`neon_prod.py migrate` applies every pending file, so from `main` it would ask for
`APPLY 2` and apply 0020 and 0021 together). The operator must see `pending 1` and type `APPLY 1`.

| Check | Result | Log |
|---|---|---|
| Production identity + ledger (READ ONLY, 09:02 UTC) | default branch `production`; applied 18; pending exactly `0020_owner_full_access.sql` (sha256 9bd3fc58abc2) | 01 |
| Tooling tests (fake production) + `test_neon_prod.py` | 14/14 scenarios PASS; 22/22 unit tests OK | 02 |
| Function drift, production vs repository 0001…0019 (READ ONLY) | 191 compared, 0 drift; the 5 targets present and identical | 03 |
| Fresh backup: read-only dump (pg_dump 18.6, 46 tables, 478 TOC entries), AES-256, wrong passphrase refused, decrypt round trip | PASS (enc sha256 `0a4e2d1e594a…`) | 04 |
| Restore into a new disposable PostgreSQL 18 | 46/46 tables: row counts and content digests identical | 04 |
| Forward 0020 on the restored copy (real `neon_prod.py`) | ledger 19/19 by digest; data identical except ledger +1; exactly the 5 intended bodies changed (193 compared), ACL/security/search_path identical; owner 0/26 → 26/26 readable, 0 unpublished; 8 non-owner users + anonymous identical; stale nonce PSU01 | 04 |
| Rollback on the copy, then re-apply | 193 definitions + 46 table digests = pre-0020; re-apply 19/19, definitions = first apply | 04 |
| Migration checksums | `0020_owner_full_access.sql` 9bd3fc58…b36a and `.down.sql` 171b697e…0f5d — identical in `23b661c` and `main` (`f84bf29`) | — |
| Owner identity (READ ONLY) | `cms.owners` has exactly 1 member, `fin***@gmail.com`, email verified | — |
| Manifest accepted by the real `neon_prod.check_backup` | ACCEPTED; enc sha256 re-computed = manifest | — |
| Authorization regression on the release commit (SQL, fresh PostgreSQL 18; owner/student/expired/revoked/anonymous + 0020 suite) | 407/407 OK, exit 0 | 05 |

Manifest: `E:/DevData/finance-psu-backups/production/production-[project]-20261025T143413-pre-0020.manifest.json`
(created 14:34 IST; **valid until about 20:34 IST on 2026-10-25** — after that rerun `tooling/01_backup_0020.sh`).

**Prepared production command — NOT executed (requires the owner's typed confirmation):**

```bash
cd /d/financepsuguide-0020-release/serverless/scripts
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan        # must say: applied 18; pending 1: 0020
/d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production migrate \
  --backup-manifest "E:/DevData/finance-psu-backups/production/production-<project>-20261025T143413-pre-0020.manifest.json"
# the tool prints and requires:  APPLY 1 TO <project>
```

Recovery is §4 unchanged. After 0020 is applied and verified (§5), 0021 is prepared as its own release from `main`.

### 7.1 Second refresh 2026-10-25 23:02 IST (first manifest expired ≈20:34 IST; APPLY still not authorized)

Logs: `logs-2026-10-25-2302/`. Same release worktree `23b661c` (clean; that commit adds only `0020_owner_full_access.sql`).

| Check | Result | Log |
|---|---|---|
| Fresh read-only dump, AES-256, wrong passphrase refused, decrypt round trip | PASS (enc sha256 `887a041ec58b…`); 46 tables, row counts identical to the 14:34 backup | 01 |
| Restore into a new disposable PostgreSQL 18 | 46/46 tables: row counts and content digests identical | 01 |
| Forward + rollback + re-apply of 0020 on the copy (real `neon_prod.py`) | REHEARSAL PASS (owner 0/26 → 26/26; 8 non-owners + anonymous identical) | 01 |
| Production ledger (READ ONLY) | applied 18; pending exactly `0020_owner_full_access.sql` (sha256 9bd3fc58abc2) | 02 |
| Function drift (READ ONLY) | 191 compared, none; the 5 targets identical | 02 |
| Checksums | `0020_owner_full_access.sql` 9bd3fc58…b36a, `.down.sql` 171b697e…0f5d (unchanged) | 02 |
| `neon_prod.check_backup` | ACCEPTED | 02 |

Manifest (valid ≈6 h, until about **05:02 IST on 2026-10-26**):
`E:/DevData/finance-psu-backups/production/production-[project]-20261025T230227-pre-0020.manifest.json`

## 8. Production APPLY 2026-10-25 (owner-executed) and post-apply verification

The owner ran `neon_prod.py --production migrate` from the release worktree with the 23:02 manifest and typed the
confirmation. Ledger row: `0020_owner_full_access.sql`, sha256 `9bd3fc58…b36a`, applied 2026-10-25 17:43:04 UTC.
Logs: `logs-2026-10-25-post-apply/`.

| Check (READ ONLY unless stated) | Result |
|---|---|
| Plan | applied 19, pending 0 — PASS |
| Ledger row checksum = reviewed file | PASS |
| Owner reads published assets | 26/26 — PASS |
| Owner reads drafts on the learner path | 0/2 — PASS |
| Non-owner users (8) readable assets / pairs | 0 / 0 (= baseline) — PASS |
| Anonymous readable (database) | 0 (= baseline) — PASS |
| Anonymous HTTP: `/api/assets/<id>/pdf`, admin preview; no auth and forged bearer | 401 ×4 — PASS |
| Function drift vs repository 0001..0020 | 191 compared, none; 5 targets identical — PASS |
| Row counts vs 23:02 backup | 46/46 tables; only ledger 18→19; no content/payment/account change — PASS |
| Owner browser acceptance (owner signed in personally; 9 steps) | 9/9 PASS — `logs-2026-10-25-post-apply/03-owner-browser-acceptance.txt` |
