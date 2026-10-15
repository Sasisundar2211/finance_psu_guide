# Product Requirements Document — Finance PSU Guide

- **Status vocabulary and precedence:** [BUILD_CONTRACT_INDEX.md](BUILD_CONTRACT_INDEX.md).
- **Requirement text origin:** `docs/REQUIREMENTS.md` (line refs `L<n>`).
- **Decision origin:** `docs/DECISIONS.md`.
- **Production baseline:** RC7 `b13e91d`.

## 1. Product purpose

Finance PSU Guide is a paid exam-preparation website for candidates preparing for finance-cadre recruitment examinations at Indian public-sector undertakings, such as AAI, SPMCIL, CONCOR, MECL and PFRDA.

It sells time-limited access to:
- courses of study PDFs and chapter-wise MCQ e-books;
- practice MCQs;
- timed mock tests.

Delivery is through a protected in-site reader and test engine. The site owner runs it without developer involvement through an in-browser content manager (D25.1, D30).

## 2. Target users and roles

| Role | Definition | How the system identifies it |
|---|---|---|
| Anonymous visitor | Not signed in | No Neon Auth session |
| Student | Signed-in account with a verified e-mail and a current session | Neon Auth session + `profiles.active_session_nonce` matching the `x-psu-session` header (D31.2) |
| Entitled student | Student with an active entitlement (`revoked_at IS NULL` and `expires_at` NULL or in the future) to the course or mock | `cms.entitlements` / `cms.mock_entitlements`, or a course link via `cms.course_mocks` (REQ-MOCK-05) |
| Owner/admin | The site owner | A row in `cms.owners`, checked server-side by `cms_actor(…, owner=true)` with the current session (D25.1); no browser-supplied role |
| Service role (system) | Pages Functions/Workers | Postgres role `psu_worker`: EXECUTE on named functions only, never the DB owner (D31.3) |

## 3. Status summary

| Status | Requirements |
|---|---|
| IMPLEMENTED | REQ-WEB-01…07, REQ-DASH-02/03, REQ-COURSE-01…05, REQ-ACC-02/03/04, REQ-MOCK-01/03/04/05, REQ-OPS-01/03, REQ-PAPERS-02/07, REQ-CMS-01…09, NFR-02/03/06/07 |
| IMPLEMENTED_DISABLED | REQ-DASH-04 (phone part), REQ-MOCK-02 (purchase), REQ-PAY-02/03, REQ-OPS-02, REQ-ANALYTICS-01 (collection) |
| PENDING_EXTERNAL_ACCEPTANCE | REQ-ACC-01 (production e-mail delivery), REQ-PAY-01, REQ-CMS-10 |
| PENDING_CLIENT_APPROVAL | REQ-OPS-04, NFR-01, REQ-ANALYTICS-02 (branch), REQ-SUPPORT-01 (branch) |
| PLANNED | REQ-OPS-05; D41–D44 changes (branch, client-decided) |
| OPEN_DECISION | REQ-DASH-01 (CR-23), REQ-PAPERS-06 (CR-24), NFR-04 (CR-07); e-mail forwarding (CR-27, no REQ ID) |
| SUPERSEDED | REQ-PAPERS-01/03/04/05 (D37-2) |
| OUT_OF_SCOPE | NFR-05 (historical delivery window; not a build requirement); realtime notifications; items in §5 |

---

## 4. Modules

### 4.1 Public website

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-WEB-01 | Homepage with navigation | IMPLEMENTED |
| REQ-WEB-03 | Course cards | IMPLEMENTED |
| REQ-WEB-04 | Course details with validity plans | IMPLEMENTED |
| REQ-WEB-05 | Blog | IMPLEMENTED |
| REQ-WEB-06 | Responsive UI | IMPLEMENTED |

**User story.** As a visitor, I browse courses, mock tests, study materials and blog posts, and see real prices and contents before signing up.

