# Owner CMS — CL-01..CL-15 acceptance status (branch `build/owner-cms-dev`)

Updated 2026-09-27 after the first real integration. Supplied matrix: `E:\Downloads\ACCEPTANCE_MATRIX.md`
(identical copy inside `D:\Finance_PSU_Owner_CMS_Development_Slice\finance_psu_cms_starter\`).
Rule kept from the supplied matrix: **no row is PASS until its live browser test completes.**

What is now real (not mocked):
- Migration `0003_owner_cms.sql` (reviewed adaptation of the supplied draft) **applied to Neon `phase9-development` only**;
  live checks: 9/9 `cms` tables RLS on, 0 table grants to browser roles, 0 CMS functions executable by
  `authenticated`, Data API refuses CMS RPCs, forged session refused as `psu_worker`.
- Worker routes `/api/admin/*`, `/api/assets/*`, `/api/catalog` with the real Neon Auth session + current
  `x-psu-session` nonce (no `x-test-role`), owner check in the database, private R2 binding with `dev/` prefix.
- Private R2 bucket `finance-psu-content-dev` (no r2.dev URL, no custom domain). `finance-psu-content` untouched.
- Owner page `/admin/`, student page `/library/`, `PSU.apiFetch` bridge; owner/entitlement grants only via
  `scripts/neon_dev.py grant-owner --by …` / `grant-entitlement`.

Not yet run: real-browser owner → publish → student flow, real R2 upload (local run uses the simulated bucket
unless remote bindings are used), hosted preview, E1–E9 after these changes.

| ID | Status | Evidence now | Still required |
|---|---|---|---|
| CL-01 | PARTIAL | Owner + library pages built in the site design system (layout tests) | Browser screenshots desktop/mobile; client artwork and copy |
| CL-02 | PARTIAL | `cms_create_course` live on dev DB; SQL-tested; owner UI form | Owner creates the real generic course in a browser; final course name |
| CL-03 | PARTIAL | Paper metadata table + validation; library lists papers with company/role/year | Filter UI; one rights-cleared sample paper |
| CL-04 | PARTIAL | Subject → chapter → MCQ/Summary/Mind-map in DB, Worker, owner UI; library shows "Coming soon" for missing types | Browser run with 3 real R2 files and an authorized student read |
| CL-05 | PARTIAL | Model sets need subject or exam (DB CHECK + validation) | Approved model-question PDF, browser publish |
| CL-06 | BLOCKED | Mock tests excluded | Client decision on format/timing/marking |
| CL-07 | PARTIAL | Owner-only enforced in the DB on every call (SQL 24 tests; Worker 19 tests; live grant probe) | **Real owner browser run: upload → preview → clearance → publish → student read; negative checks** |
| CL-08 | PARTIAL | Uploads are private drafts; DB `CHECK approved_publication`; publish re-checks under row lock; edit resets clearance | Client-cleared samples and source manifest |
| CL-09 | PARTIAL | `course_assets` links; `entitled` access through linked course grants (SQL-tested) | Hosted reuse across two offerings without re-upload |
| CL-10 | BLOCKED | Deliberately no prices/products in 0003 | Approved price matrix; Razorpay test mode (9G) |
| CL-11 | PARTIAL | No paid services added; R2 free tier dev bucket | Quota measurement; owner training without CLI |
| CL-12 | PARTIAL | Auth code unchanged except the additive `PSU.apiFetch`; vitest 151/151 | Rerun E1–E9 live + hosted preview; production approval |
| CL-13 | PARTIAL | Library shows only published items; no counts invented | Real published totals on an approved homepage |
| CL-14 | PARTIAL | Rights basis + evidence + editorial approval required; audit rows for every owner action | Signed rights manifest; rejected/cleared test with real documents |
| CL-15 | PARTIAL | PDFs `private, no-store`, loaded once into memory; displaced session → 409 | Browser/mobile/performance run, backup/restore/rollback drill |
