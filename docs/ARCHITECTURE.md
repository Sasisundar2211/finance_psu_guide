# ARCHITECTURE.md — Finance PSU Learning Platform

> **Current contract and deployment state (9 November 2026):** [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md) takes precedence over historical Django/Supabase/runtime examples and stale availability statements below. It distinguishes actual production from unaccepted release candidates, the score-tracking cancellation, the new current-page printing permission, and provider/backup/approval gaps. See [HANDOVER-ACCEPTANCE.md](HANDOVER-ACCEPTANCE.md) for requirement-by-requirement evidence.


> **Client scope amendment — 9 November 2026:** Score tracking is cancelled permanently. Student score history, progress dashboards, performance analytics, historical marks reports, improvement charts and score-tracking API/roadmap commitments are withdrawn. Automatic mock-test scoring is not advertised as available. Historical implementation descriptions below are not current or future product commitments. Retain existing student records and protected legacy data/functions pending separately approved database retirement; preserve payments, entitlements, security audits and reconciliation. See DECISIONS.md, “Score tracking cancellation”.


Source of truth for the stack: `technical_stack_specification.pdf` (client-approved). See DECISIONS.md for why two other stack drafts found in the same Drive were not used.

> **Phase 9 Architecture Amendment (DECISIONS.md D18–D30).** The production architecture is now **§6** below: Cloudflare Pages + Supabase (Auth/Postgres/RLS) + Cloudflare Workers (secret-bearing operations only) + Cloudflare R2, with no VPS, OCI or self-hosted runtime. **§1–§5 describe the superseded OCI/Django runtime.** They are kept as history and as the description of the functional reference implementation on `main`. Their behavior guarantees (entitlement, payment sequence, lock-first attempts, one-GET PDF loading, single session) carry forward into §6; their mechanisms do not.

## 1. System Diagram — *[Superseded by D18; see §6.1]*

```
                              ┌───────────────────────────────┐
                              │   Cloudflare (Free Tier)       │
                              │   DNS proxy (orange cloud),    │
                              │   WAF, edge cache, TLS edge     │
                              └───────────────┬─────────────────┘
                                              │ HTTPS (Full/Strict — DECISIONS.md D5)
                                              ▼
                       ┌───────────────────────────────────────┐
                       │  Oracle Cloud (OCI) "Always Free" VM   │
                       │  Ubuntu, 2 vCPU / 12 GB RAM, 24/7       │
                       │                                          │
                       │  ┌────────────────────────────────────┐ │
                       │  │ Docker Compose                       │ │
                       │  │                                       │ │
                       │  │ ┌──────────┐   ┌───────────────────┐│ │
                       │  │ │  Nginx*  │──▶│  Gunicorn + Django  ││ │
                       │  │ │ (reverse │   │  5.2 LTS (Python    ││ │
                       │  │ │  proxy)  │   │  3.12) — app logic:  ││ │
                       │  │ └──────────┘   │  auth, entitlement,  ││ │
                       │  │                 │  checkout, mock-test ││ │
                       │  │                 │  engine, admin       ││ │
                       │  │                 └──────────┬──────────┘│ │
                       │  │                            │            │ │
                       │  │                            ▼            │ │
                       │  │                 ┌───────────────────┐  │ │
                       │  │                 │ PostgreSQL 18      │  │ │
                       │  │                 │ (Alpine container)  │  │ │
                       │  │                 │ 1GB shared buffer    │  │ │
                       │  │                 └───────────────────┘  │ │
                       │  └────────────────────────────────────┘ │
                       └───────────────────┬───────────────────────┘
                                            │
                         ┌──────────────────┼───────────────────────┐
                         ▼ S3 API           ▼ HTTPS                  ▼ SMTP
              ┌────────────────────┐ ┌──────────────────┐  ┌──────────────────┐
              │ Cloudflare R2       │ │ Razorpay          │  │ Brevo SMTP        │
              │ - Course PDFs       │ │ - UPI/Card/NetB/  │  │ - Verification,   │
              │ - Encrypted DB      │ │   Wallet checkout │  │   password reset  │
              │   backup snapshots  │ │ - Signed webhooks │  │ - Purchase confirm│
              │   (off-host copy,   │ │ - Owns payment/   │  │   (NOT a receipt) │
              │   not live data)    │ │   gateway receipts│  │   (300/day free)  │
              └────────────────────┘ └──────────────────┘  └──────────────────┘
```
**Backup path (not shown as a direct arrow above — it originates *inside* the OCI VM, not from an external service):** nightly at 00:00 UTC, GitHub Actions SSHes into the OCI VM and runs exactly `docker compose -f docker-compose.prod.yml run --rm backup backup`. That one command starts a dedicated `backup` Compose service — attached only to the VM's internal Docker network, publishing no ports of its own — which does the entire job itself: `pg_dump` over the internal network → AES-256/PBKDF2 encrypt → upload to R2 (using R2 credentials the container reads from the host's own `.env`, never from GitHub) → remove plaintext/intermediate files. GitHub Actions holds only SSH credentials; it never sees `DB_*`, `R2_*`, or `BACKUP_AES_PASSPHRASE`. Postgres's `5432` port is never exposed to the VM's public network interface or the internet — neither `db` nor `backup` publish it; the only way either is reached is from another container on the same internal Compose network. See DEPLOYMENT.md §5 for the full design and the restore procedure using the same container.
`*` Nginx in front of Gunicorn is a resolved default, not left open — the approved stack doc doesn't name an origin web server, but the same Cloudflare-Full(Strict)+Nginx topology appears independently in a second architecture exploration for the same 10,000-user target (see DECISIONS.md D5).