**Business rules**
- Every displayed count, price and label comes from published database rows; nothing is invented (D36-3). No active plan shows "Pricing to be announced" with no checkout.
- The public catalogue is read live through cached Pages Functions with `public, max-age=30, s-maxage=60`; a publish is visible within about 90 s (D22.1).
- Announcements: at most 5 in their window, ordered by priority, shown as a homepage strip that rotates; no pop-ups (D36-1).
- The header is: Home, Courses, Mock Tests, Study Materials, Blog, Support (WhatsApp), Login/Signup. The signed-in links are Dashboard, My Courses and My Mock Tests. Admin appears only after the owner API returns 200 (CR-34).

**Acceptance criteria**
- All nav items route correctly at 360–1920 px. Production RC7 was checked at 375 px with no horizontal scroll.
- Each published course renders a card with image, name, short description, price, duration, PDF/chapter counts, MCQ count, mock count, "View Details" and "Enroll Now".
- On course detail, selecting a validity plan updates the displayed price before enrolment.
- Published blog posts are listable and viewable by permalink (`/blog/post/?slug=`).

**Dependencies:** Cloudflare Pages; `/api/courses`, `/api/catalog`, `/api/mock-tests`, `/api/blog`, `/api/announcements`, `/api/thumbs/*`; owner CMS publish state.

**Privacy/security:** Public responses carry no personal data. Personalised data is never served from a public-cached response.

**Explicit exclusions:** No SPA framework (NFR-02). No invented marketing counts.

**PLANNED (client decisions D41–D43, branch `content/aai-junior-executive-model-sets`, CR-21)**
- Homepage modules in order: 130+ Previous Papers (Coming Soon), Study Material (Coming Soon), Model Question Sets (Available → `/model-question-sets/`), Mock Tests (Coming Soon). Coming Soon cards are not links.
- Model Question Sets → Examination → question-set PDFs, text-only browsing pages.
- Label "AAI Junior Executive" pending client confirmation (CR-22).

### 4.2 Authentication

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-ACC-01 | Credentials, mandatory e-mail verification, reset | PENDING_EXTERNAL_ACCEPTANCE (production delivery test, CR-50) |
| REQ-ACC-02 | Single active session | IMPLEMENTED |
| REQ-ACC-03 | Session-conflict UX | IMPLEMENTED |
| REQ-ACC-04 | Continue with Google | IMPLEMENTED |
| REQ-WEB-07 | Login/Signup pages | IMPLEMENTED |
| D32 limiter | Per-account auth rate limiter | IMPLEMENTED (production promotion unrecorded, CR-42) |
| D35 phone OTP | Phone sign-in by OTP | IMPLEMENTED_DISABLED (D37-4) |

**User story.** As a student, I sign up with e-mail and password, or with Google. I verify my e-mail, sign in, reset my password, and stay signed in on one device at a time.

**Business rules**
- E-mail is the login identifier; the username is display-only and unique case-insensitively (D19).
- E-mail verification by link is mandatory before any session is issued: `claim_session` returns `unverified`, then 403 (D31).
- Google is additive only. It is the only social provider, with scopes `openid email profile` and PKCE. No provider tokens are stored. An unverified provider e-mail never reaches an existing account. Local e-mail/password login, signup and reset are never removed, degraded or hidden (D14, D19).
- Newest login wins. A displaced session's next protected request returns PSU01 and lands on `/accounts/login/?error=session_conflict` (D17, D20, D31.2).
- D32 limiter:
  - 5 forwarded attempts per 15 min per account and per trusted device;
  - cool-downs of 60→120→240→480→900 s;
  - e-mail 3/h and 10/day per recipient;
  - global 250 + 50 reset-only per day;
  - a capped request gets 429 with an accurate `Retry-After`;
  - a limiter failure fails closed with 503.
- Phone OTP sign-in (D35) is built, hidden and fail-closed until the client activates MSG91 + DLT (D37-4).

**Acceptance criteria**
- An unverified signup cannot sign in.
- Verification and reset e-mails arrive on production. This is an owner test and is the outstanding item.
- A second-device login invalidates the first.
- The displaced browser lands on the `session_conflict` login state, never a silent 401/403/500.
- Google sign-up and sign-in work equally with local accounts. A Google-created account and a local account with the same verified e-mail never duplicate.

