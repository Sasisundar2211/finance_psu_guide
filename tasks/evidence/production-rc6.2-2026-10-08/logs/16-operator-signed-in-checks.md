# Operator-run signed-in checks on production RC6.2 `e53f4249` (= a4fa24d) — 2026-10-08

Run by the owner/operator with `!` (masked password prompts; credentials never printed, stored or seen by
engineering). Results as reported by the operator, 2026-10-08 ~15:20 IST.

## `tooling/prod_rc62_owner_cms.py` — RC6.2 OWNER CMS: **PASS** (read-only)

- owner sign-in 200; D20 session claim 200; `GET /api/admin/catalog` 200
- 28 AAI resources, all `MCQ_PDF`, all `draft` (none published)
- chapter "Topic 4 — Auditing + Overheads"; Topics 1, 2, 10 "Not specified" unchanged
- served owner CMS labels `MCQ_PDF` "Chapter-wise MCQ e-book"

## `../production-migration-rc6-2026-10-08/tooling/prod_rc6_signed_in.py` — RC6 SIGNED-IN SMOKE: **PASS 14/14**

- email/password sign-up 200 (one new account, created by the operator)
- student: sign-in 200, claim 200, `/api/admin/catalog` 403, `/api/admin/announcements` 403 (→ /dashboard/)
- owner: sign-in 200, claim 200, `/api/admin/catalog` 200, `/api/admin/announcements` 200 (→ /admin/)
- `/admin/` serves the Announcements tab; original-price, mock exam-pattern/highlights and blog-category UI present

This closes the earlier 13/14 run (sign-up 503, diagnosed as a Neon cold start against the 1.5 s D32 limiter
timeout — `../production-migration-rc6-2026-10-08/logs/11-signup-503-diagnosis.md`, fixed in RC6.1 and accepted on a
suspended production database — `../production-rc6.1-2026-10-08/logs/05-cold-start-acceptance.txt`).