## 2. Component Responsibilities — *[Superseded by D18; see §6.2]*

| Component | Responsibility | Source |
|---|---|---|
| Cloudflare (DNS/WAF/CDN) | TLS at the edge, DDoS/WAF, caches public pages (`s-maxage`), fronts the domain | Tech stack doc |
| Nginx | TLS to origin, request buffering, static file serving, proxy to Gunicorn | Resolved default (DECISIONS.md D5) |
| Gunicorn + Django 5.2 | All server-side logic: auth, entitlement checks, payment verification, mock-test engine, admin CRUD | Tech stack doc |
| django-allauth | Signup, login, email verification, password reset, **and** (client-approved post-freeze, REQ-ACC-04) Google social login via `allauth.socialaccount` + the Google provider — server-rendered OAuth2, no SPA/custom flow | Tech stack doc; Google provider is DECISIONS.md D14 |
| PostgreSQL 18 | System of record: users, courses, enrollments, questions, attempts, orders | Tech stack doc |
| Cloudflare R2 | Object storage for course PDFs and encrypted nightly DB backups; served via time-limited presigned URLs, zero egress cost | Tech stack doc |
| Mozilla PDF.js + boto3 | In-browser PDF rendering to `<canvas>` (no native download UI); Django mints a 60-second presigned URL per view | Tech stack doc |
| Razorpay Python SDK | Checkout UI/redirect; Django verifies HMAC-SHA256 webhook signature server-side before granting access | Tech stack doc, REQ-PAY-02 |
| Brevo SMTP | Finance-PSU transactional email only: signup **email verification**, password reset/update, optional plain purchase-confirmation notice. **Not** a payment/tax receipt — see SECURITY.md §7 | Tech stack doc (mechanism: allauth email confirmations); mandatory-verification and receipt-scope specifics are engineering decisions, not stack-doc-mandated wording — see DECISIONS.md D11.6 |
| `backup` (Compose service) | Dedicated container, internal-network-only, no published ports: `pg_dump` over the Compose network → AES-256/PBKDF2 encrypt → upload to R2 → cleanup. Invoked by `docker compose -f docker-compose.prod.yml run --rm backup backup` | Client-frozen backup mechanism, redesigned in D10/D11 |
| GitHub Actions | Nightly cron: SSHes into the OCI VM and runs exactly `docker compose -f docker-compose.prod.yml run --rm backup backup` — holds only SSH credentials, never touches Postgres/R2/secrets directly itself | Tech stack doc (trigger schedule) + client-frozen backup mechanism, redesigned in D10/D11 |

