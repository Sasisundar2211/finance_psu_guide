# Security audit — Finance PSU Guide, 2026-10-26

Audited tree: `main` `b7b3862` (worktree `D:/financepsuguide-security`, branch `security/audit-2026-10-26`). Production
observed: financepsuguide.com, Pages `137d252e` (= `37146d6`), Neon ledger 20/0. Production was **not modified**: every
production check is a read-only query or a non-mutating HTTP request; active probes (rate limiting, entitlements) ran on
cms-dev / `phase9-development` only. Razorpay was not touched. Kept separate from migrations 0020/0021 and the pending
D47/D48 releases (own branch, own PR).

Statuses: **PASS** = verified with the evidence named; **FAIL** = defect found (fixed or open, as stated);
**NOT VERIFIED** = not demonstrated in this audit.

## 1. Why the earlier local run failed (environment, not application vulnerabilities)

| Reported failure | Cause found | Resolution |
|---|---|---|
| PyPI / npm registry DNS failures | This machine resolves through the Cloudflare WARP local resolver (`127.0.2.2`, `connectivity-check.warp-svc`), which dropped names intermittently all day (also seen as `ERR_NAME_NOT_RESOLVED` and Neon API TLS resets). | Re-checked before each step: pypi.org, registry.npmjs.org, github.com 200. No TLS or certificate setting was changed (no `--trusted-host`, no `strict-ssl=false`, no `NODE_TLS_REJECT_UNAUTHORIZED`). |
| pip-audit unavailable | Not installed. | `pip-audit 2.9.0` in an isolated venv (scratchpad), separate from the project venv. |
| Wrong repository path | `D:/financepsuguide` is checked out on the old branch `docs/phase-9-free-serverless-amendment` (`766d9ca`), not `main`. | Audit run on a clean worktree of `main` (`b7b3862`). |
| Vitest unavailable | No `node_modules` in the directory used. | `npm ci` from `serverless/package-lock.json`; `npm test` (the documented script). |

Manifests: `requirements.txt` (Django reference — functional reference, never a production runtime, D25/D29),
`serverless/package.json` + `package-lock.json` (devDependencies only: vitest, wrangler). The production runtime
(Cloudflare Pages Functions) has **no npm runtime dependency**; the browser loads Bootstrap 5.3.3 from jsDelivr (SRI)
and vendored PDF.js 6.3.289. Python project venv: `D:/financepsuguide/.venv` (Python 3.12.10).

## 2. Dependency audit

| Check | Before | After | Status |
|---|---|---|---|
| `pip-audit -r requirements.txt` | exit 1 — oauthlib 3.3.1 PYSEC-2026-4114 | exit 0, no known vulnerabilities | **FAIL → fixed** |
| `pip-audit` on the project venv (exact frozen set) | exit 1 — urllib3 2.7.0 (PYSEC-2026-4175/4176/4177), certifi 2026.7.22 (PYSEC-2026-4320, revoked eMudhra intermediates), oauthlib 3.3.1, PyJWT 2.14.0 (PYSEC-2026-4141/4183) | exit 0 | **FAIL → fixed** |
| `npm audit --omit=dev` (production dependencies) | exit 0, 0 | exit 0, 0 | **PASS** |
| `npm audit` (dev toolchain) | exit 1 — 8 (6 high, 2 moderate): vite/@vitest/mocker (vitest 5.0.2), undici/miniflare/sharp (wrangler 4.141.0), source-map-js | exit 0, 0 | **FAIL → fixed** |
| Vendored PDF.js 6.3.289 | newer than the CVE-2024-4367 fix (4.2.67); reader loads bytes from memory, no `blob:`/eval path added | — | **PASS** (version check) |

Fix (commit `0e4e574`): django-allauth 65.19.3 → 65.20.1 (the first release allowing oauthlib 4), pinned urllib3 2.8.0,
certifi 2026.10.19, PyJWT 2.15.0, oauthlib 4.0.0; vitest 5.0.2 → 5.0.5; wrangler 4.141.0 → 4.152.0; npm `overrides`
undici 7.30.1 (the latest miniflare still pins 7.29.1; 7.30.1 is the first patched 7.x for GHSA-4qv8-2p9j-2685,
GHSA-f72v-6w45-q472, GHSA-xjj6-f33q-929c). npm's own suggestion (downgrade wrangler to 4.35.0) was rejected.
Not upgraded: anything unrelated in the project venv (targeted install of the five packages only).
Regression after the fix: Django reference 559/559 (exit 0, before and after), vitest 1008/1008 (exit 0, clean
`npm ci`), tooling 71/71, `wrangler pages functions build` exit 0.
Exposure note: none of the vulnerable packages ran in production (Django reference, operator tooling, local dev tools).

