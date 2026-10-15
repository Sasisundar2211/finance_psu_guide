# Technical Requirements — current intended production stack

**Scope:** only the stack that is in production (RC7 `b13e91d`) or approved for it (D18 as amended by D31).

**Excluded:** historical stacks (Django/OCI, Supabase, the rejected drafts) are out of scope ([CONFLICT_REGISTER.md](CONFLICT_REGISTER.md) CR-01, CR-02).

**Reference only:** the Django/PostgreSQL/Docker tree in this repository is a non-production functional reference and operator tooling only (D18.5). It MUST NOT run in production.

## 1. Architecture summary

```
Browser
  │  static HTML/CSS/JS (Bootstrap 5.3.3, vanilla JS, PDF.js 6.3.289)
  ▼
Cloudflare (DNS, CDN, WAF, TLS, HSTS) ── domain registered at Spaceship, NS → Cloudflare
  ├─ Cloudflare Pages project "finance-psu-guide"  → static pages (free requests; _routes.json includes only /api/*)
  ├─ Pages Functions /api/*  (Workers runtime)     → auth proxy, session claim, checkout, webhooks, PDF/thumbnail
  │                                                   streaming, owner CMS, cached public catalogue, analytics beacon
  │        │ SQL over HTTP as role psu_worker (EXECUTE on named app_private functions only)
  │        ▼
  │      Neon Postgres (AWS ap-southeast-1; branches production / phase9-development)
  │        ├─ Neon Auth (managed Better Auth; schema neon_auth)
  │        └─ Neon Data API (role authenticated; RPC-only; "grant public schema access" OFF)
  ├─ R2 private buckets: finance-psu-content (prefix prod), finance-psu-content-dev (prefix dev), backup bucket
  └─ help.financepsuguide.com (separate Pages project "finance-psu-help"; D40, not linked from production)
Browser ── Data API RPCs directly (Bearer JWT + x-psu-session) for protected student reads/writes
Razorpay ── Checkout (browser) + webhook → /api/razorpay/webhook
Brevo ── SMTP used by Neon Auth for verification/reset mail
Spaceship ── registrar; inbound e-mail forwarding (MX efwd) — undocumented by decision (CR-27)
GitHub ── private repo; Actions for preview deploy and (manual) backups
```

## 2. Providers

Each provider below records what it does, the data it handles, the secrets it needs (names only), where those live, how it fails, its caching rules, its security boundary and who owns it after handover.

### 2.1 Cloudflare DNS / CDN / WAF / TLS

- **Responsibility:** Authoritative DNS for `financepsuguide.com` (NS `davina`/`porter.ns.cloudflare.com`); TLS termination; HTTP→HTTPS 301; HSTS `max-age=2592000` (zone-level, verified 2026-10-15, CR-10); WAF; CDN for static assets.
- **Data handled:** Request metadata, IP addresses (Cloudflare logs).
- **Secrets:** API token for deploys (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) — GitHub `preview` environment and operator machine only.
- **Failure behaviour:** An outage makes the site unavailable; there is no alternate origin.
- **Caching rules:** See §5.
- **Security boundary:** Zone rate rules do not cover `*.pages.dev` hostnames. The Neon Data API endpoint is not behind the zone WAF (documented residual risk).
- **Ownership/handover:** A client-owned Cloudflare account (D30). Cloudflare Web Analytics auto-injection MUST be disabled by the owner (CR-31). The per-IP rule P-1 referenced by D22.1 is unverified in production.

### 2.2 Cloudflare Pages + Pages Functions (Workers runtime)

- **Responsibility:** Serves `serverless/public` (built by `npm run build`). It also runs `/api/*` functions, which do only secret-bearing or security-sensitive work, plus the approved cached-public-read exception (D18.2, D22.1). Ordinary protected reads go from the browser straight to the Data API.
- **Data handled:** Session cookies (proxied), the session nonce, order/payment identifiers, PDF bytes in transit, analytics beacons (when enabled).
- **Secrets (names; Pages project secrets):**
  - `NEON_WORKER_DATABASE_URL`, `D32_KEY_SECRET`, `D32_DEVICE_SECRET` — present in production;
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — absent in production;
  - `MSG91_AUTH_KEY` — absent.
