# SECURITY.md — Finance PSU Learning Platform

> **Current contract and deployment state (9 November 2026):** [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md) takes precedence over historical Django/Supabase/runtime examples and stale availability statements below. It distinguishes actual production from unaccepted release candidates, the score-tracking cancellation, the new current-page printing permission, and provider/backup/approval gaps. See [HANDOVER-ACCEPTANCE.md](HANDOVER-ACCEPTANCE.md) for requirement-by-requirement evidence.


> **Phase 9 Amendment (DECISIONS.md D18–D30):** **§11 is authoritative for the new architecture.**
> - §1–§3 and §8 describe Django/OCI mechanisms of the reference implementation and are superseded as production controls.
> - §4–§7 and §9 carry forward in substance.
> - §10's checklist is extended by §11.8.

Maps REQ-OPS-03 ("security checks before go-live") to concrete controls. Settings quoted directly below are from `technical_stack_specification.pdf` (approved) and are **[Confirmed]**; anything else is derived to satisfy a confirmed requirement and marked **[Assumption]**.

## 1. Transport & Cookies [Confirmed — verbatim from approved stack doc] — *[Django settings superseded by D18; see §11.1]*

```python
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_SECURE = True
SESSION_COOKIE_SAMESITE = 'Lax'
CSRF_COOKIE_SAMESITE = 'Lax'

SECURE_HSTS_SECONDS = 31536000  # 1 year
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
```
`DEBUG = False` in production; `ALLOWED_HOSTS` restricted to `financepsu.guide,www.financepsu.guide`.

## 2. Secrets Management [Confirmed] — *[Environment-only principle unchanged; inventory and locations superseded by D18/D26; "GitHub holds only SSH credentials" superseded by D26; see §11.2]*

All credentials come from environment variables, never hardcoded — the approved stack doc is explicit: *"Your development tools (Claude Code/Codex) must extract configuration properties exclusively from environment parameters. Hardcoded keys inside the repository source code are strictly prohibited."*