## 3. Secrets

| Check | Result | Status |
|---|---|---|
| gitleaks, full history, all refs (276 commits) | exit 1 → 4 `generic-api-key` matches, all false positives: a migration file name (`verify_0014_dev.py`), a fake `a@example.com` password in a dev-only measurement (`measure-quota.mjs`), a dummy TEST secret beside `rzp_test_phase8_dummy` (`tests/payment_support.py`), a test password (`tests/test_auth.py`). After review (fingerprints in `.gitleaksignore`): exit 0 | **PASS** |
| gitleaks, tracked tree (`git archive`, 969/969 files) | same 4 → inline `gitleaks:allow` markers → exit 0 (commit `84ad7af`) | **PASS** |
| Production build output (D48 release, built with production config; 294 files) | gitleaks exit 0; pattern scan (Razorpay/Neon/AWS/private-key/DB-URL/secret names/dev endpoints) 0 files | **PASS** |
| Live public JavaScript (`config.js`, `psu-auth.js`, `pages.js`, `learn.js`, `reader.js`, `nav.js`, `analytics.js`, `/admin/app.js`) | gitleaks exit 0; pattern scan 0; `config.js` contains only the public Data API URL (public by design, D31) and `analyticsCollection:false` | **PASS** |
| Production secrets | names only listed (7: D32 ×2, Neon Auth URL, worker DB URL, Razorpay ×3); values never read | **PASS** |

## 4. Access control (production, read-only unless stated)

| Control | Evidence | Status |
|---|---|---|
| Anonymous document access | `/api/assets/<id>/pdf` 401 (also with a forged bearer + session header); all 26 production documents 401 after logout (owner walkthrough 2026-10-25) | **PASS** |
| Entitlements | cms-dev, 4 disposable students: paid entitled 200 PDF; unpaid / expired / revoked 404; drafts 404 for all; `my_courses` only for paid; sign-out → 401; anonymous matches the database on 42/42 dev documents (Public policy only) — `evidence/release-d48-2026-10-26` | **PASS** |
| Owner (D46) | production: owner 26/26, drafts 0/2, non-owners 0, anonymous 0 (2026-10-25/26 verifiers + owner browser test) | **PASS** |
| CMS / admin API | `/api/admin/catalog`, `/api/admin/students`: anonymous 401, forged bearer 401 | **PASS** |
| PostgreSQL privileges | 0 table privileges for anonymous/authenticated in `public`/`cms`/`app_private`/`psu_meta`; anonymous executes 0 functions; PUBLIC executes 0 app functions; authenticated executes 28 (the student RPC surface: `my_*`, `mock_*`, `practice_questions`, `set_username`, 2 helpers); SECURITY DEFINER functions without a pinned `search_path`: none; `psu_worker`: login, not superuser, no BYPASSRLS, 0 direct table privileges; only table without RLS: `psu_meta.applied_migrations` (no API role has schema usage) | **PASS** (1 informational) |
| Data API direct | anonymous requests to `profiles`, `orders`, `rpc/my_courses`, `rpc/cms_student_list` refused (JWT required) | **PASS** |
| Private R2 | production bucket `finance-psu-content`: r2.dev public URL disabled, no custom domain; bytes only via the authorized Worker routes | **PASS** |
| Single session / stale nonce | SQL + hosted suites (stale nonce `PSU01`) on the release tree; owner walkthrough | **PASS** (automated) |

## 5. Web controls (production, non-mutating requests)