- **Config vars** (`wrangler.toml` `[vars]`, production): `ALLOWED_ORIGINS="https://financepsuguide.com"`, `CMS_R2_PREFIX="prod"`, `ANALYTICS_COLLECTION="off"`, `RAZORPAY_ALLOW_LIVE="true"` (CR-40). `NEON_AUTH_BASE_URL` is server config. `SMS_PROVIDER` is deliberately absent.
- **Build-time public vars:** `PUBLIC_NEON_DATA_API_URL`, `PUBLIC_ANALYTICS_COLLECTION` (production unset/off), `PUBLIC_HELP_ORIGIN` (D40 branch; production unset).
- **Failure behaviour:**
  - Every protected function fails closed.
  - DB unavailable → 503 (claim, CMS, webhook; the webhook 503 lets Razorpay retry).
  - Limiter error → 503.
  - Upstream auth error → 502.
  - Payment secrets absent → 503 `PAYMENT_UNAVAILABLE`.
  - SMS absent → 503.
  - Quota exhaustion (Workers Free 100,000 requests/day, reset 00:00 UTC) → every `/api/*` fails until the reset; static pages keep working.
- **Caching rules:** See §5.
- **Security boundary:** Functions connect only as `psu_worker`, never as the DB owner (D31.3). R2 is reached only through the `CMS_BUCKET` binding.
- **Ownership/handover:** Client-owned account. Deploy procedure in §9.

### 2.3 Cloudflare R2 (private)

- **Responsibility:** Stores PDF bytes, thumbnails and backups. There are no file bytes in Postgres (D22).
- **Buckets:** `finance-psu-content` (production, prefix `prod`), `finance-psu-content-dev` (preview/cms-dev, prefix `dev`), and a separate backup bucket that is never bound to the runtime.
- **Object keys:** Server-generated and regex-guarded: `<prefix>/assets/<assetId>.pdf`, `<prefix>/assets/<assetId>/<objectId>.pdf`, `<prefix>/images/<imageId>.(jpg|png|webp)`. Keys are bound to row ids by CHECK constraints. The browser never supplies a path.
- **Secrets:** Runtime uses the binding (no keys). Backup jobs use `R2_BACKUP_*` / `R2_CONTENT_*` (GitHub `production-backup` environment).
- **Failure behaviour:** Object missing or R2 error → the PDF request fails (no fallback URL).
- **Caching rules:** PDFs are never cached (`private, no-store`). Thumbnails are `public, max-age=31536000, immutable` and only for images that are a published course's thumbnail.
- **Security boundary:** Buckets are not publicly readable. No presigned or public URL is ever issued (CR-04). Upload limits: PDF ≤ 15 MB, image ≤ 2 MB; type checked by content signature.
- **Ownership/handover:** Client-owned.

### 2.4 Neon (PostgreSQL, Neon Auth, Data API) — production database/auth provider (D31)

- **Responsibility:**
  - System of record for identity, content metadata, orders, entitlements, attempts and analytics aggregates.
  - Neon Auth handles credentials, verification, reset, Google OAuth and the phone OTP plugin (disabled).
  - Data API serves student RPCs.
- **Data handled:** Personal data — e-mail, name, username, optional demographics, orders, attempts, reviews, feedback. See [BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md) §7 for classification.
- **Secrets:**
  - `NEON_WORKER_DATABASE_URL` (psu_worker; Pages secret).
  - `NEON_MIGRATION_DATABASE_URL`, `NEON_API_KEY`, `NEON_PROJECT_ID` (operator only, git-ignored `.env.neon.*`).
  - Backup read-only role (`NEON_BACKUP_*`, GitHub `production-backup` environment).
  - Brevo SMTP credentials and the Google OAuth client secret live **only in the Neon Console** (D31.3).