**Dependencies:** Neon Auth (managed Better Auth) behind the `/api/auth/*` proxy (D31.1); Brevo SMTP configured in the Neon Console; Google OAuth client (client-owned).

**Privacy/security**
- Cookies are first-party `Secure; SameSite=Lax`.
- The proxy allow-lists paths and headers.
- No secrets in the browser.
- The limiter keys are HMACs; no e-mail address or phone number is stored by the limiter.

**Explicit exclusions:** Other social providers (GitHub, Facebook, Apple, Microsoft) without separate client approval; a custom identity table beyond `profiles`; Turnstile (D32-6 deferred).

### 4.3 Student dashboard / library

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-DASH-01 | Dashboard overview with progress figures | OPEN_DECISION (CR-23: no progress table exists) |
| REQ-DASH-02 | My Courses | IMPLEMENTED |
| REQ-DASH-03 | My Mock Tests | IMPLEMENTED |
| REQ-DASH-04 | Profile | IMPLEMENTED_DISABLED (the phone-number part depends on D35, which is off) |

**User story.** As a student, I see only what I bought, with its access expiry, and I can continue learning.

**Business rules**
- Lists show only active entitlements.
- "Access until <date>" is shown for finite access (D33-8).
- A non-purchased item never appears, and is never reachable by direct URL. The server refuses it: `my_courses`, `cms_can_read`, and `mock_start` returning 42501.

**Acceptance criteria**
- REQ-DASH-02/03 isolation holds under direct URL access.
- The profile shows username and account e-mail. Password change uses the reset flow.
- REQ-DASH-01 progress %, completed-topic count and "recently accessed" are not delivered. Status OPEN_DECISION until the owner decides to build progress tracking or drop the figures. Earlier compliance "PASS" claims for them MUST NOT be cited.

**Dependencies:** Data API RPCs `my_profile`, `set_username`, `my_courses`, `my_mock_tests`.

**Privacy/security:** All RPCs call `require_current_session()` first; responses are `no-store`.

**Explicit exclusions:** Practice progress tracking (D36-4).

### 4.4 Courses

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-COURSE-01 | Course → Subject → Chapter hierarchy | IMPLEMENTED |
| REQ-COURSE-04 | Purchase-scoped access | IMPLEMENTED |

**User story.** As an entitled student, I open a purchased course as subjects (books) and chapters.

**Business rules**
- Course ↔ Subject is many-to-many (`cms.course_subjects`). Chapter is the leaf (D10.11, D25.1).
- Access is decided only on the server by `cms_can_read`:
  - `public` — anyone;
  - `authenticated-free` — any signed-in actor;
  - `entitled` — an active entitlement to a course that links the asset or contains its subject.
- Uploads default to Unpublished + Entitled (D25.2(3)).

**Acceptance criteria:** An expired or non-purchased course returns access-denied, never content.

**Dependencies:** `cms.*` content tables; owner CMS.

**Privacy/security:** No R2 key is ever returned to a student. See §4.5 for delivery.

**Explicit exclusions:** A separate Topic table; per-chapter "Book" entity.

### 4.5 Chapters/topics and document resources (MCQ_PDF, STUDY_PDF, PAPER_PDF)

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-COURSE-02 | In-site reader | IMPLEMENTED |
| REQ-COURSE-03 | No download, no copy; print per D15 | IMPLEMENTED — D15 print-allowed behaviour in production; D43 no-print is PLANNED (CR-20) |
| REQ-CMS-03 | Owner document resources | IMPLEMENTED |

**User story.** As an entitled student, I read chapter PDFs in the site, with page navigation, zoom and fullscreen.