| Control | Evidence | Status |
|---|---|---|
| CSP | `default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://cdn.jsdelivr.net; connect-src 'self' <Neon Data API>; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` — no `unsafe-inline`/`unsafe-eval` | **PASS** |
| SRI on CDN assets | `/`, `/library/read/`, `/admin/`, `/accounts/login/`: 2/2 jsDelivr tags with `integrity="sha384-…"` + `crossorigin` | **PASS** |
| Other headers | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` camera/microphone/geolocation off; `/admin/` `private, no-store` + `noindex` | **PASS** |
| HSTS | `max-age=2592000` (30 days), no `includeSubDomains`/`preload` | **FAIL (low, open)** — owner decision (D47-6 left HSTS changes out of scope); recommend ≥ 1 year + includeSubDomains after confirming every subdomain is HTTPS |
| CORS | preflight from `https://evil.example` to `/api/assets`, `/api/checkout/create-order`, `/api/admin/catalog`, `/api/session/claim`: no `Access-Control-Allow-Origin` | **PASS** |
| CSRF | cross-origin POST → 403 on `/api/checkout/create-order`, `/api/checkout/verify-payment`, `/api/analytics/collect` (`INVALID_ORIGIN`), `/api/session/claim`, `/api/auth/sign-in/email` (`forbidden_origin`) | **PASS** |
| Rate limiting (D32) | cms-dev, unknown account, wrong password: attempts 1–5 → 401 generic "Invalid email or password" (no account enumeration), 6–7 → 429 `Retry-After: 60` | **PASS** |
| Upload validation | owner-only routes; 56 automated cases (PDF/image signature, type, size ≤ 2 MB, server-generated keys) in `admin-api`, `cms-owner-api`, `cms-worker`, `homepage-api`, `site-content` tests — vitest 1008/1008 | **PASS** (automated); live owner upload **NOT VERIFIED** in this audit |
| Error handling | malformed JSON → 422 `{"error":"INVALID_INPUT","message":"Malformed JSON"}`; unknown `/api/*` and path traversal → the site's 404 page; no stack traces or internals | **PASS** |
| Webhook signatures (Razorpay, Neon Auth) | unit tests (`razorpay-webhook.test.js`, `neon-webhook.test.js`) | **PASS** (automated); live Razorpay TEST webhook **NOT VERIFIED** (activation pending) |

## 6. Open items and risks

| # | Item | Severity | Status |
|---|---|---|---|
| R1 | `wrangler.toml` production `RAZORPAY_ALLOW_LIVE = "true"` + Razorpay secrets of unverified mode load on the next deploy; only "0 price plans" prevents checkout | high (pending control) | open — owner key-mode check before D47/D48; Razorpay activation is its own release |
| R2 | HSTS 30 days, no includeSubDomains | low | open (§5) |
| R3 | Operator scripts import Pillow (`optimize_client_images.py`, a test fixture generator) and pypdf (`build_legal_pages.py`) without a declared, pinned version (not installed in the project venv) | low | open — pin in a tooling requirements file when next used |
| R4 | Scheduled backups never ran (G30/C29) — availability/recovery, not confidentiality | high (operational) | open — owner installs the backup credentials, then manual run + restore + schedules |
| R5 | Cloudflare Web Analytics auto-injection blocked by CSP (console noise) and Cloudflare e-mail obfuscation script injected from `/cdn-cgi/` (same origin, allowed by `'self'`) | info | open (I1) |
| R6 | Turnstile on auth forms | — | deferred by decision D32-6 |
| R7 | Primary checkout `D:/financepsuguide` on a stale branch; DNS via WARP | environment | operators should audit/test from a worktree of `main` |

## 7. Remediation commits (branch `security/audit-2026-10-26`)

- `0e4e574` security(deps): patch audited vulnerabilities in tooling and reference dependencies
- `84ad7af` security(secrets): triage gitleaks findings (4 false positives, no credential)
- this report

Merging deploys nothing (Pages Git provider "No"; no workflow deploys production). The dependency changes reach
production only through the next authorized release; the Worker bundle itself is unaffected (no runtime npm package).

## 8. Remediation acceptance — 2026-10-26 (20:30–21:10 IST)

Production was not modified: no deploy, no Cloudflare/Neon/Razorpay/GitHub-secret change. Cloudflare reads used the
Pages project API (variable names and the plaintext `RAZORPAY_ALLOW_LIVE` only; secret values are write-only and were
never read).

### 8.1 PR #6 — merged

