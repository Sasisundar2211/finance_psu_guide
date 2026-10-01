# P2 — migration 0009 on DEV + hosted cms-dev journeys (2026-10-01) — PASS

Environment: DEV Neon branch `phase9-development` (`br-wild-voice-b3s29q3b`; not default/primary/protected;
live guard passed before every database step) + CMS-DEV Pages preview + private R2 (`dev/`). No production,
DNS, Razorpay, D32 or k6 work. Accounts: owner `financepsuguide@gmail.com`, student `hardinmr96@gmail.com`
(both permanent; the client signed in by hand four times; no password was requested, read or stored).

## Backup / restore (before 0009)
`scripts/rehearse_restore.sh` (KEEP_DUMP_DIR): read-only dump → AES-256-CBC/PBKDF2 → wrong passphrase refused →
restore into a disposable PG 18 → **25 tables, row counts and content digests identical** → rollback rehearsals
0004, 0005, 0008 (refused: data exists) and **0009 up → down → refused second down → up on a copy of real dev data**.
- Kept: `E:/DevData/financepsu-dev-backups/phase9-development-20261001T184305.dump.enc` (outside the repo)
- SHA-256 encrypted `8647ecbfe9b60f3eea8fa646d152c30eb80d14527e458e0b1be091eb726a0904`;
  plaintext `c9f7401600375cc195a9415cb95ac7c8090e93ce9be3437c57cccb0c205c2b78`
- Passphrase: `…/keys/<name>.pass` (never printed). Windows shows it as `rw-r--r--` (umask does not apply to
  NTFS); it relies on the user-profile folder ACL.
Log: `logs/backup-restore-rehearsal.txt`.

## Migration 0009 on DEV
- Dry run: only 0009 pending. Applied 2026-10-01 13:16:29 UTC; ledger sha256
  `7af225ae1c3356656a7659747427f0027677e0020d1ca951e938198e84746e8c` = file digest.
- `scripts/verify_0009_dev.py` (read-only): 8 tables RLS on / no API-role privilege; constraints; indexes; audit
  targets; **66 functions, each with pinned search_path and exactly the intended EXECUTE** (student → authenticated
  only, owner + public reads → psu_worker only, helpers → nobody). Rollback refusal predicate: false right after
  apply (no data), **true after the journeys** (`logs/verify-0009-after-*.txt`).
- Data API schema cache refreshed. As the signed-in student: new student RPCs reachable; owner functions, helpers
  and all 0009 tables not exposed (404, incl. `Accept-Profile: cms` / `app_private`). No JWT → refused (Neon 400).

## Deploy
Pre-deploy gate (separate exit codes): vitest 533/533, SQL 174/174, guard offline 14/14, guard live OK, build 0.
`scripts/deploy-cms-dev.sh` (guard → clean tree → tests → build → deploy) → deployment
**`5cd3a732-3d03-4b8f-b752-7ad3b1d8044b`**, source commit **`ba7e7c1`**, 2026-10-01 13:32:40 UTC.

## Hosted journeys (`serverless/test/hosted/p2.browse.sh`, run tag 10011913)
| Section | Signed in as | Result |
|---|---|---|
| security (signed out: 401 ×4, cross-site 403, unknown/malformed slug 404, public catalogue has no questions/keys, Data API without JWT refused) | — | 9/9 |
| owner1 + owner1b (practice create/edit/publish/archive/delete-draft + chapter link; mock A every rule + course link + 3 questions + reorder + edit + rules edit + unpublish/publish; mock B standalone ₹99/30 d + owner-release + never solutions + 1 min; public listing within the edge cache; blog create/edit/publish + publish/unpublish; mock access grant → revoke → grant with audit) | owner | 22/22 |
| student1 (catalogue, detail, My Courses, library outline + Study Material, practice feedback/explanation, cross-course 403, mock listing, start, owner's order, no key on the running page, **120-second autosave**, resume, submit 1.5/6, solutions on submit, attempt limit (page + server), **1-minute timeout**, owner-release hidden, late checkpoint ignored, no key, blog, My Mock Tests, 7 owner routes 403) | student | 42/42 |
| owner2 (release results, revoke access) | owner | 4/4 (first run: test bug, see below) |
| student2 (released score 1/2, solutions still hidden, no key, revoked → page and server refuse) | student | 6/6 |

**120-second autosave:** server snapshot sequence 0 before 120 s, ≥ 2 after the 130 s wait (no reload, no hide).
**Timeout:** the 15-seconds-before checkpoint landed at 46 s; the server finalized the attempt at exactly 60 s
(`finalized_by = deadline`, `submitted_at <= deadline_at`).

## Defects
No application defect found on cms-dev. Three TEST-SCRIPT bugs were fixed and their step re-run (no app change,
no redeploy): SQL `||` vs `IS NULL` precedence; summary field is a textarea; Python `True` vs SQL `true`.
The owner1 section was split (`owner1b`) and made re-run safe so no content was duplicated.

## Non-blocking limitations
- Thumbnail upload and file-version restore still not exercised on cms-dev (unchanged from P1; vitest/SQL cover).
- `after_close` visibility is covered by SQL tests only (a hosted run would need a past close date).
- Test content (P2 …10011913) stays on dev for later phases; cleanup removes content/grants, never accounts.
