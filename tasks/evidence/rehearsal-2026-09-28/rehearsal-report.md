# Backup → restore → rollback rehearsal (development only) — 2026-09-28

Requirement: DECISIONS.md D26 "Restore testing" (restore into an isolated target; verify row counts, a
sample entitlement query and readable data), adapted to Neon by D31; rollback of migration 0004
(`tasks/reviews/0004-cms-reader-access-review.md`); CL-15 "backup/restore/rollback drill".

Script (reusable for the monthly D26 rehearsal): `serverless/scripts/rehearse_restore.sh <workdir>`.
Full console output: `rehearsal-run.txt`. Digests: `source-digests.txt`, `restored-digests.txt`.

## Isolation

| Resource | Use |
|---|---|
| Neon `phase9-development` | **read-only** session (`default_transaction_read_only=on`) for `pg_dump` and source digests; guard refuses any other branch |
| Target | a **new** disposable local `postgres:18-alpine` container (`psu-rehearsal-<epoch>`, 127.0.0.1:55433), removed on exit |
| Neon `production`, R2, Cloudflare | not touched |
| Secrets | connection string and passphrase only in process environment; passphrase random per run, never stored in the repo; plaintext dump and the encrypted copy deleted after the run |

## Result — PASSED (13:20:24 → 13:20:49 IST, 25 s)

| Step | D26 / D11.3 rule | Result |
|---|---|---|
| 1 Guard | dev only | `branch=phase9-development` confirmed |
| 2 Dump | `pg_dump --format=custom --no-owner --no-acl`, client ≥ server major | pg_dump 18.6 = server 18.6; 87 712 bytes; archive readable (`pg_restore --list`) |
| 3 Encrypt | AES-256-CBC + PBKDF2, salted, plaintext removed | `Salted__` header; plaintext deleted; **wrong passphrase refused**; decrypted SHA-256 = original |
| 4 Restore | `pg_restore --no-owner --no-acl --single-transaction` into an empty target, fail loudly | restored with `--exit-on-error`; 2 TOC entries excluded (Neon-only `pg_session_jwt` extension + its comment; its `auth.*` functions stubbed as in `db/tests/local_stubs.sql`) |
| 5 Verify | row counts, sample entitlement query, readable data | **21 tables: row counts AND per-table content digests identical** to the source; entitlement query ran (0 active grants — dev was cleaned after the regression); identity sample: 3 users with a claimed session; `cms_published_catalog()` executes; migration ledger 0001–0004 |
| 6 Rollback | 0004 down → up on the copy | 4/4 objects → down → 0/4, ledger lists 0001–0003 only, 0003 function still works, second down **refused**, re-apply → 4/4 |

## Pitfalls found and fixed during the rehearsal (all in the new script, none in the product)

1. Git Bash maps the temp folder to `/tmp`; native `openssl` could not open it with path conversion off →
   the script now uses Windows-form paths for local files.
2. The source-digest query was not exported into the container, and `psql -c ""` exits 0 → the first
   comparison failed (empty vs 21 rows). Fixed (`export DIGEST_SQL`) **and** the script now refuses empty
   source digests, so it can never pass vacuously.
3. Repository paths needed the same Windows-form conversion for `docker cp`.

## Not covered by this rehearsal

- The R2 legs of D26 (encrypted upload to `finance-psu-backups`, weekly content copy): not exercised —
  they need client-owned, bucket-scoped write tokens (D26) and the dev content bucket is empty after
  cleanup. To be rehearsed when the GitHub Actions backup job is set up.
- Neon point-in-time restore (a Neon feature, not D26's mechanism): not exercised; creating Neon branches
  was avoided to keep Neon untouched.
- Pages code rollback: see the section below.

## Pages code rollback rehearsal

Method: "roll back = redeploy a known-good commit" on a **separate preview alias** `rollback-rehearsal`
(same Pages project, preview bindings = dev only). `cms-dev`, `phase9-dev` and production untouched.
Anonymous HTTP checks only (no logins, no data written).

| Time (IST) | Action | Check | Result |
|---|---|---|---|
| 13:37:19 | Deploy **`b4c9a29`** (before the F1–F6 fixes; exported with `git archive`) → deployment `77415468` | `/library/read/`, `reader.js`, `/api/assets/readable` | **404 / 404 / 404** — the old build is live (no reader, no readable route); `/api/catalog` 200, `/` 200 |
| 13:46:06 | Roll forward: deploy current `7fcc419` → deployment `232178a3` | same | `/library/read/` 200, `/api/assets/readable` 401 (route back, auth required), PDF.js SHA-256 `f8049049…` matches the pin |
| — | Observation | `reader.js` returned **404 once, ~8 s after the deploy**, then 200 on the deployment URL and the alias | alias switch-over lag; **rule: after any rollback/forward, re-check a changed file before declaring success** |
| ~13:50 | Cleanup | both rehearsal deployments deleted (`wrangler pages deployment delete --force`) | alias now 404; `cms-dev` 200 (reader 200, readable 401); `phase9-dev` 200; production deployments: 0 |

Result: **PASSED** — a code rollback is a redeploy of a known commit to the same alias, takes ~1 minute,
and is independent of the database rollback (the review shows the Worker degrades safely either way).