Required variables (`.env`, never committed): `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `ALLOWED_HOSTS`, `DB_NAME`/`DB_USER`/`DB_PASSWORD`/`DB_HOST`/`DB_PORT`, `R2_BUCKET_NAME`/`R2_ENDPOINT_URL`/`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`, `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`/`RAZORPAY_WEBHOOK_SECRET`, `EMAIL_HOST`/`EMAIL_PORT`/`EMAIL_HOST_USER`/`EMAIL_HOST_PASSWORD`, `BACKUP_AES_PASSPHRASE`, and (client-approved post-freeze, REQ-ACC-04, DECISIONS.md D14) `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`. The Google credentials follow the exact same rule as every other secret on this list: environment-only, never hardcoded, never committed, never placed in `.env.example` as anything but an empty/placeholder value, and never duplicated into a DB-backed `SocialApp` row carrying real production values (SECURITY.md §3).

A `.env.example` (placeholders only) ships in the repo; the real `.env` is excluded via `.gitignore` and provisioned only on the OCI host, read by the app (`web` service) and the backup service (`backup`, DEPLOYMENT.md §5) directly through Docker Compose's `env_file`. **GitHub Actions secrets carry only SSH credentials** (`OCI_SSH_HOST`/`OCI_SSH_USER`/`OCI_SSH_PRIVATE_KEY`) — GitHub never receives `DB_*`, `R2_*`, `RAZORPAY_*`, `EMAIL_*`, or `BACKUP_AES_PASSPHRASE` at all; the nightly workflow's entire job is `ssh ... 'docker compose -f docker-compose.prod.yml run --rm backup backup'` (DEPLOYMENT.md §5) — it never touches Postgres, R2, or any secret value directly itself.

## 3. Authentication & Session Integrity — *[allauth/middleware mechanism superseded by D19/D20; guarantees carried into §11.3]*

- **[Confirmed]** `django-allauth` handles credential hashing, password reset, and email verification ("email confirmations" per the approved stack doc). **[Resolved implementation baseline — production security decision, not stack-doc-mandated, DECISIONS.md D11.6]** Verification is configured as *mandatory* (`ACCOUNT_EMAIL_VERIFICATION = "mandatory"`) — a new signup cannot log in until the link (sent via Brevo) is clicked. The stack doc says allauth performs email confirmations; it does not itself specify the mandatory/blocking mode — that's an engineering choice made so the requirement is testable and meaningful (TESTING.md), corrected this pass from an earlier draft that over-attributed it to the stack doc.
- **[Resolved implementation baseline, DECISIONS.md D13]** Full allauth account settings, against Django's **stock `User` model** (no custom `AUTH_USER_MODEL` — DATA_MODEL.md `User`):
  ```python
  ACCOUNT_LOGIN_METHODS = {"username"}
  ACCOUNT_SIGNUP_FIELDS = ["username*", "email*", "password1*", "password2*"]
  ACCOUNT_EMAIL_VERIFICATION = "mandatory"
  ```
  - `ACCOUNT_LOGIN_METHODS = {"username"}` — login stays on the stock `User` model's `username` field, allauth's own out-of-box default. **No email-only login requirement is invented** — no source document specifies how students authenticate (only that signup/login exist and email gets verified), so the default is kept rather than adding a constraint nobody asked for.
  - `ACCOUNT_SIGNUP_FIELDS` with `"email*"` — signup collects a valid email address (required, `*`); format validation is Django/allauth's own standard `EmailField`/signup-form validation, nothing custom. Email uniqueness across accounts is allauth's own default behavior, not a setting added here.
  - `ACCOUNT_EMAIL_VERIFICATION = "mandatory"` — unchanged from D11.6; this is what actually blocks login until the address is verified, independent of which credential (username) is used to identify the account.
  - **Version note:** `ACCOUNT_LOGIN_METHODS`/`ACCOUNT_SIGNUP_FIELDS` are allauth's modern settings, replacing the older `ACCOUNT_AUTHENTICATION_METHOD`/`ACCOUNT_EMAIL_REQUIRED`/`ACCOUNT_USERNAME_REQUIRED` trio deprecated in allauth 0.63. `requirements.txt` pins `django-allauth==65.1.0`, well past that transition, so the modern settings are what's documented here — **but that exact version string hasn't been independently verified against PyPI** (no live internet access in this session); confirm it resolves to a real release before relying on it, and re-check whether it's still on the modern settings API at that point (`pip show django-allauth` / the installed changelog) rather than assuming this note stays accurate forever.
- **[Client-approved post-freeze scope addition — DECISIONS.md D14]** Google Login (REQ-ACC-04), additive to everything above — local credential login/signup/password-reset are unchanged and remain fully available. Implemented via `django-allauth`'s own `socialaccount` framework + the Google provider, against the same stock `User` model (no custom `AUTH_USER_MODEL`, no custom social-identity table — DATA_MODEL.md `User`). **Corrected this pass (Codex MEDIUM finding 1):** verified-email-authentication trust is **Google-provider-scoped**, not a global setting — see the `EMAIL_AUTHENTICATION` key inside `SOCIALACCOUNT_PROVIDERS["google"]` below, not a project-wide `SOCIALACCOUNT_EMAIL_AUTHENTICATION`. Finance PSU has approved Google only; a global setting would silently extend the same trust to any social provider enabled in the future without a separate decision.
  ```python
  INSTALLED_APPS += [
      "allauth.socialaccount",
      "allauth.socialaccount.providers.google",
  ]

  SOCIALACCOUNT_LOGIN_ON_GET = False        # login initiation is POST, not GET — API.md §1
  SOCIALACCOUNT_STORE_TOKENS = False        # no Google access/refresh token ever persisted
  SOCIALACCOUNT_QUERY_EMAIL = True
  SOCIALACCOUNT_EMAIL_AUTHENTICATION_AUTO_CONNECT = False  # match authenticates; it does not silently, permanently link the two identities without that being the login action itself

  SOCIALACCOUNT_PROVIDERS = {
      "google": {
          "SCOPE": ["profile", "email"],
          "AUTH_PARAMS": {"access_type": "online"},   # online access only — no offline/refresh-token grant requested
          "OAUTH_PKCE_ENABLED": True,
          "EMAIL_AUTHENTICATION": True,   # Google-scoped: only Google may authenticate an existing local User by verified email
          "APP": {
              "client_id": os.environ["GOOGLE_OAUTH_CLIENT_ID"],
              "secret": os.environ["GOOGLE_OAUTH_CLIENT_SECRET"],
              "key": "",
          },
      }
  }
  ```
  - **Route contract, corrected this pass (Codex MEDIUM finding 2).** Mounted via `path("accounts/", include("allauth.urls"))` in the project URLconf — this one include serves local auth *and* Google initiation/callback. With `SOCIALACCOUNT_LOGIN_ON_GET = False`, `GET /accounts/google/login/` does **not** itself start the OAuth handshake; initiation is a CSRF-protected `POST` — "Continue with Google" renders as a POST form/button (`{% provider_login_url 'google' process='login' %}` inside `{% csrf_token %}`), never a plain link. The callback (`GET /accounts/google/login/callback/`, a real `GET` since it's Google's own redirect) is the one path in this doc set that is **not illustrative** once configured — it must match the Google Cloud Console redirect URI exactly (API.md §1, DEPLOYMENT.md §4). Server-rendered allauth throughout — no SPA/custom-built token flow, no client-side Google JS SDK, no custom OAuth view or token-handling code written by this project.
  - **Identity-only scopes.** `profile` + `email` only — explicitly excludes Gmail, Drive, Contacts, Calendar, or any other Google API scope; this is authentication, not delegated API access.
  - **PKCE enabled** (`OAUTH_PKCE_ENABLED = True`) — standard OAuth2 authorization-code-interception defense, applies even though this is a confidential server-side client.
  - **Online access only, no token persistence.** `access_type: "online"` (no `offline`, no refresh token issued by Google in the first place) and `SOCIALACCOUNT_STORE_TOKENS = False` (nothing written to allauth's own `SocialToken` table even for the short-lived access token) — Finance PSU never holds a durable credential to act as the student against Google's APIs, because it never asks for one. This is distinct from the `SocialAccount` relationship row itself (below), which *is* expected to exist for a Google-authenticated identity — only token *persistence* is disabled.
  - **Verified-email-only account matching, no silent permanent auto-link.** `SOCIALACCOUNT_PROVIDERS["google"]["EMAIL_AUTHENTICATION"] = True` lets a Google login authenticate into an existing local `User` when Google's own email-verified flag is `True` **and** the email matches — this prevents a duplicate account for someone who already signed up locally, and applies only to Google (no other provider is configured or approved). `SOCIALACCOUNT_EMAIL_AUTHENTICATION_AUTO_CONNECT = False` means this match only ever happens as an explicit authentication action (the student's own Google sign-in attempt), never as a background/implicit linking step, and no `SocialAccount` connection row is left permanently attached to that existing `User` as a side effect of the match (DECISIONS.md D14 Case A).
  - **Unverified-email guarantee, narrowed this pass (Codex MEDIUM finding 3) — do not overstate it.** The guarantee is: **an unverified Google-asserted email must never authenticate or link to an *existing* Finance PSU account via email matching.** This is the account-takeover protection and is absolute. It is *not* a promise that stock allauth can never create any row at all for an unmatched, unverified social identity — `SOCIALACCOUNT_AUTO_SIGNUP` keeps its allauth default, and no custom `SocialAccountAdapter` is added solely to forbid all such rows, since that isn't the risk this control closes. If verification gates authenticated access for a resulting pending signup, that follows the same mandatory-verification path any local signup already goes through (REQ-ACC-01) — nothing new invented here.
  - **`SocialAccount` vs. `User` — no duplicate `User` rows, but a `SocialAccount` relationship is expected for new Google signups.** A verified-email match reaches the same existing `User` whether the student logs in locally or via Google — no second `User` row is ever created for the same real person's email (Case A, no new `SocialAccount` connection persists on that existing `User` either, per `AUTO_CONNECT = False` above). A **brand-new** student who signs up via Google gets a new stock `User` *and* a `SocialAccount` row recording that Google identity as part of the signup itself (Case B) — that row is expected and is not the same thing as `SocialToken` persistence, which stays disabled either way (DECISIONS.md D14).
  - **Single active session applies identically.** No Google-specific session logic exists — a session established via Google login writes to `UserProfile.active_session_key` the same way a local login does (ARCHITECTURE.md §3.2a), so REQ-ACC-02/03's second-device invalidation behavior is unchanged and universal.
  - **Version-semantics caveat, matching D13's note above:** these are the settings believed correct for a current `django-allauth[socialaccount]` release consistent with the already-pinned `65.1.0` baseline; if the installed version's actual `socialaccount` semantics differ from what's documented here at implementation time, implementation must **stop and report the discrepancy** rather than silently reinterpreting this security policy (mirrors the version-verification caveat already carried in D13/SECURITY.md above).
  - **Credentials are environment-only, never a duplicate `SocialApp` DB row carrying production secrets.** `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` are read from `.env` via `SOCIALACCOUNT_PROVIDERS["google"]["APP"]` (above) — this is allauth's settings-based app config, not its alternative DB-backed `SocialApp` model route. **Do not additionally create a `SocialApp` admin row with real production credentials** — configuring both the settings-based app and a DB-backed `SocialApp` with live secrets is redundant and risks the DB copy drifting out of sync or leaking through a DB export/backup that the `.env`-only credential path is specifically designed to avoid (SECURITY.md §2's "no secrets in repo/logs/fixtures" principle extends to "no secrets in the database either, when an env-only path is available"). See SECURITY.md §2 and DEPLOYMENT.md §3–4 for the full environment-variable contract.
- **[Confirmed → designed]** Single active session per account (REQ-ACC-02): implemented as described in ARCHITECTURE.md §3.2 — a new login invalidates the previous session server-side. This directly reduces account-sharing, which is the stated purpose in the invoice.
- **[Confirmed, corrected this pass]** Admin authorization uses Django's **native** `is_staff`/`is_superuser`/permissions system — there is no custom `User.is_admin` field, and no custom `AUTH_USER_MODEL`. An earlier draft contradicted itself by naming both "Django's built-in User" and a custom `is_admin` field; resolved in favor of the built-in model, unmodified (DATA_MODEL.md `User`, DECISIONS.md D10).
- **[Assumption]** Password policy (minimum length/complexity) is not specified anywhere — Django/allauth defaults are used unless the client specifies otherwise.

## 4. Payment Integrity (REQ-PAY-02) — corrected in D10 and D11.1, see DECISIONS.md D11.1

The webhook handler's design was previously inconsistent (it claimed to look up `Order` by `razorpay_payment_id`, which is `NULL` on the very webhook that's supposed to set it, and granted access on *either* a captured status *or* the `payment.captured` event — unsafe, since Razorpay documents that a `payment.authorized` webhook can be delivered while the payment entity's status already reads `"captured"`). Corrected flow, in order:

1. **Verify the Razorpay webhook signature (HMAC-SHA256, `RAZORPAY_WEBHOOK_SECRET`) against the raw request body bytes**, before parsing or trusting anything in the payload. Invalid signature → 400, no DB access, no JSON parsing at all.
2. **Parse the JSON payload, then read only the top-level `event` field.** If `event != "payment.captured"`, grant nothing and return 200 (a valid-but-irrelevant event, so Razorpay doesn't retry it — this is not an error case) — **`payload.payment.entity.status` is not inspected at all in this branch.**
3. **Only for a `payment.captured` event**, read `payload.payment.entity` and require `.status == "captured"` too — **both** the event and the status, not either. This is the specific bug this pass fixes: an earlier design accepted status-or-event, which a `payment.authorized` delivery with an already-captured-looking status could satisfy incorrectly.
4. **Look up the local `Order` by `razorpay_order_id`** (set server-side at order-creation time, before the student ever reaches Razorpay checkout) — never by `razorpay_payment_id`. An unknown `razorpay_order_id` → 400, nothing to process.
5. **Process inside `transaction.atomic()` with the `Order` row locked** (`select_for_update()`), so two near-simultaneous webhook deliveries for the same order can't race each other into a double-write.
6. **Validate amount and currency against the immutable, server-captured `Order.amount_paise`/`Order.currency`** (set from the pricing plan at order-creation time) — never against anything read from this webhook call itself. Mismatch → 400, nothing granted, nothing written. Amounts are stored in paise (integer), never rupees/decimal, precisely so this comparison is never ambiguous about units (DATA_MODEL.md §2).
7. **Idempotent by design:** a duplicate delivery for an already-verified `Order`+matching `razorpay_payment_id` returns 200 and writes nothing. A *conflicting* payment id on an already-verified `Order` grants nothing further and is logged as an anomaly, never silently accepted or allowed to overwrite the existing (already-correct) grant.
8. Only on a genuinely new, valid, matching payment does the handler set `razorpay_payment_id`, mark the `Order` verified, and create the `Enrollment`/`MockTestEnrollment` — all in the same atomic block. Client-reported payment success is never trusted on its own, independent of all of the above.
9. Amounts are always looked up server-side from `PricingPlan`/`MockTestPricingPlan` at order-creation time (API.md §2) — never accepted from the client, preventing price tampering.
10. DB-level backstops, not just application logic: `Order.razorpay_order_id` unique, `Order.razorpay_payment_id` unique where set, and `unique(order)` on both `Enrollment` and `MockTestEnrollment` (DATA_MODEL.md §3) — so even a bug that got past steps 5–7 could not physically write a duplicate grant.

## 5. Content Protection (REQ-COURSE-03) — and its explicit limits

- PDFs are never served as static, permanently-linked files. Access requires: (a) an authenticated session, (b) a valid, non-expired `Enrollment`, (c) a freshly minted 60-second presigned R2 URL, consumed by a PDF.js viewer that renders to `<canvas>` with no native download UI.
- **Printing enabled, download still blocked (client-approved post-freeze change, DECISIONS.md D15, superseding the print-blocking design this section previously described):** the reader does not intercept or block the browser/OS print action — no `beforeprint` handler, no canvas-blanking before a print dialog can render content. The viewer still exposes no native download UI and no direct file link (item above). **Accepted limitation:** because printing is enabled, the browser/OS print dialog's own "Save as PDF" destination cannot be reliably prevented — this is a known, client-accepted residual risk, not something this build claims to defend against. **[Superseded by DECISIONS.md D43 (2026-10-15): the reader no longer offers printing — no Print control, print shortcuts refused, the printout omits the page; best-effort deterrence only.]** **[Current policy: DECISIONS.md D70 (2026-11-20) restores this after the 9 November checklist briefly re-enabled a current-page Print control — no Print or Download control; Ctrl/⌘+P and Ctrl/⌘+S refused; `beforeprint` hides the canvas and the print stylesheet omits the viewer; text-copy deterrence and Worker-authorized in-memory delivery unchanged. Best-effort deterrence, not DRM.]**
- **Text copy unbound:** PDF.js's normally-selectable text layer (present for accessibility/search) is disabled, or its `user-select: none` plus a bound `copy` event handler (`preventDefault()`) stops selected text from reaching the clipboard.
- **Admin upload path (this pass, API.md §7):** *[Placement superseded by D25: operator/admin workflow; server-side upload, private key only, no public URL — all unchanged]* the only way a PDF reaches R2 is a server-side `boto3` upload triggered by an admin (`is_staff`) action in Django Admin — never a client-side/browser-direct-to-R2 upload, and no public URL is ever generated or stored. `Chapter.pdf_object_key` is a plain private object key string, not a public-URL field.
- **Known residual risk, explicitly out of scope per REQUIREMENTS.md §5:** the above deters casual downloading and copy-paste, but does not prevent a determined user from screenshotting or using browser devtools to intercept the rendered content — and, since printing is intentionally enabled (D15), it neither attempts nor is intended to prevent the browser/OS print dialog's own "Save as PDF" output either. The invoice's own wording — "no normal download button" — and the approved stack doc frame the no-download/text-copy deterrence as the intended bar, not full DRM. Forensic watermarking (present in a *rejected* stack draft) is not in scope unless the client asks for it.

## 6. Standard Web Vulnerability Coverage (OWASP-relevant)

| Risk | Control | Status |
|---|---|---|
| CSRF | Django's built-in CSRF middleware + `CSRF_COOKIE_SECURE`/`SAMESITE` | Confirmed (framework + stack doc) |
| XSS | Django template auto-escaping (default, not to be disabled without cause) | Assumption — standard Django behavior, not explicitly stated but not to be overridden |
| SQL injection | Django ORM (parameterized queries) throughout; no raw SQL string interpolation | Assumption — standard practice, enforced during implementation/review |
| Broken access control | Server-side entitlement checks on every protected view (course content, mock tests via `can_access_mock_test`, admin) — never client-side-only gating | Confirmed requirement (REQ-COURSE-04, REQ-DASH-02/03, REQ-MOCK-05) |
| Insecure direct object reference | PDF/chapter/attempt endpoints always re-check ownership/entitlement server-side, not just via obscure IDs | Assumption, standard practice |
| DDoS / bot abuse | Cloudflare WAF + edge caching absorbs and filters traffic before it reaches the origin | Confirmed (stack doc) |
| Backup confidentiality | `pg_dump` output AES-256 (PBKDF2) encrypted, inside the `backup` container, before upload to R2 | Confirmed (stack doc + DECISIONS.md D10 redesign) |

## 7. Receipts — terminology (reconciled this pass, see DECISIONS.md D10)

The approved stack doc names Brevo for "transactional email... payment receipts," while the client-frozen commercial decision (REQUIREMENTS.md §7 item 7) says Razorpay's own receipts are used and no custom GST/PDF invoice system is built. These don't actually conflict once the responsibilities are separated cleanly:
- **Razorpay** generates and sends its own payment/gateway receipt — nothing built by this project.
- **Brevo** sends signup email verification, password reset/update, and optionally a plain purchase-confirmation/"access granted" notice — **never** labeled or treated as a tax receipt, GST invoice, or statutory document.
- No custom GST computation, tax ledger, or PDF tax-invoice generation exists anywhere in this system.

## 8. Backup Security (REQ-OPS-02) — redesigned in D10, made concretely executable in D11.3 — *[Superseded by D26; see §11.6]*

- The `backup` service is a dedicated Docker Compose container, attached **only** to the internal Compose network — it publishes no ports, and neither does `db` (Postgres `5432` is never reachable from outside the OCI VM, under any design in this document). `db` carries the network alias `psu_data_engine_db`, matching `DB_HOST` in `.env` exactly — neither `backup` nor `web` ever hard-codes a different hostname (DEPLOYMENT.md §2).
- GitHub Actions holds only SSH credentials and runs exactly one host-local command over SSH (`docker compose -f docker-compose.prod.yml run --rm backup backup`) — it never receives `DB_*`, `R2_*`, `RAZORPAY_*`, `BREVO`/`EMAIL_*`, or `BACKUP_AES_PASSPHRASE` secrets; those are read by the `backup` container directly from the host's `.env` via Compose.
- **Credentials scoped to the ephemeral container (D11.3):** `PGPASSWORD` is exported inside the `backup`/`restore` entrypoint only, from `DB_PASSWORD` (libpq does not read `DB_PASSWORD` itself) — never written outside that short-lived container, never exposed to `web` or `proxy`.
- Inside the container, on `backup`: `pg_dump --format=custom --no-owner --no-acl` over the private Compose network → AES-256 (PBKDF2) encryption via OpenSSL → upload to the R2 backup prefix → plaintext dump *and* local encrypted artifact removed → non-zero exit on any stage failure (surfaces as a failed SSH/Actions job, not a silent gap). A matching `restore` subcommand on the same image reverses this with `pg_restore --no-owner --no-acl`, into a fresh/empty target by default. One versioned entrypoint, two subcommands — not an ad-hoc or unspecified script. See DEPLOYMENT.md §5 for the full command reference and restore procedure.

## 9. R2 CORS & Cloudflare Cache Boundaries — introduced in D10, CORS simplified in D11.4 — *[Principle unchanged under D18. Personalized data is no longer server-rendered HTML: it is fetched by RPC/Worker, and those responses are never edge-cached. Pages serves only non-personalized static shells and public content. Worker responses send `Cache-Control: private, no-store`. "Django must send" reads as "Workers must send".]*

**R2 bucket:**
- Stays fully private — no public read, no public listing, no wildcard public write access anywhere in the bucket policy.
- Access is presigned-URL-only (60-second expiry, API.md §3) for reads; writes happen only server-side via the admin upload path (§5 above), never directly from a browser.
- **CORS (simplified this pass, D11.4):** scoped to production site origins only (`https://financepsu.guide`, `https://www.financepsu.guide` — no wildcard `*`), `AllowedMethods: [GET]` (PDF.js only ever reads), headers sufficient for a normal cross-origin GET. The PDF viewer now performs one complete GET into browser memory rather than a series of `Range` requests spread across the reading session (API.md §3, ARCHITECTURE.md §3.4) — so `Range`/`Content-Range`/`Accept-Ranges` handling is no longer a functional dependency of the reader; CORS doesn't need to be provisioned for it.