## 3. Key Flows — *[Mechanisms superseded by D18–D24; behavior guarantees carried into §6.3]*

### 3.1 Public browsing (unauthenticated)
Cloudflare edge cache serves homepage/blog/course-catalog HTML directly where possible; cache miss falls through to Nginx → Gunicorn → Django (reads from Postgres). No session state involved (REQ-WEB-01–05).

### 3.2 Signup/Login + single active session (REQ-ACC-01, REQ-ACC-02, REQ-ACC-03 — REQUIREMENTS.md §7 item 2, client-frozen)
1. `django-allauth` handles credential validation and Django's own DB-backed session framework issues a session.
2. On each successful login, the app writes the new session's key into `UserProfile.active_session_key` (see DATA_MODEL.md), overwriting whatever was there — there is no separate session table to reconcile.
3. A request-level middleware compares the request's session key against `request.user.userprofile.active_session_key`. On a mismatch (i.e. this session has been superseded by a newer login elsewhere), the middleware immediately:
   - calls `request.session.flush()`,
   - calls Django's `logout()`,
   - and returns a redirect to `/accounts/login/?error=session_conflict` — allauth's mounted login route (`path("accounts/", include("allauth.urls"))`, API.md §1); no separate `/login/` route exists (route corrected this pass, DECISIONS.md D17).
   *No Redis/Valkey is present in the approved stack, so this is implemented directly against PostgreSQL rather than an in-memory session store — this trades a small amount of per-request DB overhead for staying within the approved, zero-cost stack.*

### 3.2a Google Login (REQ-ACC-04 — client-approved post-freeze scope addition, DECISIONS.md D14) — corrected this pass (Codex MEDIUM findings 1–2)
Additive to 3.2 above, not a replacement — the local credential flow is unchanged.

**Route contract:** allauth's URLs are mounted via `path("accounts/", include("allauth.urls"))` in the project URLconf — this single include is what serves local login/signup/password-reset **and** the Google initiation/callback routes below; it is not optional wiring left implicit. With `SOCIALACCOUNT_LOGIN_ON_GET = False` (SECURITY.md §3), a plain `GET /accounts/google/login/` does **not** by itself start the OAuth handshake — initiation requires a `POST` to that same URL. "Continue with Google" is rendered as a CSRF-protected POST form/button (`{% provider_login_url 'google' process='login' %}` inside a `{% csrf_token %}` form), not a plain link — this is standard allauth template usage, not a custom view.