- **Failure behaviour:**
  - Compute cold start is tolerated (cold-start acceptance passed on RC6.x).
  - Data API/DB unavailable → protected pages show errors, Worker functions return 503, and public catalogue reads fail (failures are never cached).
  - A Neon Auth schema change that breaks `claim_session` fails closed (D31.2).
- **Caching rules:** None at the DB layer. Data API responses are personalised and never edge-cached.
- **Security boundary:**
  - Exposed schema `public` holds only `profiles` (no table grants) and SECURITY INVOKER wrappers.
  - Business tables are in the non-exposed `cms` schema; SECURITY DEFINER functions are in non-exposed `app_private`, with pinned `search_path`.
  - RLS is enabled on every table. No direct table privileges exist for `anonymous`, `authenticated` or `psu_worker`.
- **Ownership/handover:** Client-owned Neon project. Migrations are applied only through `scripts/neon_prod.py` (§9).

### 2.5 Razorpay — payment provider

- **Responsibility:** Checkout UI (UPI, cards, net banking, wallets), order creation and the payment-captured webhook. It sends payment receipts (D10.7).
- **Data handled:** Order ids, payment ids, amount/currency. Card and bank data stay at Razorpay.
- **Secrets:** `RAZORPAY_KEY_ID` (public id, returned to the browser), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (Pages secrets; absent in production). A separate live webhook secret is required for live mode.
- **Failure behaviour:**
  - Secrets absent or key not allowed → 503, no order created.
  - Orders API failure or echo mismatch → order marked `failed`, 503.
  - Webhook DB error → 503 (Razorpay retries).
  - Invalid signature → 400 with no parsing.
  - An event other than `payment.captured` → 200 ignored.
- **Caching rules:** All checkout and webhook responses are `no-store`.
- **Security boundary:** Grants come only from the verified webhook (§6.5). The browser callback grants nothing.
- **Ownership/handover:** Client-owned account. Live activation is PENDING_EXTERNAL_ACCEPTANCE (WS-7).

### 2.6 Brevo — transactional e-mail (outbound)

- **Responsibility:** SMTP for Neon Auth verification and password-reset mail. An optional plain purchase-confirmation notice is allowed; it is never a receipt or invoice (D10.7, D31).
- **Data handled:** Recipient e-mail address and message content.
- **Secrets:** SMTP credentials, stored in the Neon Console only.
- **Failure behaviour:** Mail not delivered → the user cannot verify or reset. The D32 budget caps sending at 250 + 50 reset-only per day (Brevo Free) and per recipient at 3/h and 10/day; once capped, sending is refused with 429.
- **DNS:** DKIM `brevo1/brevo2._domainkey` present. SPF does not include Brevo. DMARC `p=none` (CR-28).
- **Ownership/handover:** Client-owned. Production delivery acceptance is outstanding (CR-50).

### 2.7 Spaceship — registrar and inbound e-mail forwarding

- **Responsibility:** Domain registration (NS → Cloudflare). Inbound mail forwarding for domain addresses — MX `mx1/mx2.efwd.spaceship.net`, SPF `include:spf.efwd.spaceship.net` — observed in DNS, not recorded by any decision (CR-27).
- **Data handled:** Inbound e-mail to domain addresses.
- **Secrets:** Account login only (client-held).
- **Failure behaviour:** Forwarding outage → inbound mail to domain addresses is lost or delayed. Site operation is unaffected.
- **Ownership/handover:** Client-owned. Role addresses and their destination are an OPEN_DECISION. Destinations MUST NOT be committed to the repo.

### 2.8 Thunderbolt (by Spaceship) — support chat (D40, PENDING_CLIENT_APPROVAL)

