# Owner CMS CRUD audit — 2026-10-22 (Phase 1)

Branch `feat/owner-cms-crud` from production `37146d6` (Pages `137d252e`). Worktree `D:/financepsuguide-cms-crud`.
Excludes migration 0020 (D46), D47 SEO and Razorpay LIVE by instruction. No production access used.

## Evidence so far

| Suite | Scope | Result on 37146d6 |
|---|---|---|
| vitest (30 files) | Worker router, owner gate before body parse, same-origin check, validation, R2 key rules, edge cache, admin UI model | **935/935 pass** |
| SQL (15 modules, real Postgres 18, migrations 0001–0019) | every owner function: owner+session+nonce re-check, student/anon/stale-session refusal, row locks + version CAS, archive/delete rules, audit rows, public visibility | **278/278 pass** |
| Hosted cms-dev browser (`test/hosted/p1-owner.browse.sh` style) | browser → Worker → Neon → R2 | **NOT RUN on this commit** — needs the owner to sign in by hand (scripts never see a password) |

Legend: **PASS-A** = passes the automated SQL + API suites (real database functions; Worker with stub adapters).
The brief's **PASS** (end to end in a browser) is only awarded after the hosted run. FAIL / NOT IMPLEMENTED / N/A as briefed.

## CRUD matrix

| Module | Create | Read | Update | Delete / Archive | Publish / Unpublish | Preview unpublished |
|---|---|---|---|---|---|---|
| Courses | PASS-A | PASS-A | PASS-A (title, description, kind, exam, thumbnail image) | Archive PASS-A; hard delete N/A (archive satisfies REQ-CMS-01) | PASS-A | NOT IMPLEMENTED (no draft course page) |
| Subjects / Chapters | PASS-A | PASS-A | PASS-A (+ reorder) | Delete PASS-A when empty & unlinked (`IN_USE` otherwise); Archive PASS-A | via archive | N/A |
| Study Resources (Study, Summary, Mind Map, MCQ e-book, Other PDF) | PASS-A (PDF signature, 15 MB, server key, SHA-256) | PASS-A | PASS-A metadata; replace file PASS-A (new key, atomic switch, rights re-confirmed); versions + restore PASS-A; reorder PASS-A | Delete PASS-A only never-published & unlinked (`EVER_PUBLISHED`); Archive PASS-A | PASS-A (rights + editorial attestation, Public/Signed-in/Entitled) | PASS-A (owner-only `/api/admin/assets/{id}/preview` in the reader) |
| Summary Notes / Mind Maps | same pipeline as Study Resources (kind SUMMARY_PDF / MIND_MAP_PDF) | | | | | |
| Previous Papers (PAPER_PDF) | PASS-A (name only required; org/exam/date optional, nothing invented — D29) | PASS-A | PASS-A | as resources | PASS-A | PASS-A |
| Model Question Sets | PASS-A via subject + "Topic N — …" chapters + MCQ_PDF (D42-4) | PASS-A | PASS-A | as resources/chapters | PASS-A | PASS-A |
| Examination folders | **DEFECT F2** — works only if the subject is titled exactly `Model Question Sets — <Exam>` (em dash); a hyphen hides the folder silently; the CMS gives no hint | PASS-A | rename = subject edit (same naming trap) | subject archive PASS-A | appears on first published set | N/A |
| Mock tests + questions | PASS-A | PASS-A | PASS-A (duration, marks, negative marks, attempts, course links, question edit/reorder) | question delete PASS-A; test Archive PASS-A; hard delete N/A (attempts) | PASS-A (refused with 0 questions); release results PASS-A | Partial: owner editor shows every question; no student-view preview |
| Practice MCQs | PASS-A | PASS-A | PASS-A | Delete PASS-A; state draft/published/archived PASS-A | PASS-A | editor only |
| Blog | PASS-A | PASS-A | PASS-A | Delete PASS-A never-published only (`ARCHIVE_INSTEAD`) | PASS-A | NOT IMPLEMENTED |
| Announcements (homepage "Latest exam updates") | PASS-A | PASS-A | PASS-A | Delete PASS-A (never-published) | PASS-A | N/A (one line) |
| Pricing plans (course + mock) | PASS-A (₹1–₹1,00,000, 1–3650 days, on-sale, original price) | PASS-A | PASS-A (never alters an existing order) | Archive PASS-A; delete N/A (orders reference plans) | on-sale flag | N/A |
| Homepage hero / banner image | **NOT IMPLEMENTED** (static file in `public/static/img/site`) | — | — | — | — | — |
| Homepage module cards (artwork, title, text, Coming Soon ↔ Available, link) | **NOT IMPLEMENTED** — hard-coded in `public/index.html` per D43-5 | — | — | — | — | — |
| Students | N/A (self sign-up) | PASS-A (directory, filters, details — D44) | N/A (only access, below) | N/A (D28 retention; orders RESTRICT) | — | — |
| Entitlements (course + mock) | Grant PASS-A (reason required, audited) | PASS-A | Adjust expiry PASS-A | Revoke PASS-A (row kept, audited) | — | — |
| Analytics | N/A | PASS-A | review/feedback moderation PASS-A | N/A | — | — |
| Orders / payments / audit | N/A for CMS | read via student details | N/A | **never deleted** — no CMS path exists (verified: no route, no function) | — | — |

## Security properties confirmed by the suites

- Every `/api/admin/*` route runs `cms.owner()` before reading any body; every SQL owner function re-checks owner + current session nonce (D20/D31.2) inside its transaction.
- Mutations require same-origin `Origin` and a content type; uploads checked by declared length before parsing and by content signature after.
- Students, anonymous callers, stale/displaced sessions and wrong nonces are refused (test_owner_cms, test_0008/0009/0015).
- Published/draft separation re-checked in SQL and again in the Worker (`publishedCatalog` filter); public JSON never carries storage keys or rights evidence.
- Private R2 only; replacement writes a new key and never touches the live object.

## Findings

| ID | Severity | Finding |
|---|---|---|
| F1 | **High (acceptance blocker)** | Homepage module cards and hero are hard-coded. When the client publishes Previous Papers, Study Material or Mock Tests, the homepage still says "Coming Soon" with no link — a code deploy is needed. No REQ covers homepage editing; needs a client decision (proposed D48). |
| F2 | Medium (defect) | Examination folder relies on an exact em-dash title. Typing `Model Question Sets - NMDC` creates a subject that never appears. Fix inside D42-4 (no new scope): CMS "New examination folder" helper that composes the title + tolerant matcher for `-`/`–`/`—`. |
| F3 | Low | No owner preview of an unpublished blog post, draft course page, or student-view mock. Resource PDFs are previewable. |
| F4 | Info | Production has 0 price plans, 0 mocks, 0 blog posts (content, not code). |
| F5 | Process | Hosted end-to-end run (owner sign-in on cms-dev) is still required before any row becomes PASS. |