1. Student submits the "Continue with Google" POST form → allauth's standard `socialaccount` view initiates the redirect to Google's OAuth2 consent screen (server-rendered redirect, no client-side SDK/JS token flow), requesting identity-only scopes (`profile`, `email`) with PKCE (`OAUTH_PKCE_ENABLED = True`).
2. Google redirects back to allauth's callback view (`/accounts/google/login/callback/` — API.md §1, DEPLOYMENT.md §3/§4) with an authorization code; allauth exchanges it server-side for an ID token/profile, online access only (no `access_type=offline`, no refresh token requested or stored — `SOCIALACCOUNT_STORE_TOKENS = False`).
3. allauth reads the Google-asserted email and its verification flag from the ID token. Email-authentication trust is **Google-provider-scoped**, not a global setting — `SOCIALACCOUNT_PROVIDERS["google"]["EMAIL_AUTHENTICATION"] = True`, not a project-wide `SOCIALACCOUNT_EMAIL_AUTHENTICATION = True` (SECURITY.md §3) — since only Google is an approved provider today.
   - **Google-verified email matches an existing `User.email`:** authenticate into that existing `User` — never create a duplicate account, and no new `SocialAccount` connection row is left permanently attached to that `User` from this match (`SOCIALACCOUNT_EMAIL_AUTHENTICATION_AUTO_CONNECT = False` — DECISIONS.md D14 finding 4, Case A). This uses allauth's own Google-scoped verified-email matching, not a bespoke lookup (SECURITY.md §3 for the exact settings and their effect).
   - **No existing match:** stock allauth social-signup behavior applies (`SOCIALACCOUNT_AUTO_SIGNUP` default) — a new stock `User` is created (no custom `AUTH_USER_MODEL`, no custom adapter), with a `SocialAccount` row recording the Google identity as part of that signup (DECISIONS.md D14 finding 4, Case B); `UserProfile` is created the same way a local signup creates one.
   - **Google-asserted email not verified by Google itself:** the important guarantee is narrower and account-takeover-focused — an unverified provider email **must never authenticate or link to an existing Finance PSU account** via email matching (§3.6 below). It does not promise that stock allauth can never create any pending row for an unmatched, unverified social identity; no custom `SocialAccountAdapter` is added solely to forbid that, since it isn't the risk this control exists to close. If verification is required before the resulting account gets authenticated access, the student must complete that verification the same way any unverified signup would (REQ-ACC-01).
4. Same as any other login (step 2 of §3.2 above): the new session's key is written to `UserProfile.active_session_key`, and the existing single-active-session middleware applies identically — a Google login on a second device invalidates a first session exactly the way a local-credential login does. No separate session-handling path exists for Google.
5. **Google's own account/session state is never treated as Finance PSU's system of record.** Postgres remains authoritative for the `User`/`UserProfile`/entitlement rows exactly as before; Google is consulted only at the moment of authentication to assert "this verified email belongs to whoever is signing in right now."

### 3.6 Google Login failure/cancel behavior (REQ-ACC-04)
- **User cancels at Google's consent screen:** returned safely to the login page — no local authentication occurs, and no session is established for the browser initiating the attempt.
- **Google returns a provider error (5xx, malformed response, etc.):** no local authentication occurs; the student lands back on login with a generic error, local login remains fully usable.
- **Invalid/tampered OAuth `state` or callback parameters:** rejected by allauth's own CSRF/state validation — never silently accepted.
- **Unverified Google-asserted email:** never authenticates or links to an **existing** Finance PSU account via email matching (§3.2a step 3 above) — the account-takeover-relevant guarantee this control exists for.
- **Missing/invalid `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` at request time:** treated as a configuration error (fails closed, logged) — never an insecure fallback (e.g. never falls back to "authenticate anyway").
- A failure anywhere in this flow never breaks or disables local username/password login — the two paths are independent at the view level.

### 3.3 Enrollment & payment (REQ-PAY-01–03) — corrected in D10 and D11.1, see DECISIONS.md D11.1
1. Student selects a course + validity plan → `Enroll Now`.
2. If not logged in → Login/Signup (gated by email verification, REQ-ACC-01) → return to checkout (workflow doc §5).
3. Backend looks up the pricing plan server-side, creates a Razorpay order, and **creates the local `Order` row immediately — before checkout even opens** — with `razorpay_order_id` set, `amount_paise`/`currency` captured from the plan, `status="created"`. This is what the webhook will look up by later (step 5); it cannot look up by `razorpay_payment_id`, since that field is still `NULL` at this point.
4. Razorpay hosted checkout collects UPI/card/net-banking/wallet payment.
5. **Access is granted only from the server-side webhook handler, and only for the exact right event and status, checked in that order.** It verifies the HMAC-SHA256 signature against the *raw* body first (invalid → stop, no parsing); parses the payload and reads **only the `event` field** next — any event other than `payment.captured` is ignored (200, no grant) **without inspecting `status` at all**, since a `payment.authorized` webhook can be delivered while the payment's status already reads `"captured"` and status alone is never a safe signal (DECISIONS.md D11.1); only for a `payment.captured` event does it then read `payment.entity.status` and require `"captured"`, look up the local `Order` by `razorpay_order_id`, lock the row (`select_for_update()` inside `transaction.atomic()`), and validate amount/currency against the `Order`'s own immutable values — never from the client-side "payment success" callback alone (REQ-PAY-02, API.md §2 for the full canonical sequence).
6. On a verified webhook (first delivery only — duplicates and conflicting-payment-id deliveries are handled idempotently, API.md §2), an `Enrollment` or `MockTestEnrollment` row is created — exactly once per `Order`, enforced by a `unique(order)` DB constraint — mapping student → course/mock-test → validity window; it appears immediately in the dashboard (REQ-PAY-03).