**Cloudflare / Django cache boundaries:**
- **Cacheable at the edge** (public, non-personalized): homepage, public course listing/details, public mock-test listing/details (no student-specific data), blog listing/details, static assets.
- **Never edge-cached** — Cloudflare must bypass cache for these, and Django must send `Cache-Control: private, no-store` (or equivalent) on them: login/signup/account (allauth) routes, dashboard, My Courses/My Mock Tests, library/PDF signed-URL issuance, practice MCQ checks, mock-test attempts/autosave/submit/results, checkout/webhook endpoints, Django Admin, and any other authenticated/personalized response.
- This is a hard boundary, not a performance tweak: caching a signed URL, a webhook response, or a dashboard page at Cloudflare's edge would leak one student's data/session context to whoever hits the cached copy next.

## 10. Pre-Launch Security Checklist (REQ-OPS-03) — *[Extended by §11.8; Docker/Postgres-port/allauth items apply to the reference implementation only]*

- [ ] `DEBUG = False`, `ALLOWED_HOSTS` locked to production domains.
- [ ] All secrets sourced from environment, `.env` not in version control, verified via repo scan.
- [ ] HSTS/secure-cookie settings confirmed active in production response headers.
- [ ] Razorpay webhook signature verified against the **raw body**, tested with both valid and tampered payloads.
- [ ] A validly-signed `payment.authorized` webhook whose payment entity shows `status: "captured"` confirmed to grant **nothing** — only an actual `payment.captured` event with `status == "captured"` grants access (D11.1).
- [ ] Webhook amount/currency mismatch confirmed rejected (no grant, no write).
- [ ] Duplicate Razorpay webhook delivery (same `razorpay_order_id`+`razorpay_payment_id`) confirmed not to create a second `Enrollment`/`MockTestEnrollment`; a conflicting payment id on an already-verified `Order` confirmed to grant nothing further.
- [ ] Signup cannot log in before email verification; verification link tested end-to-end.
- [ ] Direct-URL access to another student's course/mock-test content confirmed blocked (REQ-DASH-02/03, REQ-COURSE-04, REQ-MOCK-05's `can_access_mock_test`).
- [ ] Session invalidation on second-device login verified end-to-end.
- [ ] R2 bucket confirmed not publicly listable/readable without a presigned URL; CORS confirmed scoped to production origins only; a real PDF's presigned URL confirmed to return the full file via a normal GET from the production origin.
- [ ] Postgres port 5432 confirmed not published/reachable from outside the OCI VM (neither `db` nor `backup` publish ports); `DB_HOST` resolves correctly for both `web` and `backup` via the `psu_data_engine_db` alias.
- [ ] PDF viewer: no Download control present in the viewer UI; print control present and usable, with print action NOT blocked (client-approved, D15); text-layer copy confirmed non-functional; a chapter read for over 60 seconds confirmed unaffected by presigned-URL expiry (D11.4). **[Superseded by DECISIONS.md D43 (2026-10-15): the reader no longer offers printing — no Print control, print shortcuts refused, the printout omits the page; best-effort deterrence only.]** **[Current policy: DECISIONS.md D70 (2026-11-20) restores this after the 9 November checklist briefly re-enabled a current-page Print control — no Print or Download control; Ctrl/⌘+P and Ctrl/⌘+S refused; `beforeprint` hides the canvas and the print stylesheet omits the viewer; text-copy deterrence and Worker-authorized in-memory delivery unchanged. Best-effort deterrence, not DRM.]**
- [ ] Mock-test answers confirmed rejected after the server-computed deadline; client clock manipulation confirmed to have no effect; double-submit confirmed to not rescore; two simultaneous submit/autosave calls on the same attempt confirmed to serialize through the `Attempt` row lock rather than racing (D11.2).
- [ ] "Recently accessed course" confirmed to exclude expired-`Enrollment` courses even when their access history is newest (D11.5).
- [ ] Authenticated/personalized routes (dashboard, library, checkout, admin, etc. — §9 above) confirmed never served from Cloudflare's edge cache (check `Cf-Cache-Status` / response headers).
- [ ] Admin PDF upload confirmed to store only a private object key — no public URL created anywhere.
- [ ] `Question` DB constraint confirmed to reject both-set and neither-set rows (D11.8).
- [ ] Backup restore procedure rehearsed at least once, using only the documented `backup`/`restore` subcommands and container contents — no undocumented host tooling or manual steps (DEPLOYMENT.md §5).
- [ ] Google Login (REQ-ACC-04, DECISIONS.md D14): local username/password login and signup confirmed still fully functional and unchanged after Google login is added — this is an additive feature, not a replacement.
- [ ] Google Login: a verified-email match authenticates into the existing local `User`, never creating a duplicate account and never leaving a new `SocialAccount` connection on it (`AUTO_CONNECT = False`); an unverified Google-asserted email is confirmed to never authenticate or link to an **existing** account (Codex MEDIUM finding 3 — the guarantee is scoped to existing-account takeover, not a blanket "no row is ever created" claim).
- [ ] Google Login: email-authentication trust is confirmed configured Google-provider-scoped (`SOCIALACCOUNT_PROVIDERS["google"]["EMAIL_AUTHENTICATION"]`), not as a project-wide `SOCIALACCOUNT_EMAIL_AUTHENTICATION` setting (Codex MEDIUM finding 1).
- [ ] Google Login: `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` confirmed sourced from environment only — not hardcoded, not in `.env.example` as real values, no duplicate `SocialApp` DB row carrying production secrets.
- [ ] Google Login: second-device Google login confirmed to invalidate a first session exactly as REQ-ACC-02/03 already require for local login — no Google-specific session bypass.
- [ ] Google Login: cancel-at-consent-screen and provider-error paths confirmed to return safely to login with no local authentication established, and confirmed not to break local login.
- [ ] Google Login: `GET /accounts/google/login/` confirmed to NOT initiate the OAuth handshake on its own; only a CSRF-protected `POST` does (`SOCIALACCOUNT_LOGIN_ON_GET = False`), and `path("accounts/", include("allauth.urls"))` is confirmed present in the URLconf.
- [ ] Google Login: a new Google signup confirmed to create exactly one `SocialAccount` row (Case B); an existing-account match confirmed to create zero (Case A); no `SocialToken` row exists in either case.

