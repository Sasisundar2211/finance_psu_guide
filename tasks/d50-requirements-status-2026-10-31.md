# D50 requirement status (23 items, audit `tasks/d50-ux-audit-2026-10-27.md` on `feat/d50-ux`)

Base: deployed D48 `a13a1d0`. "Mock" means real Chrome against the local UI mock with sample data: 17 pages at 375, 768, 1200 and 1366 px in light, under the production CSP, with axe, overflow and script-error checks. None of this is production evidence until the release runs and its post-deploy checks pass.

| # | Feature | Status | Evidence |
|---|---|---|---|
| 1 | Loading skeletons | BUILT, mock pass | Library, sets, courses, mock tests, blog; leave with content or an error |
| 2 | Optimistic updates with rollback | BUILT, mock pass | Blog and announcement status; a refused publish rolls back, both run in the browser |
| 3 | CMS command menu | BUILT, mock pass | Ctrl/⌘ K, arrows, Enter, Esc; axe 0 |
| 4 | Undo notifications | BUILT, mock pass | Blog, announcement and course undo run in the browser; resource "Restore as unpublished" is built on the same path and not run |
| 5 | Safe SWR | BUILT, unit and mock pass | D50-3 allow-list; a planted protected path is neither replayed nor overwritten |
| 6 | Public pre-rendering | BLOCKED, client decision | D50-9 |
| 7 | View transitions | WITHHELD | Chrome raised page errors when a page redirected during load (signed-out visitor on a protected page, seen on cms-dev), and handling the promises did not stop them. Existing reduced-motion rules are unchanged (D50-9) |
| 8 | Mobile touch targets | BUILT, mock pass | ≥ 44 px on 17 pages at 375 and 768 px with touch; links inside a sentence are excluded (WCAG 2.5.8 inline exception) |
| 9 | OTP autofill | N/A in production | Phone login off (D35); `autocomplete="one-time-code"` already on both forms |
| 10 | Tabular numbers, balanced headings | BUILT | CSS; no assertion beyond axe and screenshots |
| 11 | Card geometry | BUILT, mock pass | Cards in a row measured equal in height |
| 12 | Light and dark | BUILT, HIDDEN, client approval of the look | Toggle hidden and stored choice ignored (D50-2). Dark passed axe contrast on 17 pages on candidate `2fec9fb`; repeat when it is switched on |
| 13 | Back to top | BUILT, mock pass | Appears after one screen, returns, moves focus to main |
| 14 | Reading progress | BUILT, mock pass | Policy pages and articles |
| 15 | Recently viewed | BUILT, OFF, client decision | D50-4; unit tested; browser confirms nothing stored while off; display not exercised in the browser |
| 16 | Text size | BUILT, mock pass | Grows, persists across reload |
| 17 | Searchable FAQ | BLOCKED, client text | D50-9; `listFilter` already suits it |
| 18 | CMS drafts (mock attempts already saved) | BUILT, mock pass for blog | Announcements share the helper; the course form has no long text and is not included |
| 19 | Password visibility | PASS in production | Shipped in D48; toggled at 3 widths on production |
| 20 | Reading time | BUILT, mock pass | Article page |
| 21 | Filters, sort, search | BUILT, mock pass | Library, sets, courses, mock tests, blog; shown from 4 items |
| 22 | Table of contents | BUILT, mock pass | Policy pages; articles only when they have 3 or more headings, which today's plain-text bodies never do |
| 23 | Accessible notifications | BUILT, mock pass | Owner toast, status or alert role; public `announce` |
