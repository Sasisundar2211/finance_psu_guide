# Owner CMS — CL-01..CL-15 acceptance status (branch `build/owner-cms-dev`)

Updated 2026-09-28 after the **hosted browser run** on the `cms-dev` preview (deployment `4f9382ca`, commit
`b4c9a29`, Neon `phase9-development`, private R2 `finance-psu-content-dev`). Supplied matrix:
`E:\Downloads\ACCEPTANCE_MATRIX.md`. Rule kept from the supplied matrix: **no row is PASS until its live
browser test completes.** Full results, findings F1–F6 and screenshots:
`tasks/evidence/cms-dev-2026-09-27/hosted-browser-results.md`.

Scope of every PASS below: development preview + synthetic content only. Nothing here is production approval.
Email verification in the CMS run was **SIMULATED** (test addresses only). Real-inbox E3/E6 and Google E7
were then run **by the client personally** (owner-confirmed manual PASS, 2026-09-28).

| ID | Status | Evidence now | Still required |
|---|---|---|---|
| CL-01 | PARTIAL | Hosted owner + library pages in the site design; desktop and 375 px mobile screenshots, no overflow (`04`, `14`, `15`) | Client artwork and copy; subject/chapter names on the library (F4) |
| CL-02 | PARTIAL | Owner created a generic and an exam-specific course in the hosted browser | Final client-approved course name |
| CL-03 | PARTIAL | Paper metadata table + validation (SQL/unit tests) | Filter UI; hosted upload of one rights-cleared sample paper |
| CL-04 | PARTIAL | Hosted: subject → chapter → MCQ PDF uploaded, published, read by an entitled student; Summary / Mind map show "Coming soon" | Summary + Mind-map files in a hosted run; library must show subject/chapter names (F4) |
| CL-05 | PARTIAL | Model sets need subject or exam (DB CHECK + validation) | Approved model-question PDF, hosted publish |
| CL-06 | BLOCKED | Mock tests excluded | Client decision on format/timing/marking |
| CL-07 | **PASS (dev)** | Hosted real-browser run: non-owner 403 (page + API ×4), owner grant via operator command with recorded approver, upload → private preview (byte-identical, `private, no-store`, rendered in headed browser) → rights approval → publish → entitled student read (rendered) → unpublish → student 404; negatives: no-approval publish 409, edit resets approval, fake PDF refused, unknown/malformed/traversal ids 404 | Repeat on production only after production approval |
| CL-08 | PARTIAL | Hosted: upload is a private draft; publish refused without approval and again after an edit reset it; audit trail complete | Client-cleared real samples and source manifest |
| CL-09 | PARTIAL | Hosted: one stored file (one asset, one R2 object) linked to two courses; student entitled to course B only reads it | Owner-UI control to link an existing document (F6) — linking used the owner API in this run |
| CL-10 | BLOCKED | Deliberately no prices/products in 0003 | Approved price matrix; Razorpay test mode (9G) |
| CL-11 | PARTIAL | No paid services added; R2 free tier dev bucket | Quota measurement; owner training without CLI (owner grant is still an operator command) |
| CL-12 | **PASS (dev)** | Hosted E1–E9: **36 automated PASS / 0 FAIL** (`e2e-E1-E9-hosted.txt`) + **E3, E6, E7 owner-confirmed manual PASS** (client, 2026-09-28; attestation, not automated — `manual-auth-owner-confirmed.md`); `phase9-dev` preview untouched | Repeat on production only after production approval |
| CL-13 | PARTIAL | Hosted: library and public catalog list only published items; unpublish removes them immediately | Real published totals on an approved homepage |
| CL-14 | PARTIAL | Hosted: rights basis + evidence + editorial approval required; edit resets approval; audit row for every owner action | Signed rights manifest; rejected/cleared test with real documents |
| CL-15 | PARTIAL | Hosted: PDFs `private, no-store`, `nosniff`, loaded once into memory (`blob:`); displaced session loses access on next request; mobile layout OK | Viewer without Download (F2, D11.4); displaced-session message wording (F1); performance run; backup/restore/rollback drill |