**Business rules**
- Resource kinds in the schema: `STUDY_PDF`, `SUMMARY_PDF`, `MIND_MAP_PDF`, `PAPER_PDF`, `OTHER_PDF`, `MCQ_PDF`, `MODEL_PDF`. The product uses `MCQ_PDF` (chapter-wise MCQ e-books, D36-7), `STUDY_PDF` and `PAPER_PDF`.
- Bytes live only in private R2. The database stores metadata and keys only (D22).
- The reader fetches the whole file once into memory and renders with PDF.js 6.3.289. There are no Range requests and no download control (D11.4).
- Delivery: one authorised GET through the Worker (`/api/assets/<id>/pdf`); no presigned or public URL ever reaches the browser (CR-04).
- Replacing a published file creates a new immutable object key. The old object is kept, never overwritten (D25.2(1)).

**Acceptance criteria**
- An entitled student opens, navigates, zooms and uses fullscreen on every chapter PDF.
- No download control or direct link exists.
- Text select and copy do not work.
- Production (D15): printing works.
- D43 (planned): no Print control; Ctrl/⌘+P and Ctrl/⌘+S are refused while the reader is open; the print stylesheet prints only "Printing is not available for study material."; the canvas context menu is refused.

**Dependencies:** Cloudflare R2 (`finance-psu-content`, prefix `prod`); Worker binding `CMS_BUCKET`.

**Privacy/security:** Deterrence, not DRM. Screenshots, screen recording and byte extraction cannot be prevented (D43-4).

**Explicit exclusions:** DRM; forensic watermarking (D1 §5); permanent or public PDF URLs.

### 4.6 MCQ study PDFs and study PDFs

These are covered by §4.5. AAI content (D37-1, D36-7) is 28 `MCQ_PDF` files in the "AAI Finance Course Bundle" (draft/private in production).

**PLANNED (D41, CR-21):** canonical layout "Model Question Sets"; Topic 4 split into two chapters; Topics 1, 2 and 10 archived until files are supplied; publication only with the owner's rights attestation (`--license-kind` chosen by the owner).

### 4.7 Previous papers

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-PAPERS-02 | Storage split (private R2 bytes, DB metadata only) | IMPLEMENTED (key prefix differs from D29: `<prefix>/assets/…`, CR-24) |
| REQ-PAPERS-07 | Delivery via the protected reader under owner access policy | IMPLEMENTED |
| REQ-PAPERS-06 | Public listing | OPEN_DECISION (CR-24) |
| REQ-PAPERS-01/03/04/05 | Drive provenance, numbering, importer, reconciliation | SUPERSEDED (D37-2) |
| REQ-CMS-04 | Owner uploads papers | IMPLEMENTED |

**User story.** As the owner, I upload previous papers with a name and optional exam/organisation/date. As a student, I read the ones I am allowed to read.

**Business rules**
- No metadata is invented. A name alone is enough (`paper_has_descriptor` dropped in 0008).
- Duplicates are allowed.
- Per-paper access policy is Public / Signed-in / Entitled, default Unpublished + Entitled (D25.2(3)).
- The public site shows a presentation shell only — no listing, metadata or bytes (D36-5).

**Acceptance criteria:** Owner `PAPER_PDF` upload → name → draft + Entitled → private key → link → publish → an entitled student opens it in the reader (D37-2).

**Dependencies:** Owner CMS; R2.

**Privacy/security:** Never expose Drive IDs, storage keys or checksums.

**Explicit exclusions:** The Drive importer (not built, D37-2). No client paper files have been supplied.

### 4.8 Practice MCQs

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-COURSE-05 | Practice MCQs | IMPLEMENTED |
| REQ-CMS-05 | Owner practice question authoring | IMPLEMENTED (manual authoring) |

**User story.** As an entitled student, I practise chapter MCQs, untimed, with immediate feedback.

**Business rules**
- Practice questions (`cms.practice_questions`) are separate from mock questions.
- Practice payloads include the correct answer and explanation for entitled students (D23).
- No attempt record, timer or autosave.

**Acceptance criteria**
- `practice_questions(p_chapter)` returns published questions only to a student with an active entitlement to a course containing the chapter's subject; anyone else gets 42501.
- Feedback shows immediately on selection.

