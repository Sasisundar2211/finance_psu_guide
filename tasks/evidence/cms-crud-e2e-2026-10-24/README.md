# Hosted owner CMS CRUD run — cms-dev (2026-10-22 → 2026-10-24)

Environment: Cloudflare Pages alias `cms-dev.finance-psu-guide.pages.dev`, Neon branch `phase9-development`
(guarded by `neon_dev.py verify`), private dev R2 prefix `dev/`. Production untouched (Pages `137d252e` = `37146d6`;
Neon production ledger 18 applied, 0020 pending, 0021 absent — read-only `neon_prod.py plan`).

Deployed commits during the run (each through `deploy-cms-dev.sh`: branch guard → clean tree → vitest → SQL → tooling → build → deploy):
`3bafc67` (e51d77db) → `fd376c6` (00f02c55) → `ba33278` → `01e1823` (a7213cf2, final). Remote CI `serverless-ci` on `e9b13dc`: success (run 39837880206).

Method: the owner signed in by hand (Google) in a headed browser; every operation ran in that page through the site's own
`PSU.apiFetch` (same session, nonce, origin and Worker → Neon → R2 path as the Content Manager buttons), plus UI-driven
steps for the new screens. Disposable records carry the tag `crud-e2e-mvjwh9ta`. Database checks are read-only.

## Session / authorization

| Check | Result |
|---|---|
| Content Manager tabs visible (10, incl. Homepage) | PASS |
| Browser nonce = `profiles.active_session_nonce`, bound to the newest Neon Auth session (D20) | PASS |
| Account is a `cms.owners` member; owner API 200 | PASS |
| Anonymous `GET /api/admin/catalog` / `/api/admin/blog` / `/api/admin/homepage` | 401 PASS |
| Cross-origin `PATCH /api/admin/homepage/hero` | 403 INVALID_ORIGIN PASS |
| Student-session refusal on hosted | NOT VERIFIED (no test-student sign-in in this run; covered by SQL suites) |

## Phase 1 (76 operations) and Phase 2 (30 operations)

Phase 1: 74/76 PASS on first run; the 2 failures were harness errors (wrong field name for the version id); the corrected
restore then PASSED (current version switched back, state stays published, 2 versions kept).
Phase 2: 30/30 PASS. UI-driven: Homepage tab image upload + status save, blog draft preview, examination-folder checkbox +
Topic form — PASS.

## Entitlements (disposable dev student `0bb9ec41-…`, e2e course)

| Step | API | Row after | `cms_can_read(student, e2e study PDF)` | Audit rows |
|---|---|---|---|---|
| Grant, 7 days, reason | 200 | `owner-grant`, expires 2026-10-31, active | true | 1 |
| Adjust, 14 days | 200 | expires 2026-11-07 | true | 2 |
| Revoke, reason | 200 | row kept, revoked, revoke reason | false | 3 |

## Database reconciliation (before → after cleanup)

All `crud-e2e-mvjwh9ta` records end with `public_visible = false`:
- archived (ever published, so delete refused by design): course, price plan, mock test (+ archived mock plan), practice
  question, study PDF (2 file versions), question set, previous paper, content subject, examination folder;
- unpublished drafts (delete refused: ever published): blog post, announcement;
- deleted (never held content): plain "UI Exam" subject, checkbox examination folder and its topic, one draft PDF;
- homepage: all five slots back to the shipped wording and artwork;
- entitlement row kept as revoked; 0 orders/payments created;
- `cms.audit` rows only increased (76 → 96 since the run started); none deleted.
Retained by design: 4 uploaded images in `cms.images` (none publicly served) and 4 private R2 file versions of archived
resources.

## Defects found by the hosted run (all fixed on `feat/owner-cms-crud`, tested, redeployed)

| Commit | Defect | Also in production? |
|---|---|---|
| `fd376c6` | `/api/home` had no Pages Function mount (static 404); new guard test maps every router path to a mount | no (new route) |
| `ba33278` | Public-access resources never listed in `/api/catalog` (stale second-line filter) | **yes** (`37146d6`) |
| `01e1823` | Neon Auth 5xx/429 mapped to 401 → browser logs the owner out; now 503, session kept | **yes** |
| `3bafc67` | library hash scroll used bare `location` (unhandled rejection in tests) | no (new code) |

Low-severity note: image uploads are checked by signature only, so a corrupt image with a valid header is accepted
(existing course-thumbnail behaviour too).

## Public site after cleanup (anonymous, after the ~90 s edge cache)

`/api/catalog`, `/api/courses`, `/api/mock-tests`, `/api/blog`, `/api/announcements`, `/api/home`: 200, no e2e data;
`/api/home` homepage overrides `{}`. Archived paper PDF, draft post, both replaced homepage images: 404.
`/`, `/model-question-sets/`, `/library/`, `/admin/`: 200. Catalog 37 items incl. the 28 AAI question sets (unchanged).
Rendered homepage (browser): original banner; Previous Papers / Study Material / Mock Tests = Coming Soon (not links),
Model Question Sets = Available → `/model-question-sets/`; no owner images. Owner tabs' APIs all 200 after cleanup.
