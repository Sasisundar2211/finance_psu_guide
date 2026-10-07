# RC6 — product structure / CMS polish — audit + plan (STOPPED before coding: migration required)

Base: production RC5 `3ac6cfa7487d04ca20b63322f697632a9e0b2840` (deployment `45a3d286`). Reference site
financecareer.in = information architecture only (no branding, text, assets or pixel layout copied).
Before screenshots (signed out, 2026-10-08): `tasks/evidence/rc6-product-structure-2026-10-08/before/`.

## 1. Audit — what exists (live production schema + RC5 code)

| Need | Already supported | Gap |
|---|---|---|
| Course card: thumbnail, title, exam badge, description, price, validity | `cms.courses` (title, description, offering_kind, exam_tag, thumbnail_image_id); `cms.price_plans` (price_paise, validity_days, on_sale); public `cms_public_catalog()` returns these | **short description** — derive from the first paragraph of `description` (no column) |
| Original price + discount "only if configured" | — | **no column** → `original_price_paise` (nullable) on `price_plans`, `mock_price_plans` |
| Counts: study PDFs, practice MCQs, mock tests per course | `cms_public_catalog().counts` = subjects, chapters, published resources only | **function change**: add published STUDY_PDF count, published practice-question count, linked published mock count |
| Course detail: topics, plans, related courses | catalog has subjects→chapters→resource counts, plans | related = same `exam_tag` (client-side, no schema) |
| Mock card/detail: title, classification, duration, question count, plans, marks | `cms_public_mocks()` returns classification (subject-wise/exam-wise), durationMinutes, questionCount, marks, plans, linked courses | **"exam pattern" / "highlights" text** — no column → optional owner-entered `exam_pattern`, `highlights`; **test series / sections** — not modelled; **not added** (would invent structure); listing groups by classification |
| Practice modules (topic, question count, course, progress, Practice Now) | `cms.practice_questions` per chapter (published state); student progress has no store | **public per-chapter count** (function change); "progress if signed in" — **no progress store exists** (practice records no attempts by design) → shown only if derivable client-side (sessionStorage) or deferred |
| Blog card: category, title, excerpt, date | `blog_posts` slug/title/excerpt/published_at | **no category** → nullable `category` |
| Previous papers UI | `cms.paper_metadata` (paper_number, company, role_or_exam, exam_year, exam_date) + owner `papers.js`; client exception row 18 + REQ-PAPERS fail-closed | **no public access opened**: public page shows a teaser ("Previous papers — coming soon"), no metadata, no bytes. Owner metadata/publication UI polished only. |
| Announcement / exam-update bar | — | **new table + owner functions + public function + `/api/announcements` + admin module** |

## 2. Requirement / decision status (project rule: no feature without REQ-* or approved decision)

Announcements, blog category, original-price display and mock exam-pattern/highlights text are **new client scope**
(client request 2026-10-08). Proposed record: **DECISIONS.md D36** "Public product structure and announcements"
listing exactly these additions, the "real CMS values only / never invent counts or prices" rule, and that Previous
Papers stay fail-closed (row 18 exception unchanged). To be added with the RC6 commit.

## 3. Migration 0015 — DRAFT (not applied): `tasks/proposals/0015_announcements_public_metadata.sql`

Additive only; no data rewritten; rollback file planned (`db/rollback/0015_*.down.sql`). Contents:
1. `cms.announcements` (title, kind ∈ exam_update|course|mock_test|result|important|general, short_message, optional
   link — site path or https URL, priority 0–100, starts_at, expires_at, status draft|published, version, audit cols);
   RLS enabled, no policies (functions only), like every `cms.*` table.
2. Owner functions (SECURITY DEFINER in `app_private`, pinned search_path, owner + session check like existing
   `cms_*`, audit rows, optimistic `version`): list / create / update / set_status (publish, unpublish) / delete
   (delete only if never published, else unpublish — same rule as other content).
3. Public `cms_public_announcements()`: published AND starts_at ≤ now() AND (expires_at IS NULL OR now() < expires_at),
   ORDER BY priority DESC, starts_at DESC, LIMIT 5; returns display fields only.
4. Nullable columns: `blog_posts.category`, `price_plans.original_price_paise`, `mock_price_plans.original_price_paise`
   (CHECK > price_paise), `mock_tests.exam_pattern`, `mock_tests.highlights`.
5. `CREATE OR REPLACE` of `cms_public_catalog` (+ studyPdfs, practiceQuestions, mocks counts; per-chapter
   practiceQuestions; plan originalPricePaise), `cms_public_mocks` (+ examPattern, highlights, originalPricePaise),
   `cms_public_blog_list/_post` (+ category), and the owner update functions for blog posts, price plans, mock price
   plans and mock tests (accept the new optional fields). Output keys only ever added, never renamed/removed.

## 4. Runtime changes (after approval of §3)

- Worker: `GET /api/announcements` (edge-cached like `/api/courses`); owner routes `/api/admin/announcements[...]`.
- `lib/cms`: service + neon-adapters for announcements; pass-through of the new optional fields.
- Public pages (static HTML + vanilla JS, no SPA): homepage order (announcement strip above header → hero → latest
  updates → popular courses → popular mock tests → practice modules → study materials → previous-papers teaser →
  latest blog → WhatsApp CTA → footer); course cards/detail; mock cards/detail; practice module cards; blog cards;
  "Pricing to be announced" state when a course/mock has no plan. Strip: rotates through ≤5 active items, pauses on
  hover/focus, respects `prefers-reduced-motion`, hidden when none, no popup.
- Owner CMS: new "Announcements" tab (create/edit/schedule/publish/unpublish); new optional fields in Courses→plans,
  Mocks, Blog editors.
- Unchanged: auth/session/D20/D32, entitlement model, protected PDF delivery, Previous Papers fail-closed, payments
  fail-closed, SMS hidden.

## 5. Tests and release

vitest (API routes, cards render only real values, no price/discount/count invented, "Pricing to be announced",
strip active/expired/scheduled/priority/rotation/hidden), SQL suite for 0015 (RLS, owner-only writes, public function
window/ordering, CHECKs, rollback), browser suites extended (announcements tab, cards). Full gate on the exact RC6 SHA,
cms-dev preview, visual acceptance with after-screenshots (same 9 views + admin announcement editor, desktop/tablet/
mobile), production migration via guarded `neon_prod.py` (backup + restore rehearsal + typed APPLY), then deploy only
after approval.

## 6. Decisions needed from the client before coding

1. Approve migration 0015 as drafted (or strike items: e.g. drop `exam_pattern`/`highlights`, or drop original price).
2. Approve recording this scope as DECISIONS D36.
3. Practice "progress if signed in": defer (no progress store; practice records no attempts by design), or approve a
   client-side-only indicator (this browser only).
4. Mock "test series / sections": confirm NOT modelled in RC6 (each mock = one test; grouped by classification).
