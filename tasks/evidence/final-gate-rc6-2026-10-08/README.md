# RC6 final release gate — 2026-10-08 — PASS (27/27)

**Gated commit: `49f2c979e877f3232f61b59eb881c944e145d2ff`** (`release/finance-psu-production-rc6`), five commits on top of
RC5 `3ac6cfa`:

| Commit | Scope | Requirement / decision |
|---|---|---|
| `89e2631` | "Sign up with Google" on the signup page (same provider/flow as login; email/password unchanged) | REQ-ACC-04, D14, D19 |
| `d33dbab` | Migration 0015 + rollback + 14 SQL tests; D36 recorded in DECISIONS.md | D36-1…D36-6 |
| `074968e` | Owner announcement routes + public `GET /api/announcements` (edge-cached); optional metadata validation | D36-1/2 |
| `eb243e4` | Owner CMS: Announcements tab; original price, exam pattern, highlights, blog category | D36-1/2 |
| `49f2c97` | Homepage strip + dynamic sections, shared course/mock/blog/practice cards, Previous Papers text-only teaser | D36-1/3/4/5, REQ-WEB-03/04/05, REQ-MOCK-02 |

Run from the clean worktree `D:/financepsuguide-rc2` (tree clean before/after).

| Step | Result |
|---|---|
| vitest | 801/801 (RC5 764 + 37 RC6 tests) |
| script tests | 53/53 |
| live branch guard / migration dry run | OK `phase9-development` / nothing pending (0015 applied to **dev only**, see below) |
| build + pages check + tree clean | OK |
| browser suites (11, incl. new `home.browse.sh`) | 200 ok, 0 fail |
| SQL suite | 342/342 (RC5 328 + 14 for 0015 incl. rollback down/up) |
| guarded cms-dev preview deploy | `49f2c97` → deployment `dca70107` |
| hosted D32 smoke / 12 public routes / anon 401 | PASS / all 200 / `/api/auth/token` 401, `/api/admin/catalog` 401 |
| hosted announcements | `GET /api/announcements` 200; anon `/api/admin/announcements` 401 |
| WhatsApp links on `/` / poster absent / phone UI hidden | 3 (header, footer, CTA) / PASS / PASS |

## Non-production database change

Migration 0015 was applied with `scripts/neon_dev.py migrate` to the **development** branch `phase9-development` only,
followed by `refresh-schema` and `verify` (OK). This is required for the cms-dev preview. **Production is untouched**:
no `neon_prod.py` apply, no production deploy. Production still serves RC5 (`45a3d286`).

## Visual acceptance (before → after)

Before: `../rc6-product-structure-2026-10-08/before/` (production RC5). After: `../rc6-product-structure-2026-10-08/after/`.

- `home-desktop`, `home-tablet`, `home-mobile`, `courses-desktop`, `courses-mobile`, `course-detail-desktop`,
  `mock-tests-desktop`, `blog-desktop`, `library-desktop`, `practice-desktop` — cms-dev preview (dev data). The dev branch
  has no announcement, so the strip is correctly hidden there.
- `admin-announcements-local-fake`, `home-strip-local-fake`, `home-strip-mobile-local-fake` — local UI fake seeded with
  clearly labelled **sample** data (not client content), to show the editor, list badges and the strip.

Observed: a course without a plan shows "Pricing to be announced" and no Enroll/checkout; a planned course shows price and
validity only (no original price is invented); counts are published-row counts; no practice progress anywhere; 375 px has
no horizontal scroll (also asserted in `home.browse.sh`).

## Recorded

- **CLIENT QUESTION CONTENT NOT SUPPLIED / NOT AVAILABLE IN PROVIDED PACKAGE.** No questions were written or imported
  by engineering; practice/mock content appears only when the owner adds it.
- Mock series / sections: out of scope (D36-4). Previous Papers: presentation only, fail-closed (D36-5).
- financecareer.in: not used; no text, assets, branding or layout copied.
- Razorpay: ENGINEERING READY — PROVIDER APPROVAL PENDING.
