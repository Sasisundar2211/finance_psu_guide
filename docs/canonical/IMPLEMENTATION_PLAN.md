# Implementation Plan — release-oriented

**Baseline:** production RC7 `b13e91d` (Pages `eea5caa1`, rollback `e53f4249`).

**Release isolation rule:** Release B (D39), the UI restructure, help chat (D40) and the D41–D44 content/reader changes are **separate releases**. None may be merged into a production release without explicit owner approval recorded as a decision.

The integration branch `release/rc8-client-meeting` (candidate `23a3de8`) combines help chat, the UI restructure, a test fix and SEO metadata. It is a candidate only, and its production deploy needs that approval plus each bundled workstream's gate.

## A. Already implemented (IMPLEMENTED, in production)

**Public site and authentication**
- Public site: home, courses, course detail, mock list/detail, study-materials library, blog, legal pages, WhatsApp support (REQ-WEB-01…07).
- Authentication: e-mail/password with mandatory verification, reset, Google, single session with `session_conflict` UX, D32 limiter (REQ-ACC-02/03/04; REQ-ACC-01 pending production delivery test).

**Student features**
- Dashboard: My Courses, My Mock Tests, profile username/e-mail (REQ-DASH-02/03).
- Content hierarchy, Worker-streamed protected reader (print allowed per D15), practice MCQs, purchase-scoped access (REQ-COURSE-01…05).
- Mock engine: lock-first checkpoints/submit, server deadline, idempotent scoring, per-test rules, course-included mocks (REQ-MOCK-01/03/04/05).

**Owner and operations**
- Owner CMS: courses, hierarchy, resources (incl. `PAPER_PDF`), pricing, practice, mocks, CSV import (approval unrecorded, CR-25), blog, announcements, student access grants, analytics dashboard on existing data, moderation tools (REQ-CMS-01…09, D36).
- Production deployment on Cloudflare Pages + Neon + R2; security baseline incl. zone HSTS (REQ-OPS-01/03, NFR-06).

## B. Implemented but intentionally disabled (IMPLEMENTED_DISABLED)

| Item | Switch | Re-enable via |
|---|---|---|
| Razorpay checkout, webhook grant, renewal (REQ-PAY-02/03, REQ-MOCK-02 purchase, D33) | Razorpay secrets absent → 503 | WS-7 |
| Visitor analytics, reviews, feedback, demographics (REQ-ANALYTICS-01) | `ANALYTICS_COLLECTION`/`PUBLIC_ANALYTICS_COLLECTION` off + 0018 revoke | WS-4 |
| Phone OTP sign-in / phone on profile (D35, REQ-DASH-04 phone part) | `SMS_PROVIDER` absent, UI hidden | Client activates MSG91 + DLT (D37-4); separate release |
| Automated nightly/weekly backups (REQ-OPS-02) | Workflow crons commented out | WS-1 step 3 |

## C. Pending client approval (PENDING_CLIENT_APPROVAL)

| Item | Approval needed | CR |
|---|---|---|
| Help chat (REQ-SUPPORT-01, D40) | Vendor, provider terms, privacy addition, human-handoff rule | CR-26 |
| Analytics activation (D38) | Privacy-policy addition | CR-29, CR-30 |
| Release B Owner Insights (REQ-ANALYTICS-02, D39) | Extended privacy draft | CR-32 |
| Load test / capacity claim (REQ-OPS-04, NFR-01) | Workers Paid plan (cost) | CR-07 |

## D. Pending external acceptance (PENDING_EXTERNAL_ACCEPTANCE)

| Item | Who | CR |
|---|---|---|
| Production verification and reset e-mail delivery (REQ-ACC-01) | Owner test | CR-50 |
| Razorpay live purchase per target and per method category (REQ-PAY-01) | Owner with live account | CR-40, CR-41 |
| REQ-CMS-10 journey with the client's own owner account on production | Client | CR-49 |
| Thunderbolt acceptance prompts (prompt 5 failed on the RC8 candidate) | Owner configures the Thunderbolt agent | CR-26 |
| E-mail forwarding per role address | Owner | CR-27 |

## E. Planned future work (PLANNED)

- D41–D44 (client-decided, branch `content/aai-junior-executive-model-sets`):
  - AAI Model Question Sets layout and page (D41/D42);
  - homepage four modules (D43-5);
  - reader view-only, no print (D43-1/2, supersedes D15);
  - owner student directory with migration 0019 (D44).
