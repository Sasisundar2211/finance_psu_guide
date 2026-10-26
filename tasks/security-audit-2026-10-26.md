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
