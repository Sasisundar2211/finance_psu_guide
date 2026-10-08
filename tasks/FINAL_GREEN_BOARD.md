# Final green board (2026-10-08)

Supersedes the status column of `tasks/compliance-matrix-2026-10-06.md` (DECISIONS.md D37).
Allowed statuses: READY · PASS · LIVE · CLOSED — CLIENT CONTENT TO BE ADDED THROUGH CMS ·
CLOSED — OPTIONAL PROVIDER FEATURE NOT ENABLED. A row that still needs a provider or owner step names
that one step. No secret values appear in this file.

Production code: tag `finance-psu-production-rc6.2` → `a4fa24d` (deployment `e53f4249`).
Sprint branch `release/final-green-sprint` adds D37-3 (callback signature check, `payment.failed`) and this
evidence on top of `a4fa24d`. It is not deployed. Production stays on RC6.2 until the owner deploys it.

## Client content status

CLIENT INITIAL CONTENT (the only package supplied: `AAI_Topics_1_30_Beautiful_Clean_With_WhatsApp - Copy.zip`):
- AAI Finance Course Bundle
- 30 topics
- 28 MCQ PDFs
- all imported
- all `MCQ_PDF` ("Chapter-wise MCQ e-book")
- all draft/private
- Topic 4 = Auditing + Overheads

FUTURE CONTENT: OWNER-MANAGED THROUGH CMS. This covers additional MCQ e-books, notes/study material,
previous papers, mock tests, questions, blog posts, announcements and pricing plans.

Previous Papers: **Previous Papers CMS workflow READY; no client Previous Paper files were supplied in the
initial content package.**

## Content CMS acceptance (section A)

| Type | Label | Placement | Draft default | Publish/unpublish | Access policy | Storage | Public counts |
|---|---|---|---|---|---|---|---|
| `MCQ_PDF` | Chapter-wise MCQ e-book | course → subject → chapter (chapter required) | yes | yes | Entitled default, owner-editable | private R2 `<env>/assets/<id>/<objectId>.pdf` | published only (`mcqPdfs`, 0016) |
| `STUDY_PDF` | Study Material / Notes | course → subject → chapter (chapter required) | yes | yes | same | same | published only (`notesPdfs`, `studyPdfs`) |
| `PAPER_PDF` | Previous Paper | linked to course (subject optional, no chapter) | yes | yes | same | same | published only (`previousPapers`) |

No public permanent URL: PDFs stream through `/api/assets/<id>/pdf` after the server access check, `no-store`.
Drafts return 404 on the student route and are never named or counted publicly. Paper number, organisation,
exam, year and date are optional and stay blank unless the owner enters them.

Evidence (this session, 2026-10-08, branch `release/final-green-sprint`):
- vitest **812/812** (29 files), including the new PAPER_PDF owner path test
  (`test/cms-owner-api.test.js`: upload draft → private key, no URL in the reply → link to course → publish
  with rights → unpublish) and 5 new verify-payment tests.
- SQL **352/352** (`python -m unittest discover -s serverless/db/tests`) on a throwaway local PostgreSQL 16.15.
  The project baseline is PG 18; this run used PG 16 because it is what this container has.
  `test_0008_cms_content` + `test_0016_catalog_category_counts`: 45/45 (paper name-only, duplicates allowed,
  drafts never counted, MCQ / notes / papers counted separately).
- Mutation probe: dropping the payment id from the callback HMAC input fails the suite (1 failed), restored → 39/39.

## Board

| Area | Status | Evidence / one remaining action |
|---|---|---|
| Production | LIVE | RC6.2 deployment `e53f4249` (tag message). This session could not re-probe it: the container's network policy refuses financepsuguide.com |
| Auth (email/password, verification, reset, Google, single session, D32 limiter) | PASS | Compliance rows 4–7; RC6.1 limiter timeout fix `ce48fa8` |
| Phone sign-in (D35) | CLOSED — OPTIONAL PROVIDER FEATURE NOT ENABLED | Built and hidden, fail-closed (`b4d169d`). Action to enable: client activates MSG91 + DLT template |
| Owner CMS | PASS | Rows 19–20; tabs: courses, resources, papers, practice, mocks, blog, announcements, students |
| Content CMS (MCQ_PDF / STUDY_PDF / PAPER_PDF) | PASS | Section A above |
| AAI content | PASS | 28/28 byte-identical, all `MCQ_PDF`, draft/private (row 21, D36-7) |
| Previous Papers CMS | READY | Previous Papers CMS workflow READY; no client Previous Paper files were supplied in the initial content package |
| Notes, mocks, questions | CLOSED — CLIENT CONTENT TO BE ADDED THROUGH CMS | Engine and editors PASS (rows 12–14) |
| Blog | READY | Owner CRUD + public pages (D36) |
| Announcements | READY | Migration 0015, owner tab, homepage strip (D36-1) |
| Razorpay (engineering) | PASS | Order from server price, Standard Checkout modal, callback signature check (D37-3), `payment.failed`, dismiss, webhook HMAC, `payment.captured` + `status == "captured"` only, amount/currency match, lock-first idempotent grant (0010/0011 suites, checkout + webhook vitest) |
| Razorpay TEST payment on hosted | READY | Action: owner runs one test purchase on the deployed site with the rotated test keys stored as Pages secrets |
| Razorpay LIVE | READY | Action: owner generates LIVE key id/secret and a separate live webhook secret in the Razorpay Dashboard and stores them as production Pages secrets with `RAZORPAY_ALLOW_LIVE=true` |
| 4k–5k load test | READY | Tooling ready (`serverless/loadtest/`), baseline PASS (row 25). Action: owner confirms Workers Paid in Cloudflare Dashboard → Workers & Pages → Plans, then the staged 250→5000 run |
| Backup / restore | PASS | Production: encrypted production backup + restore verification, 40 tables identical (RC6.2 promotion evidence, reported by the owner; the files live on the owner machine and are not yet committed). Dev: encrypted backups + rehearsals (row 23) |
| Security | PASS | Secret scan below; owner gate tests on every admin route; RLS/grant SQL tests |
| GitHub | PASS | Private repo `Sasisundar2211/finance_psu_guide`: `main` = `a4fa24d` = RC6.2 |
| Tags | PASS | rc6 → `49f2c97`, rc6.1 → `ce48fa8`, rc6.2 → `a4fa24d` (local and remote tag objects identical) |
| Secret scan | PASS | gitleaks 8.28.0 over tracked files and all history: 0 real secrets; 4 matches are dummy test fixtures (`tests/payment_support.py`, `tests/test_auth.py`, `serverless/scripts/measure-quota.mjs`, `serverless/scripts/verify_0014_dev.py`) |
| Handover bundle | PASS | Full-history bundle of this commit; its SHA-256 travels beside the bundle in `finance_psu_guide.bundle.sha256` (a file inside the bundle cannot hold the bundle's own hash) |

## RC6.2 hosted evidence

The owner's read-only CMS check and operator-reported signed-in smoke 14/14 for RC6.2 (`a4fa24d`, deployment
`e53f4249`) are now committed in `tasks/evidence/production-rc6.2-2026-10-08/`, including
`logs/16-operator-signed-in-checks.md`. The final release branch still needs its own gate and deployment checks.
