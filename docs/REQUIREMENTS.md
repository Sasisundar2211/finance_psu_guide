# REQUIREMENTS.md — Finance PSU Learning Platform

> **Current contract and deployment state (9 November 2026):** [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md) takes precedence over historical Django/Supabase/runtime examples and stale availability statements below. It distinguishes actual production from unaccepted release candidates, the score-tracking cancellation, the new current-page printing permission, and provider/backup/approval gaps. See [HANDOVER-ACCEPTANCE.md](HANDOVER-ACCEPTANCE.md) for requirement-by-requirement evidence.


> **Client scope amendment — 9 November 2026:** Score tracking is cancelled permanently. Student score history, progress dashboards, performance analytics, historical marks reports, improvement charts and score-tracking API/roadmap commitments are withdrawn. Automatic mock-test scoring is not advertised as available. Historical implementation descriptions below are not current or future product commitments. Retain existing student records and protected legacy data/functions pending separately approved database retirement; preserve payments, entitlements, security audits and reconciliation. See DECISIONS.md, “Score tracking cancellation”.


> **Phase 9 Architecture Amendment (DECISIONS.md D18–D30) — read §0 first.** The production target is now Cloudflare Pages, Supabase (Auth, Postgres, RLS), Cloudflare Workers (secret-bearing operations only) and Cloudflare R2, with no VPS, OCI or self-hosted runtime. Requirements below that describe Django, allauth, Docker, OCI or SSH mechanisms are kept as history. Wherever one is superseded, it is marked inline with *[Superseded by Dnn]* or *[Mechanism superseded by Dnn]*. The functional behavior a requirement guarantees is unchanged unless §0 says otherwise.

## 0. Phase 9 Amendment Summary (D18–D30)

> **D31 (2026-09-26):** Supabase in this section is replaced by Neon (Neon Auth, Neon Data API, Neon Postgres), with a same-origin auth proxy (D31.1) and a Worker-issued session nonce (D31.2). Read every Supabase mechanism here through the substitution table in DECISIONS.md D31. Requirements and guarantees are unchanged.

| Requirement | Status under the amendment | Decision |
|---|---|---|
| §2 / §2.1 / NFR-01 capacity (10,000) | **Superseded for this architecture.** The target is 4,000–5,000 concurrently-online users. It is a target, not a guarantee, and is accepted only after production-like load testing. There is no claim of 5,000 simultaneous dynamic writes. | D27 |
| NFR-04 cost | **Restated.** Zero recurring infrastructure cost while usage stays within current provider free-tier quotas. If quotas or pricing change, the client chooses whether to reduce usage, change architecture or pay the provider. | D27 |
| REQ-OPS-01 production deployment | **Target changed:** Pages + Supabase + Workers + R2; CI-based deploys | D18 |
| REQ-OPS-02 backups | **Mechanism changed:** nightly GitHub Actions encrypted dump to a dedicated R2 backup bucket, no SSH, plus monthly restore rehearsal | D26 |
| REQ-OPS-05 handover | **Restated:** client owns every account; no server administration after handover | D30 |
| REQ-ACC-01 / REQ-WEB-07 / REQ-ACC-04 | **Login identifier is now email.** Username is a profile/display identity only. Mandatory email verification, password reset and additive Google login are unchanged in behavior. The Google callback moves to Supabase's callback URL. | D19 |
| REQ-ACC-02 / REQ-ACC-03 | **Semantics unchanged** (newest login wins; stale session loses access on its next protected request; lands on `/accounts/login/?error=session_conflict`). Mechanism: JWT `session_id` + `profiles.active_session_id` enforced through RLS and security-definer functions. | D20 |
| REQ-MOCK-04 autosave | **Granularity changed.** Immediate IndexedDB persistence plus a full server snapshot about every 120 s, on page-lifecycle events and shortly before the deadline. Cross-device recovery may lag by one interval. Deadline, idempotency and row-lock rules are unchanged. | D21 |
| REQ-COURSE-05 practice | Practice payloads may include answers/explanations in an entitled private R2 payload. Formal mock answer keys stay server-side only. | D23 |
| REQ-COURSE-02 / REQ-COURSE-03 / REQ-COURSE-04 | Behavior unchanged. PDFs stay in private R2; delivery is a short-lived presigned GET after authorization. The signing location is decided by a spike, with Worker signing as fallback. | D22, D24 |
| REQ-MOCK-03 admin, §7 item 4 | **Django Admin is no longer the production admin.** Operator-only local use is allowed during migration. **Final approach decided 2026-09-30: an in-app, browser-operated owner CMS (§3.9, REQ-CMS-01…10). It is release-blocking and a handover gate.** | D25, D25.1 |
| **REQ-CMS-01…10 (new, §3.9)** | **Post-freeze requirement, relayed 2026-09-30 by the project lead as client-confirmed from a client call transcript** (the transcript is not stored in this repo). The owner runs the content business from a web CMS with no developer, SQL, Git, shell, R2-console or manual database work. Complete only when the browser acceptance journey (REQ-CMS-10) passes. | D25.1 |
| §7 item 1 deployment mechanism | **Superseded:** versioned CI deploys; database migrations need manual approval | D18.3 |
| §7 item 3 profile fields | **Amended:** `profiles` = user, `username` (display only), `active_session_id`, `phone_number` | D19, D20 |
| Attempt data retention | No destructive deletion approved. Compact summary in Postgres; optional R2 archive; deletion only after a client-confirmed retention policy. | D28 |
| **REQ-PAPERS-01…07 (new, §3.8)** | Previous Papers imported from Google Drive into private R2 with metadata in Supabase. **Access tier is Open and fails closed until decided.** | D29 |
| NFR-07 maintainability | Intent unchanged; Django/Docker wording superseded | D18, D30 |
| Everything else (REQ-WEB-01…06, REQ-DASH-01…04, REQ-COURSE-01, REQ-MOCK-01/02/05, REQ-PAY-01…03, REQ-OPS-03/04, NFR-02/05/06) | **Unchanged in behavior.** Only the implementing technology changes. | — |

## 1. Source Documents

All requirements below are derived exclusively from these three documents (Google Drive, folder "Finance psu guide"), plus the tech stack and 14-day delivery constraint given directly by the client in this session:

| Document | File ID | Role |
|---|---|---|
| `Finance_PSU_Invoice_Vasu_With_Fee_Breakdown.pdf` | `1LPl2TTTVfYYEaJn5NYc-L79B0e6mAZ-T` | Commercial scope — the contractual deliverable list and fee breakdown |
| `Finance PSU Guide workflow.docx` | `1MDUsMe0QLk8licrACyToA5BSO-C3vv4v` | Functional workflow — page-by-page and step-by-step behavior |
| `technical_stack_specification.pdf` | `13NBxRfx-Llq5t8L2HAzCqFZ37cIw2RGP` | Approved technology stack (client-confirmed; see DECISIONS.md for why the other two stack drafts found in Drive were rejected) |

