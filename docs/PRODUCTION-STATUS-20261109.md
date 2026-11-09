# Current production and pending release contract — 9 November 2026

This record supersedes ambiguous historical runtime/availability claims in the eight engineering documents. Historical decisions and reference implementations remain provenance, not production promises. The client checklist governs scope; implementation is not proof of real-provider or production acceptance.

## Verified production

- Only production origin: https://financepsuguide.com.
- Fresh Pages readback: UUID `3b933555-2425-45ac-9b98-10d0dfcc016e`, full source `54542d46dc6425f47a68e80e5110544450d0c768`; failed mobile acceptance. Rollback has not executed. Accepted rollback target: `59b06198-ec10-4f55-9614-2d7cce1516a1` / `93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830`.
- Runtime: Cloudflare Pages/static frontend, Pages Functions/Workers for protected/secret-bearing operations, Neon PostgreSQL + Neon Auth + Data API/RLS, private Cloudflare R2. Razorpay is integrated but LIVE=false and genuine TEST payment acceptance is outstanding. No production Django/Supabase/OCI/VPS/Redis/Celery runtime.
- Production ledger: 23 applied, 0 pending relative to accepted homepage source. D59 0025 remains unapplied (one pending relative to its branch); D62 0026 is not a production migration. No schema/issuer change authorized by documentation.
- Public readback: one course, 26 `MCQ_PDF` resources, zero published mocks, zero blog posts, zero homepage announcements. No notes, mind maps, previous-paper collection or paid packages are advertised as currently available. Zero configured paid plans was read back in the preceding continuation.
- Domain HTML still differs from immutable source by an Insights injection after established email-only normalization. RUM site-list GET=403; site ID/scope/auto_install not verified. No guessed identifier, normalization waiver, CSP relaxation or analytics-setting change.

## Pending code and acceptance

The restored-image base `4bc76627c532afa4453b550c452a6339150bdb92` is preserved. Image/score-cancellation source `7a8538117ad0bdf5eaae8f841f36c8c7ed79975a` and separately integrated D59 source `78c4ffedfc6eaaa1c30057305835b8aa6e6198d5` have green exact-SHA CI; neither is production. The current checklist branch adds accurate shared availability/SEO copy, a password-recovery link, and authorized current-page printing; its final SHA/CI are recorded in the acceptance report after commit. Do not deploy old branches over newer features or bundle D59 with D62.

Score history/progress/performance tracking and future promises are permanently removed from scope. Historical attempts/data, payment transactions, security audits, entitlements and reconciliation remain. Separate mock-test timing, autosave, lock-first deadlines, submission, solutions and server integrity mechanisms are retained, not assumed cancelled. Their existence is not a claim that mocks or automatic scoring are available. Retiring legacy score-returning database/RPC surfaces requires a separately reviewed schema change; no destructive cleanup is authorized.

The 9 November checklist permits printing, superseding only D43's print prohibition. The pending reader allows printing the currently displayed, already-authorized canvas, explicitly labelled “Print current page”. It adds no PDF download button, object/blob URL, second fetch, permanent public URL or access bypass. Native browser print may save its output as PDF; this is a browser capability, not a newly exposed source download. No DRM guarantee is made. Production still serves its old reader until an approved release.

## Data and API reality

- `profiles` remains the current application profile and active-session nonce; Neon Auth is current identity storage. Newest-login-wins and protected table/function policies check the nonce server-side. Worker credentials are least-privilege named-function callers, never database-owner runtime credentials.
- `cms` stores course hierarchy, assets/version metadata, rights/publication/access settings, entitlements, orders, attempts and audit records. Bytes are private R2 objects. Browser UI never grants access or decides the payable amount, score or authoritative deadline.
- Current protected PDF route: `GET /api/assets/:id/pdf`; owner preview: `GET /api/admin/assets/:id/preview`. One authorized complete fetch per open is rendered from memory. The current implementation streams authorized bytes through the Worker; historical presigned/Django endpoint sketches are not literal current routes.
- Public `/api/courses`, `/api/mock-tests`, `/api/blog`, `/api/home`, `/api/catalog` serve published display data. Private identifiers/keys/checksums and formal answer keys are not a public catalogue contract. Query-detail shells remain outside the sitemap; authenticated/admin/account/reader pages are not indexable content.
- Current `my_profile` returns username/email/member_since. `set_username` is duplicate/invalid-signup recovery, not a general profile editor. Established profile editing and owner-only full phone visibility need a reviewed data/API path; do not implement a fictitious local-only editor.
- Previous-paper manual CMS upload/versioning exists, but it is not REQ-PAPERS-04/05's Drive provenance/import/reconciliation tool. Current runtime asset-key constraints and available metadata do not implement the full deterministic `previous-papers/` + original Drive identity contract. Source/schema integration and approval are required before claiming the importer delivered. The current connected source view contains four PDFs plus two native Docs; do not extrapolate full corpus visibility or convert Docs into claimed original PDF bytes. Publication/rights remain blocked.

## Isolated development

- D59 TEST: https://d59-test.finance-psu-d59-test.pages.dev, last verified UUID `b4171ceb-07c6-4c94-a243-d134ab960475`, reviewed application SHA `22b42adaf5f99b4abfea08a9bad5b79fd95870ff`, TEST-only configuration overlay, six encrypted secrets, verified private `finance-psu-content-dev` bucket. 298 public files match; Auth/home GET=200, anonymous CMS=401. TEST API key ID/secret remain absent. Webhook and reconciliation secrets are prepared securely, not evidence of real provider configuration/delivery.
- The D59 DEV reconciliation function repair was read back as expected and was not reapplied. All migration/history/data preservation restrictions remain.
- Auth0 + MSG91 is selected for D62 development only. Real tenant/plan, Google, MSG91/DLT, OTP delivery and existing-Neon/Data API compatibility are unverified. No fake emails, issuer cutover or migration0026. Local simulations are labelled simulations. The refreshed 9 November 0026 rehearsal passed on a disposable copy of the development database (48 tables, six existing users, eight foreign keys): identical restore, existing-table preservation, synthetic phone-only principal/free entitlement, guarded rollback refusal, down restoration and re-apply. No live claimed legacy session existed to test. No Neon database was written and no retained encrypted production0026 backup is claimed.

## Release, backup and ownership

Fresh encrypted backup `/Users/taylor/PSU-backups/d55-0025-20261109T101112/manifest.json` restored all 47 tables/428 rows and passed reviewed 0025 up/down/up on a local copy without changing existing data. Valid until **16:12:02 IST on 9 November**; refresh after expiry. It does not authorize production migration or overwrite.

`neon-backup.yml` and `r2-content-backup.yml` exist but are manual-trigger workflows; no successful hosted runs were returned by the read-only workflow-history query. This is not nightly automation acceptance. The obsolete OCI workflow is history. Client-owned secure backup credentials, a hosted successful run/restore, recurrence and failure-notification ownership must be verified before signoff. Repository security metadata did not expose native secret-scanning configuration, and the current CI workflow has no dedicated secret-scan step; local staged gitleaks passes do not prove CI secret scanning. A pinned CI scanner would require approval as new tooling under this task's dependency boundary.

Physical Android/iPhone, screen readers, real email/Google/phone/payment flows, owner/two-student/PDF acceptance, production CWV and scale/load targets remain unverified. Client account ownership, commercial policies, approved content, source corpus and training/signoff are owner inputs. No final GO until each mandatory gate in HANDOVER-ACCEPTANCE.md is evidenced.