**Dependencies:** Data API.

**Privacy/security:** Practice keys are intentionally client-visible to entitled students only.

**Explicit exclusions:**
- AI question generation (D34-1).
- Bulk/AI question import, unless approved. The CSV import exists in production with its approval unrecorded (CR-25, OPEN_DECISION).

### 4.9 Formal mock tests

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-MOCK-01 | Timed mock workflow | IMPLEMENTED |
| REQ-MOCK-02 | Mock listing/detail; standalone purchase | IMPLEMENTED_DISABLED (listing and detail live; purchase disabled with payments) |
| REQ-MOCK-03 | Admin controls | IMPLEMENTED (via owner CMS) |
| REQ-MOCK-04 | Server-synced autosave, server deadline | IMPLEMENTED |
| REQ-MOCK-05 | Course-included mocks | IMPLEMENTED |
| REQ-CMS-06 | Owner mock authoring | IMPLEMENTED |

**User story.** As an entitled student, I start a timed mock. My answers survive closing the browser. I submit, or the server finalises at the deadline, and I see my result per the test's visibility rules.

**Business rules**
- **Server authority:** the deadline is `started_at + duration`. The browser is never trusted for score, deadline, time, membership or entitlement (D21).
- **Autosave:** IndexedDB on every change; a full snapshot `mock_checkpoint` every ~120 s, on `pagehide`, and ~15 s before the deadline. A monotonic `seq` is used, and a stale `seq` is ignored.
- **Locking:** every checkpoint/submit locks the attempt row (`FOR UPDATE`) before reading the clock or checking `submitted_at`/deadline. A late write finalises at the deadline from the stored snapshot. Submit is idempotent (D11.2).
- **Per-test rules (D25.2(4)):**
  - duration 1–600 min;
  - marks correct (0,100], negative [0,100], unanswered [-100,100];
  - max attempts 1–100 or unlimited;
  - result visibility `on_submit` / `after_close` / `owner_release`;
  - solution visibility adds `never`.
  - Rules and question order are frozen per attempt.
- **Answer keys:** formal mock keys never leave the server before the result/solution rules open (D23).
- **Access:** a standalone mock entitlement, or an active course entitlement linked via `cms.course_mocks` (REQ-MOCK-05).

**Acceptance criteria**
- An autosave after the deadline is rejected and the attempt finalises.
- Submitting twice returns the same stored score.
- Two parallel submits produce one score.
- A foreign question id is rejected.
- Keys are absent from every pre-submit payload.

**Dependencies:** Data API RPCs `mock_start`, `mock_attempt`, `mock_checkpoint`, `mock_submit`, `mock_test_detail`, `my_mock_tests`.

**Privacy/security:** Attempt detail is never destroyed without a client retention policy (D28). Note that the account-deletion cascade conflicts with this (CR-44).

**Explicit exclusions:** Automatic mock assembly (D34-4); a mock topic field (D34-5, pending); mock series/sections (D36-4). No client mock content is in production (D37-1).

### 4.10 Announcements

| Item | Status |
|---|---|
| D36-1 announcements (no own REQ ID; traced under REQ-WEB-01/REQ-CMS-08) | IMPLEMENTED |

**User story.** As the owner, I publish short time-windowed notices that appear on the homepage strip.

**Business rules**
- Kinds: `exam_update`, `course`, `mock_test`, `result`, `important`, `general`.
- Priority 0–100; a starts/expires window; draft/published.
- Links are a site path or `https://` only.
- At most 5 are public at a time.

**Acceptance criteria:** A published announcement inside its window appears within about 90 s. An expired or draft announcement never appears.

**Explicit exclusions:** Pop-ups, push and realtime notifications (OUT_OF_SCOPE, CR-33).