**Client:** Vasu (billed party) · **Developer:** Sasisundar (sasisundhar2211@gmail.com) · **Invoice:** #2026-001, dated 11 Sep 2026, due on handover · **Total fee:** INR 25,000 (one-time) · **Delivery window:** 14 days (constraint stated by the client in this session; no start date given — see §4 NFR-05).

## 2. Project Summary

Finance PSU is an online learning and mock-test platform for PSU/government accounting exam candidates (AAI, SPMCIL, CONCOR, MECL, PFRDA, CMA, etc.). Students browse and purchase courses, read protected PDF study material in-browser (no download), and take timed MCQ mock tests. *[Target superseded by D27: 4,000–5,000 concurrently-online users for the Phase 9 architecture]* Historical target: 10,000 concurrent users (capacity to be verified by load testing before launch at that scale, per the invoice — not a hard guarantee at handover).

## 2.1 Top-Level Product Principles

Four top-level principles the client has explicitly confirmed govern this build. Each is detailed elsewhere in this document and cross-referenced rather than duplicated here:

- **Capacity** — *[Superseded by D27: 4,000–5,000 concurrently-online users, verified by production-like load testing; zero recurring cost while within free-tier quotas]* Historical: 10,000 concurrent users is the production target, subject to verification by load testing before launch at that scale, not an unconditional guarantee (NFR-01, REQ-OPS-04).
- **Single active session** — one `User` account has exactly one active authenticated session at a time; a successful login elsewhere invalidates the prior session on its next request, identically whether either session is local-credential or Google-authenticated (REQ-ACC-02, REQ-ACC-03).
- **Protected PDFs** — no normal Download control is ever exposed in the viewer; printing is intentionally permitted (client-approved post-freeze change, DECISIONS.md D15); text-copy deterrence remains (REQ-COURSE-03).
- **Long-term maintainability** — the system favors supported/LTS software, routine upgrades, and a simple, conventional, portable architecture over a 5–10 year operational lifetime, rather than freezing today's exact versions (NFR-07, DECISIONS.md D16).

## 3. Functional Requirements