## 11. Phase 9 Security Controls (DECISIONS.md D18–D30) — authoritative for the new architecture

> **D31 (2026-09-26):** Supabase in this section is replaced by Neon (Neon Auth, Neon Data API, Neon Postgres), with a same-origin auth proxy (D31.1) and a Worker-issued session nonce (D31.2). Read every Supabase mechanism here through the substitution table in DECISIONS.md D31. Requirements and guarantees are unchanged.

§4 (payment sequence), §5 (content protection limits), §6 (OWASP coverage intent), §7 (receipts) and §9's cache boundary principle **carry forward unchanged in substance**. The items below replace the Django/OCI mechanisms of §1–§3 and §8.

### 11.1 Transport, tokens and browser surface (replaces §1)

- **TLS and HSTS:** enforced at Cloudflare (Always Use HTTPS, HSTS). The Pages and Worker `_headers` set `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy` and a restrictive `Content-Security-Policy`.
- **Auth tokens:** Supabase issues bearer JWTs held by supabase-js in browser storage, not HttpOnly cookies. That raises the impact of any XSS. Mitigations:
  - a strict CSP with no inline scripts beyond hashed ones;
  - third-party scripts limited to pinned or self-hosted libraries, plus Razorpay Checkout **only on checkout pages**;
  - no `innerHTML` with untrusted data;
  - a short access-token lifetime (target 15 min, D20).

  This is an **accepted residual risk** of the D18 architecture.