### 4.11 Owner CMS

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-CMS-01 | Courses / exam packages | IMPLEMENTED |
| REQ-CMS-02 | Content hierarchy | IMPLEMENTED |
| REQ-CMS-03 | Document resources | IMPLEMENTED |
| REQ-CMS-04 | Previous papers | IMPLEMENTED |
| REQ-CMS-05 | Practice MCQs | IMPLEMENTED |
| REQ-CMS-06 | Mock tests | IMPLEMENTED |
| REQ-CMS-07 | Pricing | IMPLEMENTED |
| REQ-CMS-08 | Other owner functions | IMPLEMENTED |
| REQ-CMS-09 | CMS security | IMPLEMENTED |
| REQ-CMS-10 | Browser acceptance journey | PENDING_EXTERNAL_ACCEPTANCE (production journey with the client's own owner account, CR-49) |

**User story.** As the owner, I manage all content, prices, access and publishing in the browser, with no SQL, shell, Git or provider console.

**Business rules**
- Every CMS request re-checks owner + current session in the database (`cms_actor`). Anonymous gets 401; a student gets 403.
- Uploads:
  - PDF ≤ 15 MB, checked by content signature;
  - thumbnails JPEG/PNG/WebP ≤ 2 MB;
  - server-generated keys only.
- Publishing requires a rights attestation: cleared rights, a licence kind, evidence and editorial approval (`approved_publication` CHECK).
- Delete means archive for anything ever published or linked. Hard delete is only for never-published, unlinked drafts.
- Owner manual access is the `owner-grant` source: a reason of 3–500 characters, audited, never a payment.
- Every owner mutation writes `cms.audit`.

**Acceptance criteria:** The REQ-CMS-10 journey in `docs/REQUIREMENTS.md` L195–196 passes on cms-dev (done) **and** on production with the client's own owner account (outstanding).

**PLANNED (D44, CR-36):** Students directory, read-only "View details" (audited), migration 0019.

**Explicit exclusions:** Bulk export of student data (D44-4).

### 4.12 Payments

**Requirements and status**

| REQ | Requirement | Status |
|---|---|---|
| REQ-PAY-01 | Razorpay methods (UPI, cards, net banking, wallets) | PENDING_EXTERNAL_ACCEPTANCE |
| REQ-PAY-02 | Server-side payment verification | IMPLEMENTED_DISABLED |
| REQ-PAY-03 | Automatic access mapping | IMPLEMENTED_DISABLED |
| D33 | Renewal | IMPLEMENTED_DISABLED |

**User story.** As a student, I pay through Razorpay Checkout, and my access appears automatically after the payment is verified on the server.

**Business rules**
- The price is read from the owner's plan at order creation. The browser amount is never used. The order snapshot is immutable (D33-5, REQ-CMS-07).
- Access is granted only by the verified webhook:
  - raw-body HMAC;
  - event exactly `payment.captured` **and** `payload.payment.entity.status == "captured"`;
  - order looked up by `razorpay_order_id` under `FOR UPDATE`;
  - amount and currency must match.
  - A duplicate is a no-op; a conflicting payment is an anomaly row (REQ-PAY-02, D11.1).
- The browser success callback (`/api/checkout/verify-payment`) grants nothing (D37-3).
- **Renewal:** new expiry = max(current end, verification time) + validity. A permanent entitlement is never resold (D33).
- Razorpay sends receipts. Brevo never sends a receipt or invoice (D10.7).

**Production state:** No Razorpay secrets are configured, so create-order returns 503 `PAYMENT_UNAVAILABLE`. Production config already sets `RAZORPAY_ALLOW_LIVE="true"` (CR-40). Live acceptance has not been performed. Test-mode purchase was proven on cms-dev only (P3-A).

**Acceptance criteria**
- One real live purchase per target type (course plan, standalone mock plan) grants exactly one entitlement.
- A replayed webhook grants nothing more.
- The browser callback alone grants nothing.
- Each payment-method category is selectable (REQ-PAY-01).
- Refund handling follows the client's refund policy page. No code path issues refunds.

**Dependencies:** Razorpay account (client-owned); live key id/secret; separate live webhook secret.

**Privacy/security:** No card data touches the site. Secrets live only in Pages secrets.

**Explicit exclusions:** Razorpay Subscriptions/mandates (D33); in-site invoices.

### 4.13 Entitlements

Covered by §4.4, §4.9, §4.11 and §4.12.

| Source | Status |
|---|---|
| `owner-grant` | IMPLEMENTED |
| `payment` | IMPLEMENTED_DISABLED |
| `dev-grant` | Development only |

**Business rules:** One row per (user, course) and per (user, mock). Revocation is soft (`revoked_at`, `revoked_by`, `revoke_reason`). An entitlement to a draft or archived course still grants readability of its published assets (documented choice in migration 0007; see BACKEND_DATA_SCHEMA §2.5).

### 4.14 Analytics

| REQ | Status |
|---|---|
| REQ-ANALYTICS-01 | IMPLEMENTED_DISABLED: owner reporting on existing data is active; visitor event collection is OFF |
| REQ-ANALYTICS-02 (Release B, D39) | PENDING_CLIENT_APPROVAL (branch only, CR-32) |

**User story.** As the owner, I see aggregate usage, sales and engagement for a date range.

**Business rules**
- First-party only; no third-party analytics or tag scripts (D38-1). Cloudflare Web Analytics auto-injection MUST be disabled (CR-31).
- Opt-in consent banner (D38-2).
- Collection requires `ANALYTICS_COLLECTION="on"` (Worker) **and** `PUBLIC_ANALYTICS_COLLECTION="on"` (build). Production is `off` → `/api/analytics/collect` returns 404 `COLLECTION_OFF` (D38-3).
- Events: `page_view`, `course_view`, `blog_view`, `resource_open`, `practice_start`.
- Pseudonymous session id rotated every 30 days and stored as a daily SHA-256. No IP, fingerprint or location.
- Caps: 500 events per session per day; 300,000 per day globally.
- Retention: 90 days for session-days, 24 months for aggregates.
- Owner reports: anonymous 401 / student 403 / owner 200; range ≤ 366 days; demographic buckets < 5 suppressed.

**Acceptance criteria:** Existing-data metrics (registrations, verified accounts, mock starts/completions, checkout starts, verified purchases, grants, catalogue counts) display. Event metrics show "awaiting activation" until activation.

**Activation gate:** The client approves `tasks/proposals/privacy-policy-analytics-addition.md`. The approved text is published. Then a separate activation release flips both flags and applies `db/activation/d38_collection_on.sql` (CR-30).

### 4.15 Demographics

Part of REQ-ANALYTICS-01. Status IMPLEMENTED_DISABLED (`set_my_demographics` EXECUTE revoked by migration 0018).

**Business rules**
- Optional, self-reported fields:
  - `age_bracket`: `UNDER_18`, `AGE_18_24`, `AGE_25_34`, `AGE_35_44`, `AGE_45_PLUS`, `PREFER_NOT_TO_SAY`;
  - `employment_status`: `STUDENT`, `GOVT_EMPLOYEE`, `PRIVATE_EMPLOYEE`, `SELF_EMPLOYED`, `NOT_WORKING`, `OTHER`, `PREFER_NOT_TO_SAY`;
  - `exam_interest`: free text ≤ 60 characters.
- "Prefer not to say" is always available; no field is ever required; no date of birth is collected.

**PENDING_CLIENT_APPROVAL (D39-4):** a fixed exam list replaces the free text.

### 4.16 Reviews

Part of REQ-ANALYTICS-01. Status IMPLEMENTED_DISABLED (`submit_review` revoked by 0018; public read path live).

**Business rules**
- One review per course per signed-in, e-mail-verified student, for a published course.
- Rating 1–5; text ≤ 2000 characters with no control characters; at most one change per minute.
- A review is public only after the owner publishes it; statuses are `pending` / `published` / `rejected`.

**Known defect:** The public reviews cache key ignores `?course=` (CR-46). The fix is required before reviews are activated.

**PENDING_CLIENT_APPROVAL (D39-5):** testimonials need both student permission and owner approval.

### 4.17 Feedback

Part of REQ-ANALYTICS-01. Status IMPLEMENTED_DISABLED (`submit_feedback` revoked by 0018).

**Business rules**
- Categories: `COURSE`, `CONTENT`, `MOCK_TEST`, `PAYMENT`, `WEBSITE`, `SUPPORT`, `OTHER`.
- Message ≤ 2000 characters.
- Limit 5 per hour and 20 per day.
- Statuses `NEW` → `REVIEWED` → `RESOLVED`; the owner moderates with version compare-and-swap.

**PENDING_CLIENT_APPROVAL (D39-6):** adds `FEATURE_REQUEST`, `BUG_REPORT` and the `PLANNED`/`CLOSED` statuses.

### 4.18 Support / Thunderbolt

| Item | Status |
|---|---|
| REQ-WEB-02 Support → WhatsApp link (new tab; header, footer, course support panel) | IMPLEMENTED |
| REQ-SUPPORT-01 / D40 Thunderbolt help chat | PENDING_CLIENT_APPROVAL (branch only, CR-26) |

**User story (D40).** As a visitor, I press "Help" and chat with the Finance PSU Help assistant without the chat provider seeing my account, session, payment or page data.

**Business rules (D40)**
- The vendor script runs only on the isolated origin `help.financepsuguide.com`. It never runs on the main site.
- The main site shows a first-party "Help" launcher that frames the help origin only after a click:
  - sandboxed, `no-referrer`;
  - hidden on `/admin/` and during a timed mock;
  - inert unless the build variable `PUBLIC_HELP_ORIGIN` is set (unset in production).

**Release preconditions (D40-5)**
- (a) The client approves the vendor and D40.
- (b) The provider's terms are recorded: data received, retention, deletion, model training, cookies, IP/device.
- (c) The privacy addition is approved and live.
- (d) The help origin is registered in Thunderbolt and an agent is online.
- **Additionally:**
  - a human-handoff rule is defined (none exists, CR-26);
  - acceptance prompt 5 passes (failed on RC8 candidate).

**Explicit exclusions:** Passing any user, page or payment data to the vendor; loading the vendor on the main origin.

### 4.19 Contact / e-mail forwarding

| Item | Status |
|---|---|
| Inbound e-mail forwarding (Spaceship) for domain role addresses | OPEN_DECISION (CR-27, no REQ ID) |

**Facts (runtime, 2026-10-13):**
- MX points to Spaceship forwarding.
- SPF includes only Spaceship. Brevo DKIM is present. DMARC is `p=none`.
- The public contact address in site pages is a Gmail inbox; it is not a domain address.
- There is no `/contact/` page; contact is the footer e-mail plus WhatsApp.

**Required decision:** Which role addresses exist, where they forward (destination kept out of the repo), and whether pages switch to a domain address. Acceptance = an owner delivery test per address.

### 4.20 Legal / privacy pages

| Item | Status |
|---|---|
| `/privacy-policy/`, `/terms-and-conditions/`, `/refund-policy/` generated from client PDFs (`scripts/build_legal_pages.py`); no REQ ID | IMPLEMENTED |

**Business rules**
- Wording is client-owned; engineering never edits it (D38-12).
- Additions — analytics (D38), support chat (D40) and Release B (D39) — publish only after client approval (CR-29).

---

## 5. Product-wide exclusions (OUT_OF_SCOPE)

- Rejected stacks: the Fastify/Node and Next.js/Vercel drafts (D1).
- Excluded infrastructure: VPS, OCI, Docker production, SSH operations, Redis/Valkey, Celery, queues, microservices, Kubernetes (D18.1).
- Supabase in any form (D31).
- Realtime or push notifications (CR-33).
- Forensic watermarking or DRM.
- Social providers other than Google.
- AI question generation; automatic mock assembly.
- Razorpay Subscriptions.
- Bulk export of student data.
- Numeric latency/error SLAs (D7 retracted).
- Any claim of 4,000–5,000 concurrent capacity before the load-test report (D27).
