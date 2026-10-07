# Production owner CMS acceptance — 2026-10-07

Target: `https://financepsuguide.com/admin/` (production RC3 `a485f61f`, from 22:24 IST RC5 `45a3d286`), owner
`financepsuguide@gmail.com` (production user `47b67eae-2c1d-4e2a-83e6-7696a6861aad`, granted by Sasi Sundar).
The owner **intentionally published the course** at 23:42:35 IST (confirmed 2026-10-08; see
`../production-owner-ux-2026-10-07/README.md`). No resource/PDF was published and no content was modified; Razorpay and
SMS untouched.

## Status: PENDING owner screenshots (independent data verification: PASS)

The browser walkthrough is performed manually by the owner. It counts as PASS only once the six captures below are
saved in `screenshots/` and each row is ticked.

| # | Capture (file in `screenshots/`) | Must show | Done |
|---|---|---|---|
| 1 | `01-course-list.png` | Courses tab: **AAI Finance Course Bundle**, exam-specific (AAI) | ☑ 23:42:08, then "Unpublished"; published intentionally by the owner at 23:42:35 |
| 2 | `02-subject-chapters.png` | **AAI Topics 1–30** linked to the course; chapters Topic 1 … Topic 30; Topics 1, 2, 10 "— Not specified" | ☐ |
| 3 | `03-resource-list.png` | Resources: 28 STUDY_PDF items, access `entitled`, all **draft**; Topic 4 → Auditing + Overheads | ☐ |
| 4 | `04-resource-details-versions.png` | one resource's details and its version (stored size matches the table below) | ☐ |
| 5 | `05-owner-pdf-preview.png` | the owner preview of that PDF rendering in the in-page reader | ☐ |
| 6 | `06-draft-state.png` | the **resources** still draft with Publish offered but not pressed (the course itself is published by owner decision) | ☐ |

Do not press Publish, Delete, Archive or Replace during the walkthrough.

## Independent verification (read-only) — PASS 20/20 — `logs/aai-db-r2-verification.txt`

Neon READ ONLY session + R2 downloads (temporary copies deleted). Counts: courses 1, subjects 1, course–subject
links 1, chapters 30, assets 28, stored files 28, `PAPER_PDF` 0, practice + mock questions 0; every asset `STUDY_PDF`
and `draft`; course `draft` (at verification time, 21:4x IST; published intentionally later at 23:42:35); no duplicates; chapter titles = the RC4 plan; Topics 1, 2, 10 without resource; Topic 4 =
Auditing + Overheads; the other 26 topics exactly one PDF; every asset points at its current stored object under
`prod/assets/`; database SHA-256 + size = the client ZIP for all 28; **R2: 28/28 downloaded objects byte-identical to
the ZIP** (`AAI_Topics_1_30_Beautiful_Clean_With_WhatsApp - Copy.zip`, sha256
`dfacfb4fc5826cf66b0476e326bc343a486c10026f18c8689ed20fa08fee43fa`).

Owner-session check of the same data through the owner API (what `/admin/` renders): `logs/prod_owner_cms_view.py`
(read-only, masked password) — **PASS 9/9**, `logs/owner-cms-view.txt` (2026-10-08 00:01 IST): owner catalog 200; course visible (status published); AAI Topics 1–30 linked; 30 chapters Topic 1..30; 28 resources, all draft; Topics 1, 2, 10 without resource; Topic 4 = Auditing + Overheads; `/admin/` 200.

## Access control (already PASS, `prod_admin_authz.py`)

anonymous `/api/admin/catalog` 401 · ordinary student 403 · owner 200 · `/admin/` 200.