- **Responsibility:** Help-assistant chat widget. Runs only on `help.financepsuguide.com` (Pages project `finance-psu-help`, static only, no functions).
- **Data handled:** What the visitor types. The vendor sees IP, user agent and the help origin; no Finance PSU URL is passed (D40-6 observation; the provider's own terms are unconfirmed).
- **Secrets:** None in the repo; the widget is configured in the Thunderbolt dashboard.
- **Failure behaviour:** The help page shows "The help chat is not available right now" plus e-mail/WhatsApp fallback. The main site is unaffected.
- **Security boundary:**
  - The vendor script MUST NOT load on the main origin.
  - Help-site CSP: `default-src 'none'`; scripts only `self` + `www.thunderbolt.com`; `frame-ancestors` only the site origins.
  - The main site may only `frame-src` the help origin, after a click, in a sandboxed `no-referrer` iframe.
- **Ownership/handover:** A client-owned Thunderbolt account. Release preconditions are in [PRD.md](PRD.md) §4.18.

### 2.9 MSG91 — SMS OTP (D35, IMPLEMENTED_DISABLED)

- **Responsibility:** Delivers the Neon Auth phone OTP via the `send.otp` webhook → `/api/auth-webhooks/neon` (Ed25519 JWS verified).
- **Secrets:** `MSG91_AUTH_KEY`; vars `SMS_PROVIDER`, `MSG91_TEMPLATE_ID`, `MSG91_OTP_VAR`, `SMS_*`. All absent in production.
- **Failure behaviour:** Absent → phone UI hidden, webhook 503, fail-closed.
- **Activation:** The client registers DLT entity, sender and template (D35-5, D37-4).

### 2.10 Google OAuth

- **Responsibility:** "Continue with Google" through Neon Auth. Callback `<NEON_AUTH_BASE_URL>/callback/google`; scopes `openid email profile`; PKCE.
- **Secrets:** The client secret lives in the Neon Console only (client-owned Google Cloud project).
- **Failure behaviour:** Provider error → `/accounts/login/?error=google`. Local login is unaffected.

### 2.11 GitHub

- **Responsibility:** Private repository `finance_psu_guide`; Actions:
  - `serverless-preview.yml` — preview deploy only;
  - `neon-backup.yml`, `r2-content-backup.yml` — manual-only, cron disabled (CR-05);
  - two obsolete workflows (CR-16).
- **Secrets:** In GitHub environments (`preview`, `production-backup`). Never in the repo.
- **Ownership/handover:** Client-owned repository (D30). A private repo avoids the 60-day scheduled-workflow suspension that applies to public repos.

## 3. Environments

| Environment | Hosting | Database | R2 | Analytics collection | Deploy mechanism |
|---|---|---|---|---|---|
| local | `wrangler pages dev public --port 8788` (`http://localhost:8788`; Neon Auth trusts `localhost`, not `127.0.0.1`) | Neon `phase9-development`; SQL tests on throwaway local PostgreSQL 18 | dev bucket, or none | as configured | none |
| dev | — | Neon branch `phase9-development` | `finance-psu-content-dev` (`dev`) | on (`neon_dev.py d38-collection-on`) | `neon_dev.py migrate` (branch-guarded) |
| preview / cms-dev | Pages aliases `phase9-dev.finance-psu-guide.pages.dev` (CI) and `cms-dev.finance-psu-guide.pages.dev` (`scripts/deploy-cms-dev.sh`: guard → clean tree → tests → build → deploy) | `phase9-development` | dev bucket | on | CI preview / guarded script |
| production | `financepsuguide.com` (Pages `main` branch) | Neon branch `production` | `finance-psu-content` (`prod`) | **off** | operator procedure (§9; CR-06) |
| staging | not provisioned (CR-15) | — | — | — | — |

Configuration is environment-specific only:
- per-environment `wrangler.toml` sections;
- Pages secrets;
- build-time `PUBLIC_*` variables;
- git-ignored `.env.neon.*`.

Code MUST NOT branch on hostnames for security decisions, except the validated `ALLOWED_ORIGINS` / `PUBLIC_HELP_ORIGIN` rules.

## 4. Mandatory technical constraints

| # | Constraint | Enforcement |
|---|---|---|
| T-1 | No hard-coded secrets; no production secret committed | gitleaks gate before every commit; secrets only in Pages secrets, GitHub environments, Neon Console, or git-ignored operator env files |
| T-2 | Authenticated/private responses are `no-store` | `json()` default `private, no-store, max-age=0`; generated `_headers` for `/accounts/*`, `/dashboard/*`, `/admin/*`; PDF and checkout responses `private, no-store` |
| T-3 | Public cache-safe content is separated from personalised data | Only `cachedPublic` routes (§5) are edge-cached, and they contain no user data; personalised data comes from Data API RPCs or `no-store` functions |
| T-4 | Private R2 assets are never publicly exposed | No public bucket; no presign; bytes only via the authorised Worker stream; keys never returned to students |
| T-5 | Entitlement is checked before private resource access | `cms_can_read`, `cms_can_practice`, `cms_can_take_mock` inside SECURITY DEFINER functions, after the current-session check |
| T-6 | Payment grants only from a verified server-side event | §6.5 |
| T-7 | Support chat is isolated from the authenticated origin | §2.8 |
| T-8 | Environment-specific configuration only | §3 |
| T-9 | Every protected endpoint authorises server-side | Worker session proof + `cms_actor`/`require_current_session`; client gating is UX only |
| T-10 | Workers never connect as the DB owner | `psu_worker` role: NOLOGIN by migration, LOGIN set by the operator; EXECUTE-only |
| T-11 | Every mutating attempt operation locks the row before checking `submitted_at` / deadline | `cms_lock_my_attempt` (`FOR UPDATE`) first |
| T-12 | Formal mock keys never leave the server before rules open | §6.6 |
| T-13 | Schema changes only via numbered migration + rollback + SQL tests + production approval | §9 |

## 5. Caching rules

| Content | Cache-Control | Edge |
|---|---|---|
| Static pages | Pages default (`public, max-age=0, must-revalidate`) | CDN revalidates |
| `/accounts/*` | `no-store` + `Referrer-Policy: no-referrer` | not cached |
| `/dashboard/*`, `/admin/*` | `private, no-store` (`/admin/*` adds `X-Robots-Tag: noindex, nofollow`) | not cached |
| `/api/courses`, `/api/catalog`, `/api/mock-tests`, `/api/blog[/<slug>]`, `/api/announcements`, `/api/reviews` | `public, max-age=30, s-maxage=60`; `x-psu-cache: hit\|miss` | `caches.default`, keyed by origin + path (query string ignored — CR-46) |
| `/api/thumbs/<id>` | `public, max-age=31536000, immutable`; CSP `default-src 'none'` | cached |
| `/static/vendor/pdfjs-6.3.289/*` | `public, max-age=31536000, immutable` | cached |
| `/api/admin/*`, `/api/assets/*`, `/api/checkout/*`, `/api/session/*`, `/api/auth/*`, webhooks, analytics | `private, no-store` (or `no-store`) | `cf-cache-status: DYNAMIC` verified 2026-10-10 |

## 6. Security controls

### 6.1 Headers

`build-config.mjs` generates `_headers` and `config.js` at build time; neither is committed.

| Path | Control |
|---|---|
| `/*` | CSP `default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://cdn.jsdelivr.net; connect-src 'self' <Data API origin>; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` |
| `/*` | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()` |
| `/courses/detail/*`, `/mock-tests/detail/*` | Adds `https://checkout.razorpay.com` to `script-src` and `frame-src https://api.razorpay.com https://checkout.razorpay.com` |
| All pages | No inline scripts or styles (no `unsafe-inline`) |
| Zone | HSTS `max-age=2592000` (CR-10) |

### 6.2 Authentication proxy

`/api/auth/*` (D31.1):
- Path allow-list (others → 404; wrong method → 405).
- Origin check on non-GET requests.
- Request headers forwarded: `user-agent`, `authorization`, `referer`, `content-type`.
- Only `__Secure-neon-auth.*` cookies are forwarded.
- `Set-Cookie` is rewritten to first-party `Secure; SameSite=Lax`.
- Social sign-in only with `provider=google`.

### 6.3 CSRF

- Every cookie-bearing write requires `Origin == site origin` (403 `INVALID_ORIGIN`). Non-DELETE writes require a Content-Type (415).
- The Razorpay webhook relies on HMAC only. The Neon webhook relies on Ed25519 JWS (timestamp ±5 min).

### 6.4 Session (D31.2)

- `POST /api/session/claim` issues `profiles.active_session_nonce` for the newest unexpired `neon_auth.session` only.
- The browser keeps:
  - the nonce in `localStorage["psu.session"]`;
  - the Data API JWT in `sessionStorage["psu.jwt"]`, per tab.
- Every protected RPC and owner function compares the `x-psu-session` header with the nonce.
- On mismatch: PSU01 → 409 → `/accounts/login/?error=session_conflict`.

### 6.5 Payment integrity

Webhook processing:
1. Raw-body HMAC-SHA256 with `RAZORPAY_WEBHOOK_SECRET`, compared in constant time.
2. `event === "payment.captured"`; otherwise 200 ignored.
3. `payload.payment.entity.status === "captured"`; otherwise 400.
4. One call to `app_private.cms_payment_captured`, which in one transaction:
   - takes `FOR UPDATE` on the order by `razorpay_order_id`;
   - checks amount and currency equality;
   - treats a duplicate as a no-op;
   - records a conflict as a `payment_anomalies` row;
   - grants or renews exactly once.

Backstops: unique `razorpay_order_id`, `razorpay_payment_id`, `entitlements.order_id`, `mock_entitlements.order_id`; an orders immutability trigger.

The database function trusts the Worker for steps 1–3, so those checks MUST stay in `lib/razorpay-webhook.js` and its tests.

### 6.6 Content protection

- Worker-streamed PDF bytes; no download control; text layer disabled or copy unbound.
- D15 printing is allowed in production. D43 no-print is PLANNED (CR-20).
- This is deterrence, not DRM.

### 6.7 Rate limits

| Limiter | Limit |
|---|---|
| D32 (auth) | See [PRD.md](PRD.md) §4.2 |
| Order creation | 10 per user per hour |
| Feedback | 5/h, 20/day |
| Reviews | 1 change per minute |
| Analytics | 500 events/session/day, 300,000/day |
| SMS | 60 s resend, 5/h, 10/day |
| Neon Auth | Neon's own sign-in limit applies (measured ~5 per ~10 s; HTTP 429 is inconclusive in tests) |

### 6.8 Secrets in logs

Logs carry outcome and status only — never OTP codes, phone numbers, tokens or webhook bodies.

## 7. Supported browsers, widths, accessibility

- **Browsers:** No vendor/version matrix is recorded in any source. Canonical minimum: current and previous major versions of Chrome, Edge, Firefox and Safari (desktop and mobile), as required by Bootstrap 5.3.3 and PDF.js 6.3.289 (ES2020+, `fetch`, IndexedDB). Formal confirmation of this matrix is an owner decision; until confirmed it is the engineering test target.
- **Responsive widths:** 360–1920 px (REQ-WEB-06 acceptance); verified checkpoints 375/390 px and 1440 px. Breakpoints are in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §10.
- **Accessibility scope:** No WCAG conformance level is contractually set. The implemented baseline is:
  - skip link;
  - visible `:focus-visible` outlines;
  - labelled form fields;
  - landmarks;
  - `prefers-reduced-motion` honoured;
  - help launcher/dialog keyboard-operable (branch);
  - text contrast meeting WCAG AA.

  Raising the target to WCAG 2.2 AA formally is an owner decision ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §14).

## 8. Performance and capacity

- **Assumptions:**
  - Pages are static and free.
  - Each `/api/*` call is one Worker request.
  - Each PDF open is one Worker request.
  - A sign-in journey costs several Worker requests (measured in `serverless/QUOTA.md`).
- **Binding quota:** Workers Free, 100,000 requests/day per account (reset 00:00 UTC). QUOTA.md profiles at that quota: ~20k light / ~6.6k moderate / ~2.5k heavy students per day.
- **Baseline measured (cms-dev, 5 VUs, 2026-10-06):**
  - 0 × 401/409/5xx;
  - sign-in p50/p95 756/942 ms;
  - PDF open 347/523 ms;
  - catalogue 155/267 ms.
- **Capacity target (D27):** 4,000–5,000 concurrently-online users. Status PENDING_CLIENT_APPROVAL: the production-like load test needs Workers Paid confirmed by the owner (CR-07). There is no claim of 5,000 simultaneous dynamic writes and no numeric latency/error thresholds (D7).

## 9. Deployment, migrations, rollback

**Production procedure** (operator; canonical until CR-06 is decided):

1. Use a clean release worktree at the tagged SHA.
2. Take an encrypted production backup (`pg_dump --format=custom --no-owner --no-acl` → AES-256/PBKDF2). Then run a restore-to-copy rehearsal: the wrong passphrase must be refused and the tables must be identical.
3. Run `scripts/neon_prod.py --production plan`, then `migrate --backup-manifest <manifest>` with the typed confirmation `APPLY n TO <project>`. Then verify the ledger (`psu_meta.applied_migrations` digest = file digest) and refresh the Data API schema.
4. Post-migration verify against the release reference: tables, functions, policies, grants, RLS on all tables.
5. Build: `npm test` plus `npm run build` with the production Data API URL and collection OFF. Do a dry run, then `npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash <sha>`.
6. Run the public smoke, the operator signed-in check, the row-count diff and the cache check. Commit the redacted evidence.

**Migration rules**
- Files are numbered `NNNN_name.sql`, each with `.down.sql` in `db/rollback/` and SQL tests in `db/tests/`.
- `neon_prod.py` requires the ledger to be an exact in-order prefix of the files.
- Production approval is recorded as a decision (CR-43).
- Activation SQL (`db/activation/*`) is applied only as its own approved release.

**Rollback**
- **Code:** Pages instant rollback to the recorded previous deployment (current target `e53f4249`; verify against the Cloudflare dashboard before relying on it).
- **Database:** roll forward through a new migration. `.down.sql` is used only where the rollback file states it is data-safe. A restore from backup is disaster recovery only.
- Every production feature MUST name its rollback in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## 10. Backup and restore

- **Design (D26 read through D31):**
  - Nightly `pg_dump` with a read-only role over the direct connection string, client major version ≥ server.
  - AES-256-CBC/PBKDF2 encryption to the dedicated R2 backup bucket (write-only token); plaintext deleted; non-zero exit on failure.
  - Weekly copy of R2 content.
  - Restore rehearsal before handover, then monthly (row counts plus a sample entitlement/attempt query).
- **Current status:** IMPLEMENTED_DISABLED — workflows are manual-only (CR-05). Production backups are taken by the operator before each migration release (RC6.2, RC7).
- **Restore target:** A disposable local PostgreSQL or a Neon branch (CR-17).

## 11. Logging and monitoring

- **Sources:** Cloudflare Pages/Workers logs and analytics; Neon console metrics; the owner Analytics tab (existing-data KPIs). Workers usage can be read with `scripts/usage_day.py` (read-only GraphQL).
- **Alerts:** None are configured (CR-14). Before handover, the client's accounts MUST receive Cloudflare Workers usage notifications and Neon usage notifications (D30).
- **Incident runbook:** `tasks/reviews/incident-runbook-and-recovery-objectives.md`.

## 12. Dependency approval rules

- **Approved stack (D18/D31):**
  - Cloudflare (DNS/CDN/WAF/Pages/Workers/R2);
  - Neon (Auth, Postgres, Data API, RLS);
  - Razorpay, Brevo, GitHub Actions;
  - Spaceship as registrar.
- **Plus:**
  - Bootstrap 5.3.3 (jsDelivr with SRI; self-hosting planned in WS-6);
  - PDF.js 6.3.289 (self-hosted).
- **Dev dependencies only:** `vitest` 5.0.2, `wrangler` 4.141.0. There are no runtime npm dependencies.
- **Any new runtime dependency, CDN, SaaS, vendor script or paid plan** requires explicit client approval recorded as a decision. Thunderbolt (D40) and MSG91 (D35) are vendors whose activation is client-gated. Workers Paid is a cost decision (CR-07).
- **Version upgrades** of approved dependencies are engineering changes, gated by the full test suite and a cms-dev hosted check. Pinned versions and SRI hashes MUST be updated together.
