# Release inventory — 2026-10-01 (from `git ls-files` on `build/owner-cms-dev` @ P1 close, not from memory)

Legend: ✅ present and exercised · 🟡 partial · ❌ missing · ⚠️ stale/mismatch

| Component | State | Where / what |
|---|---|---|
| Public Pages shell, accounts (signup, login, verify, reset, Google done) | ✅ | `serverless/public/{index.html,accounts/*}`, `static/js/{psu-auth,pages,nav}.js`, `partials/` |
| Owner CMS UI (7 tabs) | 🟡 | `public/admin/` — Courses/Resources/Papers/Students real (P1 PASS); Practice/Mocks/Blog report `PENDING_0009` |
| Student dashboard + My Courses + library + PDF reader | ✅ | `public/{dashboard,library,library/read}/`, `static/js/reader.js`, 0007 |
| **Student catalogue / course detail / plans page** (`/courses/`) | ❌ | linked from `partials/header.html`; no page → 404 |
| **Student practice MCQs** (REQ-COURSE-05) | ❌ | no page, no schema, no API |
| **Student mock tests: catalogue, attempt, autosave, server deadline, submit, results** (REQ-MOCK-01..05, D21, D23, D11.2) | ❌ | `/mock-tests/`, `/my/mock-tests/` linked, absent; no attempts schema/functions |
| **Public blog list + permalink** (`/blog/`) | ❌ | linked, absent |
| Workers/API | 🟡 | `functions/api/{admin,assets,auth,catalog,courses,session,thumbs}` — no payment, practice, mock or blog routes |
| DB migrations | 🟡 | 0001–0005, 0007, 0008 applied to dev; 0006 proposed only; 0009 (practice/mocks/blog), 0010 (Razorpay), 0011 (D32) absent |
| Auth integration (Neon Auth proxy, session claim, single session D20) | ✅ | `lib/auth-proxy.js`, `lib/session-claim.js`, 0001/0002 |
| Brevo / email | ✅ | Neon Auth SMTP config only (no repo code); provider test passed 2026-10-01 |
| R2 upload / access (private, entitlement-gated, versioned, no public URL) | ✅ | `lib/cms/*`, 0008; P1 hosted PASS |
| Previous papers (CMS) | ✅ | Papers tab + 0008 `paper_metadata` (name-only, nothing invented) |
| **Previous-papers importer (D29: dry-run, idempotent, reconciliation)** | ❌ | no importer in repo |
| Razorpay | 🟡 | `lib/razorpay-webhook.js` + test (verification core only); no orders, checkout, webhook Function, 0010 |
| Security / rate limiting | 🟡 | proxy Retry-After relay (P3); D32 per-account limiter not implemented |
| Backup / restore | 🟡 | `neon-backup.yml`, `r2-content-backup.yml`, `deploy/backup/*`, rehearsal scripts ✅; ⚠️ `nightly-backup.yml` is the OCI/SSH Django job (D18 forbids a VPS) |
| CI / deploy | 🟡 | `serverless-preview.yml` (tests → build → phase9-dev); local `scripts/deploy-cms-dev.sh`; ❌ no production deploy workflow; ❌ no production `wrangler.toml` env (deferred to 9I by design) |
| k6 / load test | 🟡 | `serverless/loadtest/*`, `scripts/loadtest_users.py`; `noCookiesReset` fix pending |
| Docs / runbooks | ⚠️ | see mismatches |

## Architecture / document mismatches
1. **Supabase still described as live** in the bodies of ARCHITECTURE.md, DEPLOYMENT.md, API.md, DATA_MODEL.md,
   SECURITY.md, TESTING.md, REQUIREMENTS.md (e.g. DEPLOYMENT.md "`supabase db push`", "Brevo … configured as
   Supabase Auth SMTP", backup "through the Supabase pooler"). D31 (`766d9ca`) only added a supersession banner.
   The implementation follows D31 (Neon). DEPLOYMENT.md cannot serve as the production runbook until rewritten.
2. **Migration numbering**: `tasks/todo.md` has two plans — old C-slices (0009 pricing, 0010 questions/mocks,
   0011 access/blog) vs. the 2026-09-30 plan (0009 practice/mocks/blog, 0010 Razorpay, 0011 D32). Pricing and
   access already shipped in 0008, so the 2026-09-30 numbering is the live one; the older list is stale.
3. **Nav/home promise features the serverless site does not have** (courses, mock tests, blog, practice).
4. **`nightly-backup.yml`** targets the OCI host over SSH, which D18 removed.
5. **Django reference** (`core/`, `templates/`, `tests/`, Docker, nginx) is still in the tree — allowed as the
   non-production reference until the 9J gate (D25/D29); it implements the student practice/mock/blog/checkout
   flows that the serverless app still lacks.

## Placement (client decision 2026-10-01)
- Student catalogue/course detail, practice, mock attempts/results, blog pages, dashboard links → **P2b** (P2 is one
  phase; it passes only when owner AND student journeys work on cms-dev). Library: `STUDY_PDF` (Study Material) is not
  listed by `/library/` today (only MCQ/Summary/Mind map) — fixed in P2b.
- D29 importer, production docs/runbook correction, OCI backup workflow removal, production deploy workflow/config →
  **P6** (see `tasks/todo.md`, "P6 — production integration").