- UI restructure (`feature/ui-premium-restructure`): self-hosted Bootstrap, colour tokenisation at identical values, 44 px targets, type/spacing consolidation, loading component.
- Handover (REQ-OPS-05).
- Open decisions that become work once decided: CR-04 (record streaming), CR-05/CR-14 (backups, alerts), CR-23 (progress), CR-24 (papers listing), CR-44 (retention), CR-46 (reviews cache key — engineering fix; MUST land before review activation), CR-47 (owner audit/anomaly view).

## F. Explicitly out of scope (OUT_OF_SCOPE)

See [PRD.md](PRD.md) §5. Also: the D29 Drive importer (SUPERSEDED by D37-2), realtime notifications, staging environment (until CR-15 is decided).

---

## Workstreams

Common gates referenced below:
- **Test gate:** `cd serverless && npm ci && npm test` + `python -m unittest discover -s serverless/db/tests` (PostgreSQL 18) + `python -m unittest discover -s serverless/scripts -p "test_*.py"` + `ui-mock/*.browse.sh` + gitleaks staged scan.
- **Preview gate:** guarded `scripts/deploy-cms-dev.sh` deploy, then hosted checks on `cms-dev.finance-psu-guide.pages.dev` driven through real pages (lessons 2026-09-27).
- **Production gate:** the operator procedure in [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) §9, with backup and rehearsal when migrations are included, a recorded rollback target, the public smoke and the signed-in check.

### WS-1 Core production baseline

| Field | Value |
|---|---|
| Entry criteria | RC7 live; this canonical set merged |
| Dependencies | Owner: backup secrets (`production-backup` env), alert recipients, Cloudflare Web Analytics disable (CR-31), production owner-provisioning record (CR-09) |
| Files/modules | `.github/workflows/neon-backup.yml`, `r2-content-backup.yml` (enable cron); delete `nightly-backup.yml`, `dev-migrate-0012.yml` (CR-16); `lib/cms/http.mjs` cachedPublic key (CR-46); `lib/checkout.js` stale comment (CR-40); docs refresh (CR-60/61/62) |
| Migrations | none |
| Feature flags | none |
| Tests | Workflow dry-run (`rehearse_backup_job.sh`); restore rehearsal (`rehearse_restore.sh`); new test for reviews cache key per course |
| Preview gate | Backup job run against the dev branch; cache-key fix verified on cms-dev |
| Production gate | First scheduled production backup succeeds; restore rehearsal passes (row counts + sample entitlement/attempt) |
| Rollback | Disable cron; revert code commit; Pages rollback |
| Evidence required | Backup run log (redacted), rehearsal log, alert configuration screenshot, RC7 evidence committed to `main` redacted |
| Completion definition | REQ-OPS-02 → IMPLEMENTED; CR-05, CR-14, CR-16, CR-31, CR-46, CR-61 closed |

### WS-2 Thunderbolt support release (D40)

| Field | Value |
|---|---|
| Entry criteria | Client approves vendor + D40 (D40-5a); provider terms recorded (D40-5b); privacy addition approved (D40-5c); human-handoff rule decided (CR-26) |
| Dependencies | Thunderbolt dashboard: help origin registered, agent online (D40-5d); `help.financepsuguide.com` DNS (already live) |
| Files/modules | `serverless/help-site/*`, `public/static/js/help.js`, `public/static/css/site.css` (help rules), `scripts/build-config.mjs` (`PUBLIC_HELP_ORIGIN`, `frame-src`), privacy page addition |
| Migrations | none |
| Feature flags | `PUBLIC_HELP_ORIGIN` (build; unset = off) |
| Tests | `test/help-chat.test.js`, `build-config.test.js`, `ui-mock/help.browse.sh`; Thunderbolt 5-prompt acceptance (incl. "no payment-data access" and "route to human support") |
| Preview gate | cms-dev with `PUBLIC_HELP_ORIGIN` set; launcher hidden on `/admin/` and `/mock-tests/attempt/`; nothing loads before click |
| Production gate | Privacy addition live first; then the build with `PUBLIC_HELP_ORIGIN=https://help.financepsuguide.com`; 5/5 prompts pass on production |
| Rollback | Rebuild without `PUBLIC_HELP_ORIGIN` (launcher and `frame-src` disappear); Pages rollback |
| Evidence required | Prompt transcripts (no personal data), CSP headers, screenshot of launcher states |
| Completion definition | REQ-SUPPORT-01 merged into REQUIREMENTS.md with acceptance; status IMPLEMENTED; CR-26 closed |

### WS-3 E-mail forwarding acceptance