- **CSRF:** Worker endpoints authenticate with a bearer token, not ambient cookies, and accept requests only from the production and staging origins (CORS). The Razorpay webhook is authenticated only by HMAC (§4).

### 11.2 Secrets (replaces §2's `.env`/VM inventory)

| Secret | Where it lives | Never in |
|---|---|---|
| `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Worker secrets (`wrangler secret`) | repo, browser, logs, database |
| Supabase service-role / secret key | Worker secrets only, and only where a server-only function must be called | browser, repo, Pages build output |
| R2 read credential for signing | Worker secret, or Supabase Vault if the D24 spike approves it; scoped read-only to content buckets | browser, repo |
| R2 content-write credential | Operator workstation environment only (admin upload / importer) | CI, runtime |
| R2 backup-write credential + read-only DB export credential + `BACKUP_AES_PASSPHRASE` | Client-owned GitHub Actions secrets (D26) | runtime, repo |
| Google OAuth client secret | Supabase dashboard only (D19) | repo, browser |
| Brevo SMTP credentials | Supabase Auth SMTP settings | repo |
| Google Drive read-only import credential | Operator environment only (D29) | repo, runtime |

- The browser receives only the Supabase URL, the Supabase anon (publishable) key and the Razorpay key id. All three are public by design.
- All accounts are client-owned (D30).
- Secret scanning (gitleaks) gates every slice.

### 11.3 Authentication and single session (replaces §3 mechanism — D19, D20)

- **Supabase Auth settings:**
  - email as the login identifier;
  - mandatory "Confirm email";
  - redirect allow-list restricted to production and staging origins;
  - Google as the only social provider, with identity-only scopes and PKCE, and no provider tokens persisted by Finance PSU.
- **Identity linking:** only verified emails may auto-link; an unverified provider email must never reach an existing account (D14's guarantee, preserved).
- **Single session (D20):**
  - `claim_session()` accepts only a session newer than the active one.
  - `app.is_current_session()` is enforced in RLS on every protected table and at the start of every protected function and Worker path.
  - A stale token loses access on its **next protected request**, even before it expires.
- **RLS discipline:**
  - RLS on every exposed table; deny by default; no anonymous runtime reads.
  - `SECURITY DEFINER` functions live in a non-exposed schema, with `search_path` pinned and `EXECUTE` revoked from `PUBLIC`.
  - Column-level privileges hide `pdf_object_key`, question keys and provenance columns.
  - GraphQL/Realtime exposure is disabled or equally restricted.
- **Admin authorization (D25):** production has no in-app staff role. Operator tooling uses a dedicated least-privilege database role, never the service role, for content writes.

### 11.4 Payment integrity (§4 unchanged; transport per D18)

- The canonical order of §4 steps 1–10 is **unchanged**:
  - raw-body HMAC;
  - read `event` only, and process only `payment.captured`;
  - then require `status == "captured"`;
  - look up by `razorpay_order_id`;
  - one transaction with a row lock;
  - amount and currency checked against the stored values;
  - duplicate → no-op; conflict → anomaly record and no grant;
  - exactly one entitlement;
  - database uniqueness backstops.
- Steps 1–3 run in the webhook Worker. Steps 4–8 run inside one server-only Postgres function in one transaction.
- The order-creation price is derived only from the server-side plan.
- Browser-reported success never grants access.

### 11.5 Content protection (§5 unchanged; delivery per D22–D24)

- **Buckets:**
  - Private buckets only: no public bucket, no public custom domain on content buckets, no permanent URL.
  - CORS on content buckets: `GET` only, from production and staging origins.
- **Every PDF or previous-paper open:**
  - requires the current session and entitlement;
  - gets a presigned GET valid for about 60 s;
  - is fetched in one complete GET and rendered from memory.
- **Viewer:** no Download control; printing allowed (D15); text copy deterrence. It is still deterrence, not DRM; the browser receives the bytes. **[Superseded by DECISIONS.md D43 (2026-10-15): the reader no longer offers printing — no Print control, print shortcuts refused, the printout omits the page; best-effort deterrence only.]** **[Current policy: DECISIONS.md D70 (2026-11-20) restores this after the 9 November checklist briefly re-enabled a current-page Print control — no Print or Download control; Ctrl/⌘+P and Ctrl/⌘+S refused; `beforeprint` hides the canvas and the print stylesheet omits the viewer; text-copy deterrence and Worker-authorized in-memory delivery unchanged. Best-effort deterrence, not DRM.]**
- **Previous papers:**
  - Watermarked sources are served byte-identical.
  - Provenance columns are never exposed.
  - The access tier fails closed until decided (D29).
- **Answer keys:** formal mock answer keys never leave the server (D23). Practice answer inclusion is accepted per D23's parity reasoning.

### 11.6 Backups and restore (replaces §8 — D26)

- Nightly GitHub Actions job: read-only export role → `pg_dump --format=custom --no-owner --no-acl` → AES-256/PBKDF2 → dedicated R2 backup bucket, using a write token scoped to that bucket → cleanup → non-zero exit on failure. No SSH, no VM.
- The backup credentials cannot modify the database or write to content buckets.
- A restore rehearsal is required before handover and monthly afterwards, into an isolated target.
- No destructive deletion of attempt detail without a client-confirmed retention policy (D28).

### 11.7 Quota abuse (new risk class — D27)

- The Supabase API endpoint is not behind Finance PSU's Cloudflare WAF. Mitigations:
  - no anonymous runtime reads;
  - page-level RPCs rather than chatty table reads;
  - bulk bytes moved to R2 (D22);
  - per-user limits on order creation and signing calls.
- The Workers daily request limit is **shared across the account**. Signing traffic must not starve the payment webhook (D24 spike criterion). If the webhook is unavailable, Razorpay retries it.
- Quota and usage alerts that the client can read are a handover prerequisite (D30).

### 11.8 Pre-launch checklist additions (extends §10; Django-specific items are verified against the reference implementation only)

- [ ] RLS enabled on every exposed table. Anonymous and authenticated privilege matrix tested; cross-student reads denied.
- [ ] A stale session (older `session_id`) is denied on its next protected request before token expiry, and lands on `/accounts/login/?error=session_conflict`. A displaced session cannot re-claim.
- [ ] Email login blocked until confirmation. Username cannot be used to log in.
- [ ] Google callback set to the Supabase callback URL only. An unverified provider email cannot reach an existing account.
- [ ] The webhook Worker passes every §10 payment item: tampered body, `payment.authorized` with captured status, amount/currency mismatch, unknown order, duplicate, conflict.
- [ ] No secret appears in the repo, Pages build output, browser bundle or logs (gitleaks plus a manual bundle grep).
- [ ] Content and backup buckets are not publicly readable. CORS is origin-scoped. Presigned URLs expire in about 60 s, and a read longer than 60 s is unaffected.
- [ ] No formal mock answer key in any payload, static asset or pre-submit RPC response.
- [ ] Previous papers are unlistable and unreadable by students while the access tier is Open. Provenance columns are never client-readable.
- [ ] A restore rehearsal from the nightly backup has passed (D26).
- [ ] The final admin workflow is decided and client-operable (D25). Usage/quota alerts are visible to the client (D30).

### 11.9 Student profile data (REQ-ACC-05; D63, D67)

- **Who can read or write.** A student reads and writes only their own `profiles` answers, only through `my_student_profile()` / `complete_my_profile()` (SECURITY DEFINER in `app_private`, pinned `search_path`, `EXECUTE` granted to `authenticated` only, current session only per D20). No direct table access; `anonymous` and `psu_worker` cannot execute them. Owners read the answers only through the owner directory functions behind `cms_actor(…, owner)`; opening a student record writes an audit row.
- **Validation.** The browser checks every field for usability; the server re-validates every field and the table repeats the checks, so a crafted Data API call cannot store a malformed mobile or PIN. The e-mail is never accepted from the browser.
- **Minimisation.** Mobile is masked in the owner list and shown in full only in the audited record. The PIN Code (D67) is shown in both, unmasked: it identifies a postal area, not a person. It is not verified, looked up or sent to any external service.
- **Retention.** The 0028/0029 down migrations refuse to drop saved answers (D28); deletion needs a client-confirmed retention decision.
- **Not an access control.** The profile prompt is a routing step; course, PDF and payment authorization are unchanged and server-side.