| Check | Evidence (head `71daeea`) | Result |
|---|---|---|
| Head SHA = CI | `serverless-ci` runs 40331337094 (pull_request) and 40331326915 (push), both `headSha 71daeea`, success. CI covers vitest, SQL and tooling only — the rows below were re-run locally on the same SHA | PASS |
| `npm audit` | clean `npm ci`, 0 vulnerabilities, exit 0 | PASS |
| `pip-audit` | fresh venv from `requirements.txt`: `-r` exit 0 and installed env exit 0 | PASS |
| Vitest / Django | 1008/1008 (33 files) / 559/559 (fresh venv with the PR's exact pins, local PG18) | PASS |
| Functions bundle | `wrangler pages functions build` exit 0 | PASS |
| Dependency/lockfile review | requirements: allauth 65.19.3→65.20.1 plus 4 transitive pins. Lockfile: version bumps only (no package added or removed), every entry `dev: true`, 147/147 `resolved` on registry.npmjs.org, all with `integrity`; `overrides` undici 7.30.1 | PASS |
| 4 historical gitleaks findings | each re-read at its commit:line — migration file name; `a@example.com` fake signup; `phase8-dummy-secret` beside `rzp_test_phase8_dummy`; test passphrase. None is a credential | PASS |
| No secrets / client-private documents | added files: `.gitleaksignore` and this report; pattern scan of every added line (Razorpay live, Neon `npg_`, DB URLs, private keys, AWS, Brevo, GitHub, JWT) 0 hits; the report lists secret names only | PASS |
| Merge cannot deploy | Pages projects `finance-psu-guide` and `finance-psu-help`: Git provider **No** (Direct Upload, `source: null`); no workflow deploys production on push to `main` | PASS |

Merged with `--match-head-commit 71daeea`: **`main` = `7e20cb4`**; remote `serverless-ci` on `7e20cb4` (run 40348325434)
**success**. Production deployment after the merge: still `137d252e` (2026-10-17, `37146d6`).

### 8.2 R1 — Razorpay key mode (release blocker, open)

| Item | Result |
|---|---|
| Production key mode (`RAZORPAY_KEY_ID`) | **UNVERIFIED** — Cloudflare secrets cannot be read back, and `rzp_key_check.py` reads the pair from hidden prompts, so only the owner can run it |
| Production secrets present (names) | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (encrypted) |
| LIVE allowance, checked independently | **`RAZORPAY_ALLOW_LIVE = "true"` in the live production project config** and in the running deployment's source (`37146d6` `serverless/wrangler.toml`, present since rc2 `b4d169d`, 2026-10-07). `lib/checkout.js` accepts a non-`rzp_test_` key when it is `"true"`. The code comment "it does not, anywhere yet" is stale |
| Correction to §6 R1 | R1 said the LIVE allowance "loads on the next deploy". It is already in the running deployment. The Razorpay secrets were added 2026-10-20 13:01–13:12 IST, after `137d252e`, and on 2026-10-20 that deployment answered create-order 503 / webhook `not_configured` (not bound); not re-tested today. The next deploy of any commit binds both |

Owner, own terminal (values typed at hidden prompts; the script prints only the mode and Razorpay's HTTP status):
`python tasks/evidence/razorpay-activation-2026-10-20/tooling/rzp_key_check.py --expect test` (branch
`evidence/production-d47-2026-10-20`), entering exactly the pair installed in Cloudflare production. The script prints
`key mode: TEST|LIVE` before it compares, so the mode is reported either way. Until then: no D47/D48 deploy, no price
plans, no LIVE checkout. Recommended (owner approval, then a guarded deploy): set production `RAZORPAY_ALLOW_LIVE` to
`"false"` until the separate LIVE-activation release, so a LIVE key cannot take money even if a plan is created.

### 8.3 R2 — HSTS (proposal, not applied)

Current: `Strict-Transport-Security: max-age=2592000` on `financepsuguide.com`, `www` and `help` — identical on every
host and absent from the repo's `_headers`, so it comes from the Cloudflare **zone** HSTS setting (SSL/TLS → Edge
Certificates). Subdomain evidence: apex, `www` and `help` resolve (proxied), serve valid certificates and 301 HTTP→HTTPS;
a random label is NXDOMAIN (no wildcard record); CT logs show only the apex and the Cloudflare wildcard certificate; MX
is `efwd.spaceship.net` forwarding and Brevo is a TXT verification only. **Limit:** the full DNS record list could not
be read (the token lacks Zone/DNS read), so an unknown HTTP-only hostname is not excluded.

| Step | Change (owner, Cloudflare dashboard) | Precondition |
|---|---|---|
| A | max-age 12 months, includeSubDomains **off**, preload **off** | none beyond today (all three hosts are already HTTPS-only) |
| B1 | includeSubDomains **on** at max-age 1 month | owner exports the zone DNS list and confirms every A/AAAA/CNAME host is HTTPS (or never browsed) |
| B2 | includeSubDomains at 12 months | 2 weeks of B1 with no HTTP-only report |
| — | preload | **not proposed**: needs a domain-wide readiness review; removal from browser lists takes months |

### 8.4 R3 — operator dependencies (code done, PR pending)

`serverless/scripts/requirements-operator.txt`: `Pillow==13.0.0` (`optimize_client_images.py`) and `pypdf==6.21.2`
(`build_legal_pages.py`), the latest releases; pip-audit exit 0. No change to the Worker/npm or to `requirements.txt`.
Regression: `optimize_client_images.py --check` ok (25 files / 6 originals); `build_legal_pages.py` re-extraction leaves
the three committed `.txt` fixtures byte-identical. Found, not changed: the generator's HTML template predates the D47
head tags (favicon, description, canonical), so re-running it drops them — re-add them by hand or update the template.
`make_fixtures.py` (Pillow + img2pdf, synthetic test fixtures) is out of scope.

### 8.5 R4 — automated backups (blocked on owner credentials)

Configuration ready: environment `production-backup`, deployment branches `main` only, **0 of 13 secrets installed**.
Required names (values never shown): `NEON_BACKUP_HOST`, `NEON_BACKUP_DB`, `NEON_BACKUP_USER`, `NEON_BACKUP_PASSWORD`,
`R2_BACKUP_BUCKET`, `R2_BACKUP_ENDPOINT_URL`, `R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY`,
`BACKUP_AES_PASSPHRASE`, `R2_CONTENT_BUCKET`, `R2_CONTENT_ACCESS_KEY_ID`, `R2_CONTENT_SECRET_ACCESS_KEY`,
`CONTENT_PREFIX`. Restrictions: `psu_backup` LOGIN BYPASSRLS + `pg_read_all_data`, forced read-only, direct host; one R2
token with Object Read & Write on the backup bucket only and one with Object Read on the content bucket only; never the
website's runtime credentials (setup: `tasks/backup-automation-setup-2026-10-25.md`).
Gap found: neither job writes a checksum or manifest (upload verification is `ContentLength` only), so step 3 needs a
download-and-hash comparison, or a SHA-256 sidecar/manifest added to both jobs first (needs approval).
Steps 1–7 (manual DB backup, R2 backup, checksums, isolated restore, record checks, schedules, first scheduled run):
**not run. Backup automation is not PASS.**

### 8.6 Status by stage

| Stage | Items |
|---|---|
| Code-level remediation completed | dependency fixes + secret triage (PR #6); R3 operator pins (branch `security/r3-operator-deps`) |
| Merged to `main` | PR #6 → `7e20cb4` (CI success). R3 and this section: PR pending |
| Deployed to production | **nothing** — production `137d252e` (`37146d6`) predates every change above; the dependency fixes are dev/operator tooling and never reach the runtime |
| Production behaviour verified (read-only) | headers, CSP, CORS/CSRF and access control (§4–5); HSTS policy and host HTTPS (8.3); `RAZORPAY_ALLOW_LIVE="true"` live (8.2) |
| Owner approvals / actions outstanding | R1 key-mode check + ALLOW_LIVE decision; R2 HSTS steps A/B; R4 credentials, then backup steps 1–7; D47/D48 releases; LIVE activation |

Passing dependency audits does not make the production site secure: R1 (high) and R4 (high, operational) are open.

## 9. Resolution of R1–R4 and D47/D48 preparation — 2026-10-26 (21:50–22:45 IST)

Owner approvals of 2026-10-26: R1 LIVE allowance → `"false"`; R2 staged HSTS plan; PR #7 conditional merge; R4
checksum/manifest work; D47/D48 preparation. Production was not modified (no deploy, no Cloudflare/Neon/Razorpay
change); every production read below is read-only.

### 9.1 R1 — Razorpay

| Control | State | Evidence |
|---|---|---|
| Effective Cloudflare production config | `RAZORPAY_ALLOW_LIVE = "true"` (plain), 3 Razorpay secrets (encrypted), current deployment `137d252e` / `37146d6` | `check_live_flag.py` (read-only) → FAIL, as expected before a deploy |
| Code rejects LIVE when the flag is false | **PASS (automated)** | create-order 503 with no SQL / no Razorpay call for a live key with `"false"`, `"TRUE"`, `" true"`, `"1"`, `""`; verify-payment 503 for `"false"`; TEST key unaffected; mutation-checked (PR #8) |
| Flag change | code: PR #8 (`e183522`, CI green) — **not merged** (auto-mode refused an unreviewed merge; owner to merge). Releases carry it independently: D47 `2d9c6c9`, D48 `a13a1d0`, identical patch (patch-id `fc880b84`) | `ci-cd-evidence-2026-10-26.md` |
| Needs a deployment? | **Yes.** Pages binds `[vars]` per deployment, and a dashboard edit would be overwritten by `wrangler.toml` on the next deploy. Delivered through the guarded D47 release; separate deploy authorization required | — |
| Fresh deploy cannot activate LIVE | guards: D47/D48 refuse unless production `[vars]` has `RAZORPAY_ALLOW_LIVE = "false"` exactly once and the payment-config diff is exactly the reviewed patch (`test_gates.sh` 44/44); CI pins `"false"` (`release-config.test.js`); post-deploy `check_live_flag.py <sha>` must print `"false"` | **PASS (tooling)**; production still `"true"` until the D47 deploy |
| Price plans | **0** (production, read-only, 22:01 and 22:36/22:37 IST) | `prod_plans_count.py`, dry-run logs |
| Key mode | **UNVERIFIED** — owner runs `rzp_key_check.py` (hidden prompts); engineering cannot read Cloudflare secrets | — |
| LIVE checkout / price plans created | none | — |

### 9.2 R2 — HSTS

Inventory and staged plan with rollback: `tasks/hsts-hardening-plan-2026-10-26.md`. Hosts found: apex, `www`, `help`
— all HTTPS-only with valid certificates. Full DNS list unavailable to engineering → coverage **PARTIAL**. Stage A
(12 months, no includeSubDomains, no preload) ready for the owner; B1/B2 blocked until the DNS export confirms
coverage; preload not proposed. Not applied.

### 9.3 R3 — PR #7 merged; legal template

PR #7 merged at `2782d9a` (head `021aabc`, CI 40350488713; audits 0; images 25/25; legal fixtures byte-identical;
3 files, no application code; no secrets). Legal-page generator template fixed separately in PR #10: regeneration +
stamping now reproduces the 3 published pages byte-identically (D47 head tags kept). Open.

### 9.4 R4 — backup integrity (PR #9, open)

Implemented: SHA-256 of dump and encrypted object; write-once upload read back and compared; write-once manifest
(identifiers, timestamps, sizes, checksums, TOC count, tool version, run id); `verify` subcommand and verified
`restore` (explicit failure on any mismatch); `neon-backup.yml` verifies its own upload; R2 content copy hashes both
sides every run, writes a run manifest, `restore <manifest> <empty dir>` rebuilds with SHA-256 checks; retention =
no deletion/overwrite (D28) + read-only `inventory`. Tests: Django 575/575. Rehearsal on `phase9-development`
(real image/entrypoint/helper; R2 replaced by a directory): 7/7 PASS including 1-bit and manifest tampering refused
and a restore into disposable PG18 with 47 tables' row counts and digests equal to the source.
Not done: credentials (owner), real R2 run, production backup, production restore, schedules — **backup automation
is not PASS.** Finding: `entrypoint.sh restore` restores into a fresh **Neon** branch; vanilla PostgreSQL needs the
`rehearse_restore.sh` preparation (Neon-only `pg_session_jwt`).

### 9.5 D47 / D48 — GO/NO-GO

| Release | SHA | Engineering checks | Rollback target | Result |
|---|---|---|---|---|
| D47 (SEO) | `2d9c6c9` = `cebba2a` (cms-dev-accepted) + live-off patch | CI 40365147910 (tree-identical `b6074d2`); vitest 956/956; guarded dry run all OK (scope, ledger 20/0, flag `"false"` + patch-id, secret names, 0 plans, production build) | Pages `137d252e` (`37146d6`), instant rollback; no DB step | **NO-GO** until (1) owner key-mode check and (2) separate deploy authorization. No engineering blocker |
| D48 (homepage CMS + fixes) | `a13a1d0` = `b7b3862` (reviewed; serverless = tested `e436698`) + live-off patch | CI 40364724795; vitest 1015/1015; guarded dry run all OK; requires 0021 (applied 2026-10-26, verified; guard 1b ledger 20/0) | the D47 deployment (after D47); no DB step (0021 stays) | **NO-GO** until D47 is deployed and accepted (guard 1d), plus the same two conditions |

Manifests: `evidence/production-d47-2026-10-20` (`e978939`) and `evidence/release-d48-2026-10-26` (`a5fe863`).
Post-deploy: smoke plan of each README plus `check_live_flag.py <sha>` → `"false"`.

### 9.6 Status by stage (supersedes 8.6)

| Stage | Items |
|---|---|
| Code-level remediation completed | PR #6, PR #7, PR #8 (flag), PR #9 (backups), PR #10 (legal template); D47/D48 guards |
| Merged | PR #6 (`7e20cb4`), PR #7 (`2782d9a`). PR #8/#9/#10 open |
| Deployed to production | **nothing** — production `137d252e` (`37146d6`) |
| Production behaviour verified (read-only) | headers/CSP/CORS/CSRF/access control (§4–5); HSTS on 3 hosts; flag `"true"` bound today; 0 price plans; ledger 20/0 |
| Owner actions outstanding | key-mode check; merge PR #8 (+ #9, #10 review); D47 then D48 deploy authorization; HSTS Stage A + DNS export; 13 backup credentials, then real backup/restore/schedule |

## 10. Release decisions — 2026-10-26 (22:52–23:10 IST)

Owner decisions of 2026-10-26 22:52: conditional merge of PRs #8–#11; LIVE allowance stays disabled; D47/D48 NO-GO
until the key-mode result and guards are verified; D47 before D48, never together; HSTS Stage A only (no
includeSubDomains/preload); backup schedules stay disabled; no LIVE payments, price plans or handover certification.

| Item | Result | Evidence |
|---|---|---|
| PR #8 / #9 / #10 / #11 | **merged** (`ebdee8f`, `7014588`, `625e6d2`, `9eceb40`); each: `serverless-ci` success on the exact head (#8 40359543925/40359530687, #9 40364272697/40364221605, #10 40366330146/40366320226, #11 40366733422), gitleaks `main..head` no leaks, scope = described files | `ci-cd-evidence-2026-10-26.md` §2 |
| `main` after merges | `RAZORPAY_ALLOW_LIVE = "false"`; backup schedules still commented out | — |
| Branch protection on `main` | **none** (classic protection 404, no rulesets): the `test` check is not enforced by GitHub; merges here were gated manually | finding (low) |
| LIVE fails closed (runtime) | **PASS** — D47 tree `2d9c6c9` under `wrangler pages dev`, flag from its own `[vars]` = `"false"`: fake LIVE key → 503 on create-order and verify-payment; controls (LIVE+`"true"`, TEST+`"false"`) reach the session check (401) | `evidence/production-d47-2026-10-20` `f366b3e` |
| Production today | still `137d252e` / `37146d6`, binds `"true"` (`check_live_flag.py` → FAIL, expected); 0 price plans | — |
| Razorpay key mode | **UNVERIFIED** — owner result not yet received | — |
| D47 / D48 | **NO-GO** (key mode; separate deploy authorization). D48 strictly after D47 production checks | §9.5 |
| HSTS Stage A | current policy re-validated (30 d, no includeSubDomains/preload on apex, `www`, `help`; HTTP→301; certificates valid). **Approved for the owner to apply** in Cloudflare (engineering token has no zone-settings access); not yet applied | `hsts-hardening-plan-2026-10-26.md` |
| Backups | schedules disabled; 0/13 secrets; no real Neon/R2 backup or restore | — |