| Field | Value |
|---|---|
| Entry criteria | Decision recording role addresses and forwarding (CR-27) |
| Dependencies | Spaceship forwarding config (client); Cloudflare DNS (MX/SPF already present) |
| Files/modules | Docs only; footer/legal pages only if the client decides to publish a domain address (separate change; legal text is client-owned) |
| Migrations | none |
| Feature flags | none |
| Tests | Owner sends a message to each role address from an external mailbox and confirms receipt; optional SPF/DMARC review (CR-28) |
| Preview gate | n/a |
| Production gate | All listed addresses deliver |
| Rollback | Restore previous forwarding rules in Spaceship |
| Evidence required | Owner attestation per address (no mailbox contents committed) |
| Completion definition | REQ ID assigned via decision; status IMPLEMENTED; CR-27 closed |

### WS-4 Analytics activation (D38)

| Field | Value |
|---|---|
| Entry criteria | Client approves `tasks/proposals/privacy-policy-analytics-addition.md` (D38-12); WS-1 CR-46 fix released; CR-31 closed |
| Dependencies | Client publishes or approves publication of the privacy addition |
| Files/modules | `serverless/wrangler.toml` (`ANALYTICS_COLLECTION="on"`), build env `PUBLIC_ANALYTICS_COLLECTION=on`, privacy page |
| Migrations | Production activation migration equivalent to `db/activation/d38_collection_on.sql` (grants 6 functions), applied through `neon_prod.py` with backup |
| Feature flags | Both analytics flags |
| Tests | `analytics-api.test.js`, `test_0017_owner_analytics.py`, `test_0018_d38_collection_gate.py`, analytics browser suite (41 checks); hosted consent and beacon checks |
| Preview gate | cms-dev (already on) re-verified with the final privacy text |
| Production gate | Privacy addition live **before** flags; then activation migration + build; beacon 202 only after consent; RPCs succeed; owner dashboard shows event metrics |
| Rollback | `d38_collection_off.sql` + both flags off + rebuild (forms hidden, beacon 404) |
| Evidence required | Hosted check log, grant verification query output |
| Completion definition | REQ-ANALYTICS-01 → IMPLEMENTED; CR-29 (analytics part), CR-30 closed |

### WS-5 Release B Owner Insights (D39)

| Field | Value |
|---|---|
| Entry criteria | WS-4 complete; client approves the extended privacy draft (D39-12); branch `feature/release-b-owner-insights` rebased; REQ-ANALYTICS-01 acceptance line restored (CR-32) |
| Dependencies | WS-4 |
| Files/modules | Owner analytics tab, `cms_owner_analytics` extensions, profile `signup_source`, satisfaction inputs, testimonial permission, feedback categories/statuses |
| Migrations | New numbered migration(s) after 0019 (enum changes for D39-4/D39-6, new columns), with rollback and SQL tests; activation grants extended (D39-2) |
| Feature flags | Same D38 gates (D39-2) |
| Tests | New SQL tests for suppression (<5), funnel, retention cohorts; browser tests for 13 sections and empty states |
| Preview gate | cms-dev with seeded non-personal data |
| Production gate | Ships gated-off first; activation only after the privacy text is live |
| Rollback | Gate off; migration down where data-safe, else roll forward |
| Evidence required | Hosted owner acceptance |
| Completion definition | REQ-ANALYTICS-02 in REQUIREMENTS.md with acceptance; status IMPLEMENTED or IMPLEMENTED_DISABLED as gated |

### WS-6 UI premium restructure

| Field | Value |
|---|---|
| Entry criteria | Owner approves the restructure scope and any colour change (CR-65); [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) rules hold |
| Dependencies | None technical; must not bundle WS-2/WS-5 without approval |
| Files/modules | `public/static/css/site.css`, all pages (self-hosted Bootstrap `/static/vendor/bootstrap-5.3.3/`), `scripts/build-config.mjs` (CSP drops jsDelivr once self-hosted), `learn.js` (course layout), `admin/ui/*` |
| Migrations | none |
| Feature flags | none |
| Tests | `shell.test.js`, `site-content.test.js`, `build-config.test.js`, all `ui-mock/*.browse.sh`; contrast and 44 px checks |
| Preview gate | ui-preview / cms-dev screenshots at 375/390 px and 1440 px, before/after |
| Production gate | Owner sign-off on screenshots; standard production gate (no DB change) |
| Rollback | Pages rollback |
| Evidence required | Screenshot set, SRI verification for self-hosted Bootstrap |
| Completion definition | Branch merged; DESIGN_SYSTEM.md updated in the same change; CR-66 closed |

### WS-7 Razorpay live acceptance

