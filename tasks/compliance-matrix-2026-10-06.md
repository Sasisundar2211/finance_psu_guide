# Release compliance matrix — 2026-10-06 (pre-final-gate)

Statuses allowed: **PASS** · **EXTERNAL BLOCKER** · **CLIENT-ACCEPTED TEMPORARY EXCEPTION**. Two rows below fit none of
them honestly: they are **ENGINEERING GAP** (not built / not wired) and are listed as such rather than hidden; each
needs either the build or a written client exception before production.
"PASS" here = proven on cms-dev (`phase9-development`) and/or the local gates at the cited evidence; production
smoke (Phase G) re-checks every PASS row on financepsuguide.com. Branch `build/owner-cms-dev`.

| # | Requirement | Status | Evidence / what clears it |
|---|---|---|---|
| 1 | Public home + navigation (Home, Courses, Mock Tests, Study Materials, Blog, Login/Signup) | PASS | `tasks/evidence/hosted-ui-content-2026-10-06/` (routes 200, nav, footer on every page) |
| 2 | WhatsApp support link (REQ-WEB-02) | PASS (local; hosted at next deploy) | Client-confirmed +91 9010397696 → `https://wa.me/919010397696`, nav (desktop + mobile collapse) + footer, new tab (`e71d927`, `test/whatsapp-support.test.js`); poster showing the superseded number withdrawn (`94bd2e6`) |
| 3 | Responsive client-design UI (360/768/1024/1440, curated imagery, signed-in 1024 header) | PASS | hosted-ui-content-2026-10-06 (no overflow, 0 broken images, screenshots) |
| 4 | Email/password signup, verification, login, logout, reset | PASS | ACCEPTANCE_MATRIX CL-12 (E1–E9 36/0 hosted); P4 hosted reset flow 2026-10-06 |
| 5 | Google login (additive) | PASS | CL-12 E-series hosted; D19/D31.1 proxy |
| 6 | Single active session, newest wins | PASS | CL-12; L1 run showed D20 displacement exactly as designed (perf-baseline-2026-10-06) |
| 7 | D32 rev 4 per-account limiter | PASS | `tasks/evidence/local-2026-10-06-p4-gate/p4-hosted-d32.md` |
| 8 | Phone sign-in / link (D35) — engineering (UI, proxy paths, 0014 limits, signed webhook, fail-closed) | PASS | `tasks/evidence/d35-0014-2026-10-06/`; hosted: forms present, limiter counts, upstream refuses, no SMS |
| 8a | Phone OTP real SMS delivery (MSG91 + DLT) | **CLIENT-ACCEPTED TEMPORARY EXCEPTION** (2026-10-07) | Launch with email/password + Google; phone OTP unavailable. Server path fail-closed (`createSms()` null → `send.otp` 503 `sms_unavailable`); production keeps `SMS_PROVIDER`/MSG91 absent; phone-login UI hidden in RC2. No SMS delivery claimed. `tasks/evidence/client-exceptions-2026-10-07/` |
| 9 | Dashboard / My Courses / My Mock Tests / Profile | PASS | hosted-ui-content-2026-10-06 (dashboard sections); P3-C hosted |
| 10 | Course → subject (book) → chapter/topic structure | PASS | CL-04/CL-09 hosted; 0008 SQL |
| 11 | Private PDFs; reader navigation/zoom/fullscreen; no Download control; print permitted | PASS | CL-15 hosted reader evidence; guard test "no PDF in public/"; L1 PDF open 401=0 |
| 12 | Practice MCQs distinct from Mock Tests | PASS | 0009 SQL suite; P2 hosted owner 22/22 + student 42/42 |
| 13 | Timed mocks: autosave, resume, server deadline, server scoring | PASS | `test_0009`, D21/D23; P2 hosted; coverage `tasks/evidence/mock-requirement-2026-10-05/coverage.md` |
| 14 | Course-included and standalone mock access | PASS | P3-A/B hosted, 0010/0013 suites |
| 15 | Razorpay checkout + verified-webhook-only access | PASS (TEST mode) | P3-A hosted; 0010 suite. Live keys/webhook = production provisioning (row 30) |
| 16 | Renewals (course +180 d, standalone mock +30 d) | PASS | P3-B hosted 8/8; 0011/0013 suites |
| 17 | Future-content inheritance | PASS | P3-C hosted |
| 18 | **Previous Papers (REQ-PAPERS-01…07, D29)** | **CLIENT-ACCEPTED TEMPORARY EXCEPTION** (2026-10-07) | Not in this release; post-release item. Procedural control, **not** code-enforced (RC still supports `PAPER_PDF`). Production starts with zero Previous Papers data; dev `PAPER_PDF` QA fixtures are not copied; production smoke verifies zero exposed. `tasks/evidence/client-exceptions-2026-10-07/` |
| 19 | Owner browser CMS (no SQL/Git for the client) | PASS | CL-07/CL-09 hosted; owner tabs browser suites |
| 20 | Owner CSV mock import (template, Check file, row errors, import, duplicate skip, 2–6 options, A–F, unpublished) | PASS | Local 21 unit + 9 browser (`3c6369e`); hosted owner run on the unpublished QA mock + read-only DB check (`hosted-ui-content-2026-10-06/csv-verify.txt`): draft, 2 questions, 0 duplicates after re-import, answers valid. QA mock left unpublished |
| 21 | AAI modules 1–30 from supplied files | PASS (dev) — imported as unpublished drafts; publishing is the owner's decision in the CMS | Owner rights attestation; owner-run import (`aai-import.txt`) after the 415 fix `e559379`; read-only `verify_aai_dev.py` 18/18: 30 chapters, 1/2/10 Not specified, Topic 4 Auditing + Overheads, exactly 28 PDFs byte-identical (SHA-256 + size) to the supplied files, entitled, nothing published, nothing extra (`aai-verify.txt`) |
| 22 | Privacy / Terms / Refund pages (supplied wording) | PASS | hosted bytes = word-for-word-tested build; footer links everywhere. Client note: Refund §2 "Please include:" has no list in the source PDF |
| 23 | Backup / restore (encrypted, rehearsed) | PASS (dev) | pre-0012/pre-0014 encrypted backups + rehearsals; production first run = row 31 |
| 24 | Production migration tooling (9I) | PASS | `e5962ab`: 17 offline tests, 26/26 guard mutants killed |
| 25 | Performance release baseline (not the 4k–5k test) | PASS | `tasks/evidence/perf-baseline-2026-10-06/` |
| 26 | 4k–5k concurrency | **CLIENT-ACCEPTED TEMPORARY EXCEPTION** — accepted post-handover measured gate, **not** a proven guarantee | REQUIREMENTS §8 / D27 |
| 27 | Operations runbook (Neon/Pages/R2) | PASS | `docs/DEPLOYMENT.md` §10 |
| 28 | Production Neon project/Auth/Data API/worker login | **EXTERNAL BLOCKER** | Client-owned Neon production project |
| 29 | Google OAuth production client, Brevo sender | **EXTERNAL BLOCKER** | Client Google Cloud + Brevo |
| 30 | Razorpay LIVE key id/secret + separate live webhook secret | **EXTERNAL BLOCKER** | Client Razorpay live activation |
| 31 | Production R2 content + backup buckets, backup secrets, alerts | **EXTERNAL BLOCKER** | Client approval to create in the logged-in Cloudflare account; GitHub backup secrets |
| 32 | Domain financepsuguide.com → Pages | **EXTERNAL BLOCKER** (until rows 28–31) | Cloudflare NS active; 2026-10-07: not attached to Pages, HTTP serves a registrar parking page, HTTPS times out |
| 33 | Client handover package | NOT STARTED (after production smoke) | — |

**Verdict now: no production claim.** Open: 28–32 (production provisioning/domain), 33 (after smoke). Rows 8a and 18
closed by the client exceptions of 2026-10-07; row 21 becomes PASS only after production verification.