### 3.4 Protected PDF viewing (REQ-COURSE-02, REQ-COURSE-03) — loading model corrected this pass, see DECISIONS.md D11.4
1. Student opens a chapter inside a purchased book.
2. Django checks entitlement (does this student have an active `Enrollment` covering this course, unexpired?).
3. If entitled, Django mints a 60-second presigned R2 URL for that PDF object.
4. **Browser immediately performs one complete GET of the PDF directly from R2** while the URL is valid, and hands the resulting bytes to PDF.js in one shot (`pdfjsLib.getDocument({ data })`) — not a series of `Range` requests spread across the reading session (API.md §3 for the full corrected flow, including the one-retry-with-a-fresh-URL behavior on a failed initial fetch).
5. From then on, PDF.js renders pages to `<canvas>` from the **in-memory** document — no further R2 requests, no `<a download>`, no native PDF viewer chrome.
6. **Corrected wording (D11.4):** the 60-second expiry bounds the initial fetch, not "the viewing session" — anyone holding the URL can use it until it expires, same as any presigned URL; the short lifetime limits that exposure window, it doesn't create a notion of a URL that "stops working once viewing starts." Because the document is already fully loaded in memory by then, expiry doesn't interrupt an in-progress read. Re-opening the chapter later repeats the whole entitlement-check-plus-fresh-URL sequence from step 2.
7. **Every successful step 3 also upserts `UserChapterProgress`** (`is_completed=True` on first access, `last_accessed_at=now()` on every access — DATA_MODEL.md). This is what REQ-DASH-01's "completed topic count" and "recently accessed course" are both computed from; no second tracking mechanism was introduced. **"Recently accessed course" is further restricted to courses with a currently active `Enrollment`** (DECISIONS.md D11.5) — an expired course's access history never surfaces as "recently accessed."

### 3.5 Mock test access & attempt (REQ-MOCK-01, REQ-MOCK-04, REQ-MOCK-05) — access rule, deadline enforcement, and row-locking corrected this pass, see DECISIONS.md D10, D11.2
1. Every mock-test route (start/autosave/submit) first calls the single `can_access_mock_test(user, mock_test)` helper (API.md §4) — true via a standalone `MockTestEnrollment`, **or** via an active course `Enrollment` where the test is linked through `CourseMockTest` (REQ-MOCK-05 — a purchased course can include formal Mock Tests, not just standalone-purchasable ones). No view re-implements this check independently.
2. Student starts an accessible mock test → server creates an `Attempt` row (`started_at`, `time_limit_minutes`), from which the server computes `deadline = started_at + time_limit_minutes` at request time — never stored as its own column, never supplied by the client.
3. **Every mutating call — autosave or submit — first locks the `Attempt` row** (`select_for_update()` inside `transaction.atomic()`, API.md §5) **before** checking `submitted_at`, computing the deadline, or writing anything. This is what makes the deadline/idempotency guarantees hold under two near-simultaneous requests, not just the common single-request case — corrected this pass, since the design previously described these checks without a shared lock. Before the deadline (and while holding the lock): the answer is saved normally. At or after the deadline: the answer is rejected and the attempt is auto-finalized right there (lazy, on whichever request first *acquires the lock* past the deadline — no background worker). A manipulated client clock has no effect, since the request never supplies a timestamp the deadline check relies on.
4. On manual submit (or the lazy auto-finalize above), server scores the attempt — still holding the same row lock — against the question bank's correct answers, using only answers already persisted before the deadline, and stores the result. Submitting twice is idempotent: the second call, once it acquires the lock, finds `submitted_at` already set and returns the identical stored score rather than rescoring — this holds even for two genuinely simultaneous submit calls, since only one can hold the lock at a time.