| Field | Value |
|---|---|
| Entry criteria | Decision recording live activation (CR-40); client Razorpay account KYC-complete; refund policy page current |
| Dependencies | Live key id/secret and a separate live webhook secret set as Pages secrets by the owner; webhook URL `https://financepsuguide.com/api/razorpay/webhook` with event `payment.captured` |
| Files/modules | Configuration only; `lib/checkout.js` comment fix (WS-1) |
| Migrations | none |
| Feature flags | `RAZORPAY_ALLOW_LIVE="true"` (already set) + secrets |
| Tests | `checkout.test.js`, `razorpay-webhook.test.js`, `test_0010/0011`; hosted P3 suites in test mode on cms-dev first |
| Preview gate | Test-mode purchase on cms-dev for course and standalone mock; duplicate webhook replay = no extra grant |
| Production gate | One low-value live purchase per target type by the owner; each method category (UPI, card, net banking, wallet) selectable; entitlement visible in the same session; webhook replay idempotent; refund handled per policy outside the site |
| Rollback | Remove live secrets (checkout returns 503 again); grants already made stay valid |
| Evidence required | Order ids (redacted), audit rows count, screenshots of method selection |
| Completion definition | REQ-PAY-01/02/03 and REQ-MOCK-02 → IMPLEMENTED; CR-40, CR-41 closed |

### WS-8 Load testing

| Field | Value |
|---|---|
| Entry criteria | Owner decides on Workers Paid (CR-07); production-like environment agreed (production host is refused by the harness) |
| Dependencies | `loadtest_users.py` throwaway users; quota headroom |
| Files/modules | `serverless/loadtest/*`, `serverless/QUOTA.md`, `loadtest/README.md` |
| Migrations | none |
| Feature flags | none |
| Tests | Staged k6 run 250 → 5,000 concurrently-online mix (static + PDF reads + auth RPCs + mock checkpoints + small checkout share) |
| Preview gate | L1 re-run on the target environment |
| Production gate | n/a (the test does not run against production) |
| Rollback | Delete throwaway users |
| Evidence required | Report: measured capacity, errors/latency observed (no invented thresholds), quota extrapolation, bottlenecks |
| Completion definition | Client accepts capacity on the report (D27); REQ-OPS-04/NFR-01 → IMPLEMENTED; CR-07 closed |

### WS-9 Final handover

| Field | Value |
|---|---|
| Entry criteria | WS-1 complete; REQ-CMS-10 production journey passed; open owner decisions either decided or explicitly deferred by the client in writing |
| Dependencies | Client holds every account (Spaceship, Cloudflare, Neon, Razorpay, Brevo, Google Cloud, GitHub, Thunderbolt if approved) (D30) |
| Files/modules | Handover bundle, runbooks (`tasks/reviews/incident-runbook-and-recovery-objectives.md`), client checklist |
| Migrations | none |
| Feature flags | none |
| Tests | Restore rehearsal passed; quota alerts reach the client; owner performs CMS journey unaided |
| Preview gate | n/a |
| Production gate | Client sign-off |
| Rollback | n/a |
| Evidence required | Signed checklist, account-ownership confirmation, rehearsal log |
| Completion definition | REQ-OPS-05 → IMPLEMENTED |

### WS-10 AAI Model Question Sets, reader policy, student directory (D41–D44)

This workstream is not in the brief's list. It is included because client decisions D41–D44 exist and need a release path.

| Field | Value |
|---|---|
| Entry criteria | Branch `content/aai-junior-executive-model-sets` reviewed; CR-22 label confirmed or accepted as-is; owner rights sign-off (`--license-kind`, rights record) for publication (D41-3); production migration approval for 0019 (CR-36) |
| Dependencies | Owner runs `restructure_aai_mqs.py` (dry-run default, typed APPLY) on production after cms-dev |
| Files/modules | `public/model-question-sets/`, `public/courses/aai-junior-executive/model-question-sets/`, `index.html`, `pages.js`, `reader.js`, `library/read/index.html`, `site.css`, `admin/ui/students.js`, `model.js`, `lib/cms/http.mjs` |
| Migrations | `0019_owner_student_details.sql` + rollback (keeps audit rows) |
| Feature flags | none |
| Tests | `test_0019_owner_student_details.py`, owner-API route tests, reader tests (no print/download), `home.browse.sh`, students browser tests |
| Preview gate | cms-dev owner acceptance (3 student cases × 28 sets; temporary grants revoked) |
| Production gate | Backup + rehearsal + 0019 apply; restructure dry run then typed apply; publish with owner attestation; signed-in reader check confirms no print control |
| Rollback | Pages rollback (restores D15 reader); 0019 down (functions only); restructure is reversible only by the owner API (archived chapters restorable) |
| Evidence required | Migration ledger 18/18, dry-run/apply logs, hosted screenshots |
| Completion definition | CR-20, CR-21, CR-36 closed; REQ-COURSE-03 behaviour = D43 |