Each requirement is tagged **[Confirmed]** (stated explicitly in a source document), **[Resolved implementation baseline]** (a specific implementation choice settled by client freeze or engineering decision where the source document didn't specify one — see DECISIONS.md), **[Assumption]** (reasonable inference needed to make a confirmed requirement buildable, not explicitly stated, not yet elevated to a resolved baseline), or **[Client-approved post-freeze scope addition]** (new scope, or a change to previously-frozen scope, the client explicitly approved *after* the `docs-baseline-v1` freeze — never a silent reinterpretation of a frozen item; currently REQ-ACC-04, the REQ-COURSE-03 print-policy change (DECISIONS.md D15), NFR-07 (DECISIONS.md D16), and the owner CMS, REQ-CMS-01…10 (§3.9, DECISIONS.md D25.1, client-confirmed 2026-09-30)). **There are currently no unresolved/open requirements in the frozen baseline** — §7 records the resolution history for what was originally open, not a live open-items list (DECISIONS.md D9–D12); post-freeze additions/changes are tracked separately via this tag rather than reopening §7.

### 3.1 Public Site & Navigation (Invoice: "Website & Student Experience", INR 3,500)

- **REQ-WEB-01** [Confirmed] Homepage with header navigation: Logo (→ home), Courses, Mock Tests, Blog, Support/Chat, Login/Signup.
  *Acceptance:* All six nav items present and route correctly on desktop and mobile.
- **REQ-WEB-02** [Confirmed] Support/Chat link redirects to the client's WhatsApp group/support link.
  *Acceptance:* Clicking Support opens the WhatsApp link in a new tab.
- **REQ-WEB-03** [Resolved implementation baseline — client-retained during planning; provenance fix, DECISIONS.md D10 item 10] Course Listing page: cards showing image/thumbnail, name, short description, price, duration, PDF/chapter count, MCQ count, mock test count, "View Details" and "Enroll Now" buttons.
  *Provenance note:* the workflow doc's own wording is "Each course card **can contain**:" — an illustrative example, not a mandatory list. The build retains the full illustrative list as its actual baseline (nothing here was dropped), but the tag reflects that this is a client-retained implementation choice, not something the source document flatly mandated.
  *Acceptance:* Each published course renders a complete card with all listed fields. Mock test count is derived from `CourseMockTest` (DATA_MODEL.md) — see REQ-MOCK-05.
- **REQ-WEB-04** [Confirmed] Course Details page: name, full description, thumbnail, subjects/topics covered, study-material/PDF/MCQ/mock-test counts, validity options (e.g. 3/6/12 months), pricing per plan, "Enroll Now" CTA.
  *Acceptance:* Selecting a validity plan updates displayed price before enrollment.
- **REQ-WEB-05** [Confirmed] Blog: listing page and detail page for articles/study updates.
  *Acceptance:* Published blog posts are listable and individually viewable via a permalink.
- **REQ-WEB-06** [Confirmed] Responsive, mobile-friendly UI built with Bootstrap and lightweight JavaScript (no heavy SPA framework).
  *Acceptance:* All pages usable at 360px–1920px widths via manual QA across common breakpoints. No source document specifies a numeric performance/usability score target, so none is asserted here.
- **REQ-WEB-07** [Confirmed] Login/Signup pages, reachable from nav and from the enrollment flow.
  *[Login identifier superseded by D19: email + password; username is a display identity only]* *Acceptance:* A logged-out user attempting "Enroll Now" is routed to Login/Signup, then returned to checkout on success (per workflow doc §5). **[Client-approved post-freeze scope addition — REQ-ACC-04, DECISIONS.md D14]** Both the Login and Signup pages present the local username/password form **and** a "Continue with Google" option, side by side — deliberate redundancy for account portability, not a replacement of one by the other; every existing local-auth feature (signup, login, logout, password reset) continues to work exactly as before Google login was added.

### 3.2 Student Dashboard (Invoice: "Website & Student Experience")

- **REQ-DASH-01** [Resolved implementation baseline — client-retained during planning; provenance fix, DECISIONS.md D10 item 10] Dashboard overview: purchased courses, purchased mock tests, recently accessed course, course progress (%), completed topic count, upcoming/available mock tests.
  *Provenance note:* the workflow doc says the dashboard "should display an overview of all purchases" (firm) but then introduces the specific field list with "**It can show:**" — illustrative, not mandatory. The build implements the full illustrative list as its baseline; tag reflects that as a retained choice, not a flat source mandate.
  *Acceptance:* Figures match the student's actual enrollment and attempt records. Course progress (%) and completed topic count are computed from `UserChapterProgress` (DATA_MODEL.md) — `is_completed=True` rows for that course ÷ total chapters in the course. **"Recently accessed course"** is derived from the same table: the `course` belonging to whichever `UserChapterProgress` row has the latest `last_accessed_at`, **restricted to courses the student currently has an active (non-expired) `Enrollment` for** (DATA_MODEL.md, API.md §3) — this was previously unspecified (no field tracked access time), and the active-enrollment restriction is itself a correction from a later pass (DECISIONS.md D11.5): an expired course must never surface as "recently accessed" merely because its access history is newest. If no accessed course currently has active access, the field is empty/null.
- **REQ-DASH-02** [Confirmed] "My Courses" section lists only courses the student has purchased; each links to "Continue Learning".
  *Acceptance:* A course not purchased by the logged-in student never appears or is reachable via direct URL (see REQ-COURSE-04).
- **REQ-DASH-03** [Confirmed] "My Mock Tests" section lists only mock tests the student has purchased.
  *Acceptance:* Same isolation guarantee as REQ-DASH-02.
- **REQ-DASH-04** [Confirmed] Profile section (named explicitly in the invoice: "Student Dashboard with My Courses, My Mock Tests and Profile"; not detailed in the workflow doc).
  *Acceptance:* *[Under D19/D20: `profiles.phone_number` and the account email from `auth.users`; password change via Supabase Auth]* [Resolved — §7 item 3] Profile displays the account's phone number (`UserProfile.phone_number`, editable) and the account email (from the base `User` model); password changes go through django-allauth's own security forms rather than a custom flow.

### 3.3 Courses & Protected Study Materials (Invoice: INR 4,000)

- **REQ-COURSE-01** [Confirmed] Course → Book/Subject → Chapter/Topic hierarchy ("book-style" library interface).
  *Acceptance:* A purchased course opens as a list of books; each book opens to a list of chapters. [Resolved — DECISIONS.md D10 item 11] `Chapter` is the persisted leaf content/topic unit for this build — the invoice's "chapter/topic" and the workflow doc's interchangeable use of the two terms are both represented by the single `Chapter` model (DATA_MODEL.md); there is no separate `Topic` table, and none is silently implied anywhere else in this doc set.
- **REQ-COURSE-02** [Confirmed] In-site PDF reader per chapter: page navigation, zoom in/out, fullscreen.
  *Acceptance:* A student can open any chapter's PDF, navigate all pages, zoom, and go fullscreen without leaving the site. Chapter PDFs reach R2 via an admin-only upload path (*[Django Admin placement superseded by D25; the path is now the owner CMS upload, REQ-CMS-03/09]* Django Admin, boto3, private bucket — API.md §7); no public PDF URL is ever generated.
- **REQ-COURSE-03** [Confirmed baseline for no-download/text-copy deterrence; **print policy is a client-approved post-freeze change, DECISIONS.md D15, superseding the print-blocking baseline previously set in D11.6**] No normal download control, and no text copy: no download button; normal browser download/save is not offered by the reader UI; the canvas-rendered text layer's copy/select is unbound. **Printing is intentionally permitted** — the reader does not intercept or block the browser/OS print action.
  *Provenance split:* the invoice/workflow doc mandate only "no normal download button" / online-only viewing. The approved technical stack additionally describes stripping text-copy paths, which remains part of this build's scope; don't read this line as "the invoice mandated text-copy blocking" either — it didn't. Printing was originally included in that same stripped-paths description and blocked accordingly (D9/D11.6); the client explicitly reversed that specific piece after the `docs-baseline-v2` freeze (DECISIONS.md D15). The no-download-button requirement is unchanged and remains invoice-mandated.
  *Acceptance:* No download control is present in the viewer; the PDF is not linked as a direct downloadable file; a print control is present and usable in the reader, with no print interception applied (no `beforeprint` blocking, no canvas-blanking before printing); selecting/copying text out of the viewer does not work (PDF.js text layer disabled, or its `user-select` and `copy` event explicitly unbound). **Accepted limitation (DECISIONS.md D15):** because printing is enabled, the browser/OS print dialog's own "Save as PDF" destination cannot be reliably prevented — this is not asserted as blocked anywhere in this doc set. *(Note: this remains deterrence, not DRM — see SECURITY.md §5 for the residual risk this build does and does not cover.)*
- **REQ-COURSE-04** [Confirmed] Course access is scoped strictly to what the student purchased (per validity plan).
  *Acceptance:* Expired-validity or non-purchased courses return an access-denied state, not the content.
- **REQ-COURSE-05** [Confirmed] Topic-wise MCQ practice as course content, distinct from a formal Mock Test: course listing/detail pages show an "MCQ count" separately from a "mock test count", and the example course card in the workflow doc lists "Topic-wise MCQs" and "Mock Tests" as separate bullet points.
  *Acceptance:* [Resolved — §7 item 8] Both draw from the same `Question` table. Practice MCQs are accessed per-chapter, are untimed, and give immediate per-question (correct/incorrect) feedback on option selection — no attempt record, no timer, no autosave. Mock Tests remain the timer/autosave/deferred-results flow (REQ-MOCK-01).

### 3.4 Accounts & Security (Invoice: INR 3,500)

- **REQ-ACC-01** *[Mechanism superseded by D19: Supabase Auth, email as login identifier, "Confirm email" mandatory; behavior unchanged]* [Confirmed] Login/Signup with credential-based auth, email verification, and account recovery (password reset). The approved stack doc names "email confirmations" as part of django-allauth's role — this is registration email verification, not just password-reset email, and both must be tested explicitly (TESTING.md), not just the latter.
  *Acceptance:* A user can sign up, log in, log out, and reset a forgotten password via email. **[Resolved implementation baseline — production security decision, DECISIONS.md D11.6]** A newly signed-up user **cannot log in** until they click the verification link sent to their email (`ACCOUNT_EMAIL_VERIFICATION = "mandatory"`, DATA_MODEL.md `User`, SECURITY.md §3). *Provenance correction:* the approved stack doc says django-allauth performs "email confirmations" — it does not itself specify *mandatory* (block-login-until-verified) verification; that specific mode is an engineering decision made to satisfy the requirement meaningfully, not a stack-doc mandate. Previously mislabeled `[Confirmed]` on that basis — corrected this pass.
- **REQ-ACC-02** [Confirmed] One independently active login session per account ("single active session" / one-device enforcement) to reduce account sharing.
  *Acceptance:* Logging in on a second device/browser invalidates the first session; the first session's next request is treated as unauthenticated.
- **REQ-ACC-03** *[Mechanism superseded by D20: on `session_conflict` the client clears its local session and redirects to the same route; semantics and route unchanged]* [Confirmed — §7 item 2; route corrected this pass, DECISIONS.md D17] When a session is invalidated by a new login elsewhere, the displaced session's next request triggers `request.session.flush()` + Django `logout()`, then a redirect to `/accounts/login/?error=session_conflict` — the canonical allauth login route (`path("accounts/", include("allauth.urls"))`, API.md §1); no separate `/login/` route exists or is introduced.
  *Acceptance:* The displaced browser, on its next request after being kicked out, lands on the login page with the `session_conflict` error state — never a silent failure or an unauthenticated 500/403.
- **REQ-ACC-04** *[Implementation superseded by D19: Supabase Google provider, Supabase callback URL, Supabase identity linking for verified emails only; additive-only and Google-only rules unchanged]* [Client-approved post-freeze scope addition — DECISIONS.md D14] "Continue with Google" is added as an additional, optional login/signup method, on top of the existing local username/password flow, which remains fully in place and unchanged.
  *Required behavior:*
  - **Additive only.** Local signup, local login, and password-reset via email (REQ-ACC-01) are not removed, degraded, or hidden — "Continue with Google" appears alongside them, not instead of them.
  - **Google is the only added social provider.** No GitHub, Facebook, Apple, or Microsoft login is introduced by this change.
  - *[Superseded by D19: `auth.users` + `profiles`; still no custom identity table]* **Stock Django `User` model, unchanged.** No custom `AUTH_USER_MODEL` is introduced to support Google login — DATA_MODEL.md `User` stands as-is; django-allauth's own `socialaccount` framework links a Google identity to a stock `User` row (DATA_MODEL.md, new note this pass).
  - **Finance PSU's own Postgres database remains the system of record** for the account — a Google login authenticates *into* a Finance PSU `User`, it does not move any account data to Google or make Google the source of truth for anything beyond the identity assertion itself (verified email + name) used at sign-in.
  *Acceptance:* A student can sign up or log in equally well via local credentials or via "Continue with Google"; disabling/removing Google login at any future point would not strand any account that also has local credentials set. See SECURITY.md §3, API.md §1, DEPLOYMENT.md §3–4, TESTING.md for the full implementation baseline.

### 3.5 MCQs, Mock Tests & Administration (Invoice: INR 4,000)

- **REQ-MOCK-01** [Confirmed] MCQ practice and mock-test workflows with timing (countdown), autosave of answers during the attempt, scoring, and results.
  *Acceptance:* A student can start a timed mock test, have in-progress answers preserved if the browser is closed and reopened before time expires, submit (manually or on timeout), and see a score/result.
- **REQ-MOCK-02** [Confirmed] Mock Test listing and detail pages, purchasable independently (workflow doc shows a distinct "Mock Tests" nav item and purchase flow, paralleling courses).
  *Acceptance:* A student can browse, purchase, and access mock tests the same way as courses.
- **REQ-MOCK-03** *[Admin tooling superseded by D25; delivered through the owner CMS, REQ-CMS-05/06/08 (D25.1)]* [Confirmed] Admin controls for questions, tests, course content, and student access.
  *Acceptance:* An admin can create/edit/delete questions, assemble them into a mock test, manage course content, and view/adjust a given student's access.
- **REQ-MOCK-04** *[Granularity superseded by D21: immediate IndexedDB persistence plus a complete server snapshot about every 120 s, on page-lifecycle events and shortly before the deadline; cross-device recovery may lag by one interval; the deadline, idempotency and lock-first rules below are unchanged and still required]* [Assumption] Auto-save persists to the server periodically during an attempt (not only client-side), so a lost/crashed browser session does not lose answers already auto-saved. *(Source docs say "autosave" without specifying client-only vs server-synced; server-synced is required to make the guarantee meaningful — flagged in DECISIONS.md.)* **Server-authoritative deadline enforcement (this pass, DECISIONS.md D10):** the server's own clock — not the client's — determines when `started_at + time_limit_minutes` has passed; no answer can be saved and no score can include an answer accepted after that point (API.md §5).
  *Acceptance:* An autosave call sent after the deadline is rejected, not saved; the attempt is auto-finalized (scored from whatever was saved before the deadline) on whichever mutating request first arrives after it expires — no background worker is used (no Celery/Redis, consistent with the approved stack). Submitting twice returns the same stored score both times; it never rescores. **Concurrency (corrected this pass, DECISIONS.md D11.2):** every autosave/submit call locks the `Attempt` row (`select_for_update()` inside `transaction.atomic()`) before checking `submitted_at` or the deadline, so two near-simultaneous requests on the same attempt serialize through Postgres rather than racing — this is what makes the "rejected after deadline" and "submit twice = same score" guarantees hold under real concurrency, not just the common single-request case.
- **REQ-MOCK-05** [Confirmed] A purchased **course** also grants access to that course's included formal Mock Tests — the workflow doc lists "Notes / MCQs / Mock Tests" as what a course purchase unlocks, on top of Mock Tests being independently purchasable (REQ-MOCK-02). Represented by `CourseMockTest` (DATA_MODEL.md), a course↔mock-test join distinct from the standalone `MockTestEnrollment` path.
  *Acceptance:* A student may access a given Mock Test if they have a standalone `MockTestEnrollment` for it, **or** an active, non-expired course `Enrollment` where that Mock Test is linked via `CourseMockTest` — evaluated by one centralized `can_access_mock_test(user, mock_test)` helper (API.md §4), never re-implemented per view. [Assumption, not client-frozen] Standalone-purchased tests surface under "My Mock Tests"; course-included tests surface from inside their purchased course — flagged explicitly as an assumption since no source document specifies the UX split (API.md §4).

### 3.6 Payments & Access (Invoice: INR 2,000)

- **REQ-PAY-01** [Confirmed] Razorpay checkout supporting UPI, cards, net banking, and wallets (per workflow doc payment-method list).
  *Acceptance:* All four payment method categories are selectable at checkout via Razorpay's own UI.
- **REQ-PAY-02** [Confirmed] Server-side payment verification before granting course/test access — no access is granted on client-reported success alone.
  *Acceptance (corrected in D10 and D11.1 — see DECISIONS.md D11.1):* Access is only granted after the backend independently verifies the Razorpay webhook signature against the **raw request body**, confirms the webhook `event` is exactly `"payment.captured"` (any other event, including `payment.authorized`, is ignored — a `payment.authorized` webhook can carry a payment entity whose *status* already reads `"captured"`, so status alone is not a safe signal), **and** confirms `payload.payment.entity.status == "captured"` — **both** conditions required, not either alone. Only then does it look up the local `Order` by **`razorpay_order_id`** (set at order-creation time, *before* checkout — never by `razorpay_payment_id`, which doesn't exist to look up by on a first delivery). Processing is wrapped in `transaction.atomic()` with the `Order` row locked (`select_for_update()`). *[Under D18 the same guarantee is one Postgres transaction with `SELECT … FOR UPDATE` inside a server-only database function called by the webhook Worker; semantics unchanged.]* The payment's amount and currency are validated against the immutable, server-set `Order.amount_paise`/`Order.currency` — a mismatch grants nothing. Duplicate webhook deliveries for the same already-verified `Order`+`razorpay_payment_id` are idempotent (return 200, write nothing); a *conflicting* payment id arriving for an already-verified `Order` grants nothing further and is logged as an anomaly rather than silently accepted. Unique DB constraints (DATA_MODEL.md §3: `Order.razorpay_order_id`, `Order.razorpay_payment_id` where set, and `unique(order)` on both `Enrollment` and `MockTestEnrollment`) back this up at the schema level, not just in application logic.
- **REQ-PAY-03** [Confirmed] Automatic access mapping immediately after verified successful payment (course/test appears in the student's dashboard without manual admin action).
  *Acceptance:* Within the same session, a successful payment is followed by the purchased item appearing under My Courses/My Mock Tests.

### 3.7 Cloud Release, QA & Handover (Invoice: INR 5,000)

- **REQ-OPS-01** [Confirmed] Production deployment to the approved stack (see ARCHITECTURE.md). *[Approved stack amended by D18: Cloudflare Pages + Supabase + Workers + R2.]*
- **REQ-OPS-02** [Confirmed] Automated backups (nightly, encrypted). *[Mechanism superseded by D26: GitHub Actions with a read-only export role → encrypted dump → dedicated R2 backup bucket; no SSH; monthly restore rehearsal.]* *(Corrected in D10/D11 — the backup logic lives entirely inside a dedicated `backup` Compose service, triggered by `docker compose -f docker-compose.prod.yml run --rm backup backup` over SSH — not an ad-hoc host script. See DEPLOYMENT.md §5.)*
- **REQ-OPS-03** [Confirmed] Security checks before go-live (see SECURITY.md).
- **REQ-OPS-04** [Confirmed] Load testing to validate behavior under concurrency before launching at the *[D27: 4,000–5,000 concurrently-online]* (historically 10,000-user) target; the invoice explicitly frames final capacity as something to be *verified*, not pre-guaranteed.
  *Acceptance:* [Resolved timing — §7 item 6] The load test runs immediately post-handover, as an operational gate before public marketing/registration launch — not required within the 14-day build window. Per the invoice's own language, capacity is *verified* through this simulated load test, not guaranteed by design; no source document specifies numeric pass/fail thresholds, so none is asserted here (an earlier draft of this document proposed specific latency/error-rate numbers on its own initiative — retracted per client instruction; see DECISIONS.md D7).
- **REQ-OPS-05** *[Restated by D30: client owns every production account; no Linux/SSH/Docker/Postgres administration after handover; a client-operable admin workflow (D25), usage visibility and exceptional-event runbooks are handover prerequisites]* [Confirmed] Full handover: source code, deployment setup, and administrator access delivered to the client for independent future ownership/operation, using portable, standard (non-proprietary-lock-in) technology.

### 3.8 Previous Papers (client-approved post-freeze scope addition — DECISIONS.md D29)

Tag for every item below: **[Client-approved post-freeze scope addition]**. None of these is an invoice line item. The source is Google Drive folder `1oqTwXJkogmD1SEoXQlE1lj0hQ_QN52TX`.

- **REQ-PAPERS-01 Source and provenance.** Drive is an import source only, never a production serving path. Every imported file keeps its Google Drive file ID and original filename. Source bytes are preserved exactly: watermarked files (`*-watermark.pdf`) are never modified or stripped. No metadata that isn't present in the source is invented (no year, exam, organization, subject or page count).
  *Acceptance:* for every row, the SHA-256 of the R2 object equals the SHA-256 of the Drive source, and the stored filename equals the Drive filename.
- **REQ-PAPERS-02 Storage split.** PDF bytes are stored only in private R2 under `previous-papers/`, at a deterministic, collision-safe key. Supabase stores metadata only; no PDF bytes are ever stored in Postgres.
  *Acceptance:* the schema has no binary/large-object column; the bucket is not publicly readable.
- **REQ-PAPERS-03 Numbering.** Duplicate paper numbers are supported (Paper 90: `Paper 90.pdf` and `Paper 90_NLC.pdf`). Missing numbers (Paper 30) are valid and never block import. Filenames that can't be parsed are imported with an empty paper number and flagged in the report.
  *Acceptance:* both Paper 90 files are imported as separate records; the missing 30 appears only as a report observation.
- **REQ-PAPERS-04 Importer.** Idempotent and safe to rerun. A dry-run mode performs zero writes. Each file is verified for Drive size, Drive MD5, PDF header and SHA-256 before and after upload. A failure on one file never corrupts or aborts the rest, and the metadata row is written only after the R2 object is verified.
  *Acceptance:* a rerun over unchanged sources makes no uploads and no row changes; an injected checksum failure fails only that file.
  *(D25.1 note: the importer migrates the existing Drive set once. It does not meet the client's ongoing need to add papers after launch; REQ-CMS-04 does.)*
- **REQ-PAPERS-05 Reconciliation report.** Every run reports: Drive file count and bytes; R2 object count and bytes; Supabase metadata count and bytes; failures; duplicates (same number, same content, same filename); missing-number observations; unparseable names; superseded or orphan objects.
  *Acceptance:* against the known inventory (128 PDFs, about 564.6 MB, Paper 30 absent, Paper 90 duplicated), a successful run reports equal Drive, R2 and Supabase counts and byte totals, with zero failures.
- **REQ-PAPERS-06 Listing.** The listing is lightweight and pagination-ready (keyset on paper number then id) and exposes display fields only, never the Drive ID, storage key or checksums. Its access policy is defined separately from file-byte delivery.
- **REQ-PAPERS-07 Delivery and access.** Bytes are delivered directly from R2 after the D24 authorization step, into the protected viewer (no Download control; printing allowed per D15). *[Resolved by D25.2 item 3, 2026-09-30: an owner-editable per-paper policy (Public / Signed-in / Entitled), default Unpublished + Entitled.]* ~~The access tier is undecided; until it is decided, access fails closed.~~ Display defaults (resolved baseline): the title is the original filename without `.pdf`, and papers are unpublished until an admin publishes them.

### 3.9 Owner Content Management (CMS) (post-freeze requirement — DECISIONS.md D25.1)

**Provenance.** Relayed on 2026-09-30 by the project lead as a client-confirmed requirement taken from a client call transcript. The transcript itself is not stored in this repo. Not an invoice line item. It takes priority over production handover.

**Principle.** The Finance PSU owner logs into a supported web CMS and runs the content business **without developer help, SQL, Git, a shell, the R2 console or manual database edits**. The earlier out-of-scope line "content authoring tooling beyond basic admin CRUD" (§5) must not be read to exclude anything in this section.

Labels used below: **[Resolved implementation baseline]** marks an engineering choice made to build the requirement; it is not a client mandate and may be changed by the client.

- **REQ-CMS-01 Courses / exam packages.** The owner can create a course or package; rename and edit it; set its description and thumbnail image; set its price and validity (REQ-CMS-07); publish and unpublish it; and archive or delete it safely. Future exam-specific packages are created the same way, with no code change.
  *Acceptance:* an exam-specific package created in the browser appears in the public catalogue once published, and disappears when unpublished, with no deployment.
- **REQ-CMS-02 Content hierarchy.** Course → Subject/Book → Chapter/Topic → Resource (consistent with REQ-COURSE-01; `Chapter` stays the single leaf unit). The owner can add, edit, delete and reorder subjects and chapters at any time.
  *[Resolved implementation baseline]* A subject can be attached to more than one course, so shared material is linked rather than copied (the existing CL-09 reuse rule).
  *Acceptance:* a reorder in the CMS changes the order a student sees on the next page load.
- **REQ-CMS-03 Document resources.** At minimum these types: Study Material / Notes; Summary / Summarized Sheet; Mind Map; Previous Paper; Other PDF/document. Each resource has a title, type, optional description, file, published state and display order. The owner can upload, replace the file, publish, unpublish, reorder, and delete or archive safely. Files stay in private R2; the database stores metadata and object keys only; there is never a permanent or public premium-file URL (D11.4, D22, D24).
  *[Resolved implementation baseline]* Delete means archive (hidden from students, restorable) for anything that was ever published or linked; permanent deletion is allowed only for a never-published, unlinked draft. A replaced file gets a new object key; the previous object is kept, not overwritten (same rule as D29's importer).
  *Acceptance:* after a file replacement, a student who opens the resource gets the new file; the old object key is never served again.
- **REQ-CMS-04 Previous papers (ongoing).** The owner can upload new previous papers at any time; enter and edit the paper name, the exam/organization and the exam date or year **where known** (all optional except the name; nothing is invented, D29); publish, unpublish, replace, and delete or archive. Duplicate paper numbers remain allowed (D29). The one-time Drive importer (REQ-PAPERS-04) does not satisfy this requirement.
  *Access (D25.2 item 3, 2026-09-30):* each paper has an owner-editable access policy: Public, Signed-in or Entitled. New uploads default to Unpublished + Entitled.
- **REQ-CMS-05 Practice MCQs.** The owner can manually create, edit and delete questions with their options, correct answer and explanation, and attach them to a chapter/topic. Practice keeps the existing immediate feedback behavior (REQ-COURSE-05: on selection, correct/incorrect plus the explanation, as in the Django reference). No bulk or AI question importer (§5) unless separately approved.
- **REQ-CMS-06 Mock tests.** The owner can create and rename a mock test; classify it as subject-wise or exam-wise; add, edit and remove questions; set its duration; configure marks, negative marks and attempt rules; publish and unpublish it; and link it to one or more courses/packages (REQ-MOCK-05). Formal mock answer keys stay server-side only (D23).
  *Configuration (D25.2 item 4, 2026-09-30):* no global marking scheme. Each test stores its question membership, duration, marks for correct/wrong/unanswered, allowed attempts, and result and solution visibility timing. These are validated server-side; scoring is server-authoritative, and mock questions are separate from practice questions so their keys never reach a practice payload.
- **REQ-CMS-07 Pricing.** Nothing about price is hard-coded. The owner sets and updates the course/package price, the standalone mock-test price, the validity period, and whether each is on sale. Razorpay order creation always reads the current authoritative server-side pricing record and never trusts an amount from the browser (REQ-PAY-02). A price change never alters an order that already exists (`Order.amount_paise` stays immutable).
- **REQ-CMS-08 Other owner functions.** Blog create, edit and publish (REQ-WEB-05); student lookup; viewing a student's current access; manually granting, revoking or adjusting access within the existing access model (course and mock-test entitlements with validity); and visible publish status for every item.
  *[Resolved implementation baseline]* A manual grant is recorded as its own source (never a payment), with the acting owner, time and reason, in the audit log.
- **REQ-CMS-09 Security.** A dedicated owner/admin authorization boundary, checked server-side on every CMS request with the current single-session nonce (D20/D31.2). Students can never reach a CMS endpoint or private CMS data. Every upload endpoint requires owner authorization; validates the allowed file type by content signature, not just the name; enforces configured size limits before and after parsing; generates safe, collision-free object keys on the server; never accepts a browser-supplied object path; keeps buckets private; and never exposes storage credentials.
  *[Resolved implementation baseline]* Allowed types: PDF for resources; JPEG, PNG or WebP for thumbnails.
  *Setup note:* granting the client's own account owner status is a one-time provisioning step done at environment setup (as with any account creation). It is not part of the owner's routine work.
- **REQ-CMS-10 Browser acceptance journey (completion gate).** REQ-CMS is **not complete** until a client-style owner account performs this whole journey in a browser, and it passes: create course → set name, price and validity → create subject → create chapter → upload Study Material → upload Summary → upload Mind Map → publish → upload a new Previous Paper → create a practice MCQ → create, link and publish a mock test → grant access to a test student and check it → the student sees exactly the published resources they are entitled to → the owner replaces a resource → the student sees the replacement. No SQL, shell, Git edit, developer action or provider-console action may be needed at any step.
  *Acceptance:* automated tests where practical, plus a hosted end-to-end run of the full owner journey on `cms-dev`, with evidence recorded. CRUD endpoints or database functions existing on their own do not count as completion.

### Owner analytics (client-approved post-freeze requirement, 2026-10-10; DECISIONS.md D38)

- **REQ-ANALYTICS-01 Owner analytics and feedback dashboard.** The owner opens `/admin/`, chooses **Analytics**, and sees aggregate usage, engagement, content, review, feedback and (optional, self-reported) demographic metrics for Today, Yesterday, the last 7 days, the last 30 days or a custom range. Metrics derived from records the platform already keeps (registrations, verified/unverified accounts, mock starts/completions, checkout starts, verified purchases, access grants, catalogue counts) work immediately. Metrics that need new usage events (visitors, sessions, page views, returning visitors, course views, resource opens, practice starts, active users) are collected first-party, only after the visitor opts in, and only once collection is explicitly enabled after the revised privacy wording is approved and live; until then the dashboard says "Analytics collection awaiting consent/policy activation". After the same activation (D38-13; until then neither offered nor accepted), signed-in, email-verified students can rate a course (1–5, optional text, one review per course, published only after owner moderation) and send feedback (category + message, rate-limited); students may optionally state an age bracket, employment status and exam interest ("Prefer not to say" always available; never required for anything). The owner sees aggregates only; demographic buckets with fewer than 5 people are suppressed; nothing is invented or backfilled.
  *Acceptance:* owner analytics API anonymous 401 / student 403 / owner 200; SQL tests for validation, rate limits, aggregation, date ranges, unique sessions, retention, suppression, reviews and feedback; browser test of the Analytics tab (KPIs, filters, charts, empty states, mobile) and the consent control; hosted owner acceptance on `cms-dev`.

## 4. Non-Functional Requirements

- **NFR-01 Capacity** *[Superseded by D27: 4,000–5,000 concurrently-online users is the production target, accepted only after production-like load testing; not a guarantee; no claim of 5,000 simultaneous dynamic writes]* Historical: [Confirmed, soft target] 10,000 concurrent users is the target; explicitly subject to load-test verification, not a launch-blocking guarantee at handover (invoice wording).
- **NFR-02 Mobile performance** [Confirmed] Bootstrap-based responsive design; lightweight JS (invoice explicitly rules out a heavy JS framework).
- **NFR-03 Portability** *[Restated by D30: Postgres schema/data stay standard and exportable, R2 stays S3-compatible; Supabase Auth and Cloudflare Workers are accepted managed-service dependencies]* [Confirmed] "Standard technologies are used so the application remains portable" (invoice handover commitment) — reinforces the approved stack's own "zero vendor lock-in" framing (Cloudflare R2 is S3-API compatible; Postgres is standard).
- **NFR-04 Cost** *[Restated by D27: INR 0 recurring infrastructure cost while usage stays within current free-tier quotas of Cloudflare Pages/Workers/R2 and Supabase Free; if quotas or pricing change, the client chooses to reduce usage, change architecture, or pay the provider]* Historical: [Confirmed] Base infrastructure cost target is INR 0 (Oracle Cloud Always Free + Cloudflare free tier + R2 free tier), per the approved tech stack doc. Razorpay (2% txn fee) and any domain cost are pass-through, billed separately per the invoice's commercial notes.
- **NFR-05 Timeline** [Confirmed — stated directly by the client this session, not in the invoice/workflow docs] 14-day delivery window, covering feature development, integration, and baseline infrastructure setup. Load testing (NFR-01/REQ-OPS-04) is explicitly decoupled — it runs post-handover, not inside this window (§7 item 6). The window's calendar start date still isn't given, but no longer blocks anything as a result. The Django 5.2 LTS upgrade-planning note from the approved stack doc (DEPLOYMENT.md, new "Post-Handover Maintenance" section) is likewise explicitly outside this window — a maintenance note for 2028, not a handover blocker.
- **NFR-06 Security baseline** See SECURITY.md — HTTPS/HSTS, secure cookies, CSRF protection, encrypted backups, no secrets in source, R2 CORS restricted to production origins, and authenticated/personalized routes never edge-cached by Cloudflare (SECURITY.md §9, new this pass).
- **NFR-07 Long-term maintainability** *[Django/Docker wording superseded by D18; intent restated in D30]* [Client-approved post-freeze scope addition — DECISIONS.md D16] Finance PSU is intended to remain operable and upgradable for a 5–10 year lifetime. This does not freeze today's exact dependency versions — supported/LTS software and routine framework/security upgrades are expected over that period, on the same simple, conventional Django/PostgreSQL/Docker architecture already approved, with reproducible deployment, migration-backed schema changes, automated regression tests for critical behavior, and restore-tested encrypted backups. No new infrastructure is introduced to satisfy this principle.

## 5. Out of Scope

Explicitly excluded by the invoice's own commercial notes and by absence from all three source documents:

- Any feature or major scope change not listed in the invoice — requires separate discussion/approval before work begins (invoice, Commercial Notes).
- Software license fees for open-source components (none charged, per invoice).
- Domain registration, cloud hosting overage, payment-gateway fees, and email-provider charges beyond free tiers — billed separately by the relevant provider, not part of the INR 25,000 fee.
- The two alternative technology stacks found alongside the approved one (Fastify/Node+Valkey+Hetzner; Next.js/Vercel+Neon) — see DECISIONS.md.
- Forensic/dynamic watermarking of PDFs — present in one *rejected* stack draft, not in the approved stack spec or the invoice. **Provenance correction (DECISIONS.md D11.6), print policy since updated (DECISIONS.md D15):** PDF protection scope isn't all invoice-mandated — the invoice/workflow doc specify "no normal download button" / online-only viewing; the approved technical stack additionally describes stripping text-copy paths, which the current implementation baseline (REQ-COURSE-03) retains as the build's chosen scope, not because the invoice itself mandated it. Print stripping was originally part of that same scope but was reversed by explicit client decision after the v2 freeze — printing is now intentionally permitted.
- Native mobile apps — invoice specifies a responsive *website*, not iOS/Android apps.
- Multi-language/i18n — not mentioned anywhere in source docs.
- ~~Content authoring tooling beyond basic admin CRUD — no CMS or bulk-import tooling is specified.~~ *[Superseded 2026-09-30 by §3.9 / D25.1: the owner CMS is required and must not be read as excluded by this line. Bulk import remains excluded (next item).]* *(D25/D29 note: the Previous Papers importer, REQ-PAPERS-04, is a one-off operator migration/provenance tool for existing PDF files. It is not question-bank or content-authoring tooling, so this exclusion stands.)*
- Custom PDF tax receipt / GST ledger generation — payments rely on Razorpay's own automated email receipts (§7 item 7).
- Bulk/CSV/Excel/JSON question-bank import tooling — admin enters MCQs manually via Django Admin (§7 item 5). *[Still excluded. "Django Admin" here reads as "the owner CMS" under D25/D25.1 (REQ-CMS-05).]*

## 6. Resolved Since First Draft

Two items originally listed here as open were closed using material already read this session but outside the approved project folder (the two rejected stack drafts elsewhere in the client's Drive) — disclosed in full in DECISIONS.md so it's clear these are engineering-pattern cross-references, not additional requirements sources:

- *[Superseded by D18: no origin server; Cloudflare edge TLS to Pages/Workers, Supabase over HTTPS]* **Origin web/app server & TLS termination** — resolved to Nginx + Gunicorn behind Cloudflare Full (Strict). See DECISIONS.md D5.
- **Autosave persistence** — resolved to server-synced (REQ-MOCK-04 is now a firm default, not contingent on confirmation). See DECISIONS.md D4.
- **Load-test pass criteria** — an earlier draft proposed specific numeric latency/error-rate targets here on its own initiative; that proposal was retracted per explicit client instruction (DECISIONS.md D7, superseded). Standard is now just the invoice's own language: capacity is verified via simulated load testing before scale launch, with no numeric target prescribed by any source document.

## 7. Resolution of Initial Project Questions [Frozen Source of Truth]

All items from the original open-questions list (formerly §7 items 1–9) are frozen by direct client decision with the following technical architectures and commercial definitions. These supersede any assistant-proposed default stated earlier in this document or elsewhere in `/docs` — the other files have been updated to match and are cross-referenced below.

### Architecture & Operational Defaults

#### 1. Deployment Mechanism (Replaces Item 1) — *[Superseded by D18.3: versioned CI deploys, database migrations need manual approval, no SSH/VM]*
- **Resolution:** The deployment process is locked down as a clean, manual Git-and-Docker workflow on the host.
- **Implementation:** Deployment requires SSH access to the Oracle VPS, pulling updates via `git pull origin main`, running `docker compose -f docker-compose.prod.yml up --build -d`, and applying migrations through the container shell. Push-to-deploy via GitHub Actions is officially out of scope for this phase.
- **Applied in:** DEPLOYMENT.md §6.

#### 2. Single-Session Conflict User Experience (Replaces Item 2 / REQ-ACC-03) — *[Mechanism superseded by D20; UX and route unchanged]*
- **Resolution:** The user session conflict handler is explicitly defined.
- **Implementation:** The moment a concurrent session mismatch is detected by the middleware, the system immediately runs `request.session.flush()`, executes a clean Django `logout()`, and terminates the request by returning a strict redirect to `/accounts/login/?error=session_conflict` (route corrected this pass, DECISIONS.md D17 — allauth's mounted login route, not a separate `/login/` path).
- **Applied in:** ARCHITECTURE.md §3.2, REQ-ACC-03 below.

#### 3. Student Profile Fields Framework (Replaces Item 5 / REQ-DASH-04) — *[Amended by D19/D20: `profiles` = user, username (display only), active_session_id, phone_number]*
- **Resolution:** The database persistence model constraints are bound strictly to baseline entities.
- **Implementation:** The `UserProfile` model tracks only `user` (1:1 link), `active_session_key` (tracking hash), and `phone_number` (CharField, max_length=15, null=True, for transactional alignment). Password changes utilize the built-in, secure `django-allauth` security forms.
- **Applied in:** DATA_MODEL.md (`UserProfile`, replacing the earlier standalone `ActiveSession` model), REQ-DASH-04 below.

#### 4. Platform Administration & Content Management (Replaces Item 6) — *[Superseded by D25]*
- **Resolution:** The backend content control engine is locked to native toolsets.
- **Implementation:** The platform relies completely on the out-of-the-box **Django Admin Dashboard** (`django.contrib.admin`) for all CRUD data entry tasks (creating courses, uploading books, parsing chapters, attaching PDF keys, managing questions, blog posts, and viewing logs). No custom management panel will be built.
- **Applied in:** API.md §7.

#### 5. MCQ Question Bank Data Entry Operations (Replaces Item 8)
- **Resolution:** Question bank populating methods are restricted to native structures.
- **Implementation:** *[Tooling superseded by D25 ("the admin workflow"); manual-entry-only rule unchanged]* Admins will enter multiple-choice questions manually using standard creation grids inside the Django Admin panel. Bulk file importers (CSV, Excel, or JSON parsing engines) are explicitly excluded from this build phase.
- **Applied in:** DATA_MODEL.md `Question` entity note.

### Commercial & Business Context Definitions

#### 6. Load-Testing Schedule & Delivery Window (Replaces Items 3 & 4)
- **Resolution:** System launch timing gates are decoupled into specific milestone phases.
- **Definition:** The 14-day development lifecycle covers full feature development, integration execution, and baseline infrastructure setup. The high-volume concurrent user load-testing suite will be executed immediately post-handover, as an initial operational check gate before public marketing/registration goes live — not required to complete inside the 14-day window itself.
- **Note:** This settles *when* the load test runs. On *how* it's judged: no numeric pass/fail target is prescribed by any source document — an earlier draft proposed one on its own initiative and that has been retracted per explicit client instruction (DECISIONS.md D7). The standard is the invoice's own language: capacity is verified through simulated load testing before scale launch. The calendar start date of the 14-day window itself also still isn't given, but no longer blocks anything since the load test is decoupled from it.
- **Applied in:** REQ-OPS-04 below, TESTING.md §3.

#### 7. Billing Documentation & Transaction Invoicing (Replaces Item 7)
- **Resolution:** Transaction invoicing processes rely natively on payment gateway structures.
- **Definition:** The application relies on **Razorpay's automated email receipt dispatch system** to deliver transaction summaries and payment records to students. A custom, internal PDF tax receipt generation or GST ledger computation microservice is outside the scope of this project fee.
- **Applied in:** API.md §8 (removed from "Not Yet Specified" — now a confirmed exclusion), REQUIREMENTS.md §5 (Out of Scope).

#### 8. Practice MCQs vs. Formal Mock Exams (Replaces Item 9 / REQ-COURSE-05)
- **Resolution:** Study verification modules are bound to a single data engine layer.
- **Definition:** Both features draw from the same underlying `Question` table. However, **Mock Tests** are formal, timed examinations that use countdown timers, background autosaves, and deferred results. **Practice MCQs** are rendered as untimed, relaxed chapter companion modules that provide immediate green/red validation feedback directly upon option selection.
- **Applied in:** DATA_MODEL.md `Question` entity, API.md (new Practice MCQ endpoint), REQ-COURSE-05 below.

Nothing remains genuinely unresolved from the original nine items. Numeric load-test pass/fail thresholds are deliberately *not* prescribed (item 6 above, sub-note) — the client explicitly rejected an earlier assistant-proposed default; the invoice's own "verify via simulated load testing" language is the standard, not a gap.