## 4. Deployment Topology & Data Persistence — *[Superseded by D18/D26; see §6.4]*

Single OCI VM running Docker Compose with three application-layer services — `proxy` (Nginx), `web` (Django/Gunicorn), and `db` (Postgres).

**Live application data — every Postgres table (users, courses, enrollments, orders, questions, attempts) — is stored on a persistent Docker named volume attached to the OCI VM itself.** That volume, not R2, is the authoritative, hot copy of the data. Course PDFs live in Cloudflare R2 as object storage (never transactional data). Cloudflare R2 additionally holds the **off-host, encrypted, daily backup snapshots** of the Postgres volume (DEPLOYMENT.md §5) — those are disaster-recovery copies, not the live data source.

This means the VM is not freely disposable in the way a stateless web server would be: redeploying application *code* is safe and routine (DEPLOYMENT.md §6, doesn't touch the volume), but replacing the VM itself requires restoring the Postgres volume from the latest R2 backup snapshot (DEPLOYMENT.md §5 restore runbook) — losing the volume without a recent snapshot loses data back to the last nightly backup. See DEPLOYMENT.md for the full provisioning and backup sequence.

**Long-term maintainability (client-approved post-freeze principle, DECISIONS.md D16):** this topology is intentionally a conventional, portable Django/PostgreSQL/Docker Compose design with no vendor-specific application architecture. Finance PSU must not depend on an optional server-management panel (e.g. Dokploy/Coolify/1Panel) to function — such tooling, if ever adopted, is operational convenience layered on top of this topology, never a load-bearing part of it.

## 5. Operational Verification & Go-Live Checks — *[Superseded for the new architecture by §6.5 (D27/D26/D30)]*

The architecture is defined and frozen (DECISIONS.md D1–D12) — nothing below is an open design question. These are operational verification tasks that remain to be *executed*, not decisions that remain to be *made*.

- **A. Capacity** — the architecture (single 2 vCPU/12 GB free-tier VM running Django/Gunicorn, with Cloudflare absorbing cached catalog/browsing traffic at the edge) is defined; actual capacity at the 10,000-user target remains to be *measured* by the simulated load test REQ-OPS-04 requires (post-handover, per REQUIREMENTS.md §7 item 6) before scale launch. No numeric capacity target is asserted here — per the invoice, capacity is something the load test *verifies*, not something guaranteed up front (see DECISIONS.md D7 for a retracted earlier attempt at inventing specific numbers).
- **B. Backup restore** — the procedure is fully defined and documented (`backup`/`restore` subcommands on the same container, DEPLOYMENT.md §5); what remains is a pre-handover *rehearsal* — actually running it once and confirming it produces a working database — per SECURITY.md §10 checklist. Documenting the steps isn't the same as having proven they work.

## 6. Phase 9 Production Architecture (DECISIONS.md D18–D30) — authoritative

> **D31 (2026-09-26):** Supabase in this section is replaced by Neon (Neon Auth, Neon Data API, Neon Postgres), with a same-origin auth proxy (D31.1) and a Worker-issued session nonce (D31.2). Read every Supabase mechanism here through the substitution table in DECISIONS.md D31. Requirements and guarantees are unchanged.

This section is the authoritative production architecture. §1–§4 above describe the superseded OCI/Django runtime. They are kept as history and as the description of the **functional reference implementation** on `main`, which remains the parity oracle until the Phase 9J gate.

### 6.1 System diagram

```
 Browser (static HTML + Bootstrap + vanilla JS; supabase-js; PDF.js; IndexedDB)
   │
   │ HTTPS
   ▼
 Cloudflare edge (DNS, CDN, WAF, TLS) ── domain registered at Spaceship, nameservers → Cloudflare
   │
   ├──► Cloudflare Pages (Free) ........ static public pages (built at deploy time), page shells, JS/CSS
   │
   ├──► Cloudflare Workers (Free) ...... /api/checkout/create-order   (holds RAZORPAY_KEY_SECRET)
   │                                      /api/razorpay/webhook        (holds RAZORPAY_WEBHOOK_SECRET)
   │                                      [R2 URL signing — only if the D24 spike selects the Worker]
   │                    │ service-only database functions (HTTPS)       │ HTTPS
   │                    ▼                                                ▼
   ├──► Supabase (Free) ─ Auth (email+password, Google, "Confirm email") Razorpay
   │     PostgREST/RPC under RLS · Postgres (system of record) · Vault (only if the D24 spike selects it)
   │     Custom SMTP → Brevo (verification / password reset)
   │
   └──► Cloudflare R2 (private) ........ chapter PDFs · previous-papers/ · practice & mock payloads
                                          (no answer keys for formal mocks) · archival attempt detail (D28)
         ▲                                separate private backup bucket (D26)
         │ one complete presigned GET (≈60 s), after authorization (D24)

 GitHub Actions (client-owned, least-privilege): nightly encrypted pg_dump → R2 backup bucket; CI deploys
```

No VPS, no OCI, no Docker production stack, no SSH, no Redis/Celery/queues, and no Supabase Realtime dependency (D18.1).

### 6.2 Component responsibilities

| Component | Responsibility | Decision |
|---|---|---|
| Cloudflare DNS/CDN/WAF/TLS | Edge TLS, WAF, caching of static public output only | D18 |
| Cloudflare Pages | Static public catalog/blog pages (built at deploy time from published rows), student page shells, assets. Never serves personalized HTML. | D18, D22 |
| Supabase Auth | Email+password signup/login, mandatory email confirmation, password recovery, Google OAuth (Supabase callback), JWTs carrying `session_id` | D19, D20 |
| Supabase Postgres + RLS | System of record: profiles, catalog metadata, entitlements, orders, attempts/scores, progress, previous-paper metadata. RLS on every user-sensitive table; `SECURITY DEFINER` functions for state changes | D18, D20 |
| Cloudflare Workers | Only secret-bearing or security-sensitive operations: Razorpay order creation, Razorpay webhook, R2 signing if chosen. Never ordinary reads. | D18.2, D24 |
| Cloudflare R2 | Private object storage for bytes only: PDFs, previous papers, practice/mock payloads, attempt archives, backups | D22, D26, D28, D29 |
| Brevo | Supabase Auth custom SMTP: verification and password reset; optional plain purchase notice (never a receipt, SECURITY.md §7) | D19 |
| Razorpay | Hosted checkout; signed webhooks; owns receipts | unchanged |
| GitHub Actions | Nightly backup (read-only export role, R2 backup-bucket write token); CI deploys (Pages/Workers automatic; database migrations need manual approval) | D18.3, D26 |
| Admin workflow | Operator-only local Django Admin during migration; final client-operable approach decided before handover | D25 |

### 6.3 Key flows (same behavior guarantees as §3, new mechanism)

- **Public browsing:** static pages from Pages/CDN. Zero Supabase calls.
- **Signup/login (REQ-ACC-01/04, D19):** Supabase Auth with email as the identifier, mandatory confirmation and Google via Supabase's provider. Username is stored on `profiles` as display identity only.
- **Single active session (REQ-ACC-02/03, D20):**
  1. After login, `claim_session()` stores the JWT `session_id` as `profiles.active_session_id`. Only a session newer than the current one can claim.
  2. `app.is_current_session()` is enforced in RLS and at the start of every protected function.
  3. A stale session gets `PSU01`; the client clears its local session and goes to `/accounts/login/?error=session_conflict` (D17).
  4. Refresh tokens of other sessions are revoked as defense in depth.
- **Enrollment and payment (REQ-PAY-01…03):**
  1. Browser → Worker `create-order`. The Worker verifies the JWT and current session, the price comes from the server-side plan, the Worker calls the Razorpay Orders API, and the local `orders` row is written with `status=created` before checkout opens.
  2. Razorpay → Worker `webhook`, following the canonical sequence exactly (API.md §2, unchanged): raw-body HMAC → parse → `event == "payment.captured"` → `status == "captured"` → a server-only database function that, in one transaction, locks the order row (`FOR UPDATE`), validates amount and currency against the stored values, applies idempotency (duplicate → no-op; conflict → `payment_anomalies`) and creates exactly one entitlement. The `unique(order)` constraints stay as a backstop.
  3. The browser only polls its own order status under RLS. Browser-reported success never grants access.
- **Protected PDF / previous paper (REQ-COURSE-02…04, REQ-PAPERS-07, D24):**
  1. An authorization function checks the current session and entitlement, and upserts `user_chapter_progress` for chapters.
  2. A ≈60 s presigned GET is issued (signer chosen by the D24 spike; Worker is the fallback).
  3. The browser does one complete GET directly from R2 and renders from memory with PDF.js (D11.4). No Download control; printing allowed (D15); text layer disabled.
- **Mock test (REQ-MOCK-01/04/05, D21):**
  1. `start_attempt` checks access, copies the time limit and returns the attempt id, server start time, deadline and server "now". Question text and options come from a private payload with no answer keys.
  2. Answers go to IndexedDB immediately.
  3. `checkpoint_attempt` sends full snapshots about every 120 s, on page-lifecycle events and about 15 s before the deadline. It locks first, keeps sequence ordering, and rejects writes at or after the deadline (auto-finalizing lazily).
  4. `submit_attempt` locks first, is idempotent and scores in the database. Browser score, deadline and entitlement are never trusted.
- **Practice MCQs (REQ-COURSE-05, D23):** an entitled private payload that may carry answers and explanations; feedback happens client-side. It creates no attempt row.
- **Previous Papers (REQ-PAPERS, D29):** an operator-run importer copies Drive → R2 (`previous-papers/v1/<drive_file_id>/<sha256>.pdf`), then writes metadata to Supabase and produces a reconciliation report. The listing is keyset-paginated. **The access tier is Open and fails closed until the client decides.**

### 6.4 Data persistence and recovery

- **Live data:** Supabase Postgres is the system of record. R2 holds bytes (content and archives) and the encrypted backup copies.
- **Backups (D26):**
  - Nightly encrypted `pg_dump` to a dedicated backup bucket, via GitHub Actions using a read-only export role.
  - A weekly copy of content objects.
  - A monthly restore rehearsal into an isolated target.
- **Retention (D28):** no destructive deletion of attempt detail without a client-confirmed retention policy.

### 6.5 Operational verification (replaces §5 for the new architecture)

- **A. Capacity (D27):**
  - The target is 4,000–5,000 concurrently-online users, accepted only after production-like load testing (TESTING.md §6). There is no claim of 5,000 simultaneous dynamic writes and no invented latency threshold (D7 stands).
  - Provider quota figures are indicative. They must be re-verified against current provider pricing at slices 9I and 9J.
  - The Phase 9A estimate identified Supabase Free egress and the 500 MB database size as the binding limits; the load test must confirm or refute that.
- **B. Backup restore (D26):** rehearsal before handover and monthly afterwards.
- **C. Handover (D30):**
  - a client-operable admin workflow (D25);
  - usage/quota visibility the client can read unaided;
  - exceptional-event runbooks;
  - a passed restore rehearsal.
