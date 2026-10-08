# RC6 production migration + deploy — 2026-10-08

Release: tag **`finance-psu-production-rc6`** = **`49f2c979e877f3232f61b59eb881c944e145d2ff`** (gate PASS 27/27:
`../final-gate-rc6-2026-10-08/`). Target: Neon project `tiny-mode-61261264`, branch `production`, endpoint
`ep-odd-hill-azmr9yq0`; Cloudflare Pages project `finance-psu-guide`, branch `main`, domain financepsuguide.com.
Client approval: "PRODUCTION APPROVAL — RC6" (steps 1 and 2). All times IST.

## Result

| Step | Time | Result | Log |
|---|---|---|---|
| Pre-checks: identify, plan (13 applied, **0015 pending once**, sha256 `04bd1d3409e8`), rollback file present, release tree clean at 49f2c97 | 01:49 | PASS | (console; repeated in `01`) |
| Encrypted backup, wrong passphrase refused, restore into disposable PG 18, 39 tables identical (rows + digests), **real RC6 tool rehearsal on the copy** (applies 0015 only, ledger 14/14, counts unchanged) | 01:50–01:51 | PASS | `logs/01-backup-rehearsal.txt` |
| Pre-apply snapshot: 39 table row counts, ledger 13 rows | 01:52 | captured | `logs/02-before-counts.txt`, `logs/03-ledger-before.txt` |
| `neon_prod.py --production migrate` with manifest `…20261008T015041-pre-0015`; typed line `APPLY 1 TO tiny-mode-61261264`; ledger verified 14/14; Data API cache refresh | 01:52 | PASS | `logs/04-migrate.txt` |
| Post-migration verification (read-only, vs a reference DB built from the RC6 migrations): ledger 14 rows, 0015 once, digests; `cms.announcements` RLS on; 5 optional nullable columns; tables 30, functions 166, policies 1, views 1, **function grants 116**, table grants identical; RLS on every app table; 39 tables' row counts unchanged | 01:53 | **PASS 18/18** | `logs/05-post-migration-verification.txt` |
| Re-check before deploy (~11 h later): production still `45a3d286` (RC5); plan applied 14 / pending 0 | 12:45 | OK | — |
| Production deploy `tooling/prod_deploy_rc6.sh --deploy`: clean detached worktree at exactly 49f2c97; wrangler.toml production section; 4 core secrets, **Razorpay + SMS secrets absent**; vitest 801/801; production build (no dev endpoint, no secret-looking value; only config.js/_headers regenerated); typed `DEPLOY RC6 49f2c97 TO PRODUCTION` | 12:47 | PASS | `logs/06-deploy.txt` |
| Content (read-only): AAI Finance Course Bundle **published**; **30 chapters**; **28 STUDY_PDF, all draft**; **0 PAPER_PDF**; 0 practice/mock questions, 0 mocks, 0 blog posts, 0 announcements, 0 orders, 0 entitlements; 40 tables compared — only changes: `psu_meta.applied_migrations` 13→14 and the new empty `cms.announcements` | 12:50 | PASS | `logs/07-content-after-deploy.txt` |
| Public smoke (anonymous): 14 pages 200, `/api/announcements` 200 and empty, AAI 30 chapters + additive count fields, strip ships hidden, WhatsApp ×3, Previous Papers text only, Google buttons on login/signup, phone UI hidden, anon admin/token 401, checkout `503 PAYMENT_UNAVAILABLE`, draft PDF `404`, no PDF bytes, CSP identical to RC5, `max-age=0, must-revalidate` on site JS, served files = the 49f2c97 build | 12:58 | **PASS 42/42** | `logs/08-public-smoke.txt` |
| Google OAuth (anonymous init): production Neon Auth init → accounts.google.com, production callback, **production client** (not dev), identity-only scopes, code + state + PKCE | 13:00 | **PASS 6/6** | `logs/09-google-oauth.txt` |
| Real browser (gstack browse): strip hidden, only the courses section shown, AAI card "Pricing to be announced" with no Enroll, 375 px no horizontal scroll, 0 script errors, anonymous `/admin/` → login | 13:01 | PASS | `logs/10-browser.txt`, `screenshots/` |
| Signed-in smoke (operator-run, masked): sign-up, student 403 / owner 200 on admin + announcements, Announcements tab and new fields served | — | **PENDING operator run** | `tooling/prod_rc6_signed_in.py` |

The first public-smoke run (`logs/08a-…`) failed 2 checks because of **wrong expectations in the smoke script**, not
behaviour: checkout without Razorpay credentials answers `503 PAYMENT_UNAVAILABLE` before any identity/DB step
(`lib/checkout.js:71-72`, unchanged since RC5), and an unavailable document answers `404 Document unavailable` (same on
the RC5 deployment). The expectations were corrected to the designed fail-safe responses and the full smoke re-run.

## Deployments

- **Production: `1cc0a3f4-bcea-4df2-af35-92c80d92dce6`** = 49f2c97 (`https://1cc0a3f4.finance-psu-guide.pages.dev`).
- **Rollback: `45a3d286-df3e-4ec0-b2f9-e7c0022acd52`** = RC5 3ac6cfa (Cloudflare Pages → Deployments → Rollback).
  RC5 runs on the 0015 schema unchanged: 0015 only adds a table, functions and nullable columns, and the replaced
  public functions return a superset of the RC5 keys. A schema rollback is not needed for a code rollback;
  `db/rollback/0015_announcements_public_metadata.down.sql` exists (tested down/up) if ever required.

## Ledger after (14 rows)

0001…0014 unchanged (digests as recorded 2026-10-07), plus `0015_announcements_public_metadata.sql` (`04bd1d3409e8`).

## Artefacts and secrets

Encrypted backup + manifest + owner-only passphrase file stay **outside the repository** in
`E:/DevData/finance-psu-backups/production/` (`…20261008T015041-pre-0015…`). No secret values in this folder
(scanned). The Google client ID shown is the public OAuth client identifier (sent to every browser).
