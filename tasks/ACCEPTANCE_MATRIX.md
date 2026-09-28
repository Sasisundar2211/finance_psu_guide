# Owner CMS — CL-01..CL-15 acceptance status (branch `build/owner-cms-dev`)

Updated 2026-09-28 after the **hosted regression run** of the F1–F6 fixes on the `cms-dev` preview
(deployment `94334018`, commit `e4fc36a`, Neon `phase9-development` incl. migration 0004, private R2
`finance-psu-content-dev`). Supplied matrix: `E:\Downloads\ACCEPTANCE_MATRIX.md`. Rule kept from the supplied
matrix: **no row is PASS until its live browser test completes.** Evidence: first run
`tasks/evidence/cms-dev-2026-09-27/` (findings F1–F6); regression + read-only production-isolation audit
`tasks/evidence/cms-dev-2026-09-28-regression/` (`R01`–`R10`). All six findings re-tested PASS.
After the regression the temporary owner grant was revoked and the synthetic run's accounts, content and
dev R2 object were removed (audit rows kept), so the cms-dev library is now empty. A new hosted run needs
a new, client-approved temporary owner grant.

Scope of every PASS below: development preview + synthetic content only. Nothing here is production approval.
Email verification in the CMS run was **SIMULATED** (test addresses only). Real-inbox E3/E6 and Google E7
were then run **by the client personally** (owner-confirmed manual PASS, 2026-09-28).

| ID | Status | Evidence now | Still required |
|---|---|---|---|
| CL-01 | PARTIAL | Hosted owner, library and reader pages in the site design; desktop and 375 px mobile, no page overflow (`04`, `14`, `15`, `R03`, `R05`); library names subject and chapter (F4 fixed) | Client logo/imagery and final copy; public homepage |
| CL-02 | PARTIAL | Owner created a generic and an exam-specific course in the hosted browser | Final client-approved course name |
| CL-03 | PARTIAL | Paper metadata table + validation (SQL/unit tests); real-content test RC-PAPER prepared (`tasks/content-acceptance/REAL_CONTENT_ACCEPTANCE.md`); scanned-paper codecs (JBIG2, JPEG 2000) now render (were blank — `tasks/evidence/content-compat-2026-09-28/`) | Filter UI; hosted upload of one rights-cleared sample paper; D29 access-tier decision |
| CL-04 | PARTIAL | Hosted: subject → chapter → MCQ PDF uploaded, published, read in the reader by an entitled student; library groups subject → chapter with names (F4 fixed, `R03`); Summary / Mind map show "Coming soon" | Summary + Mind-map files in a hosted run (3 R2 files per chapter; tests RC-MCQ/RC-NOTES/RC-MAP prepared); final subject/chapter names and sample files |
| CL-05 | PARTIAL | Model sets need subject or exam (DB CHECK + validation); real-content test RC-MODEL prepared | Approved model-question PDF, hosted publish |
| CL-06 | BLOCKED | Mock tests excluded | Client decision on format/timing/marking |
| CL-07 | **PASS (dev)** | Hosted real-browser run: non-owner 403 (page + API ×4), owner grant via operator command with recorded approver, upload → private preview (byte-identical, `private, no-store`) → rights approval → publish → entitled student read → unpublish → student 404; negatives: no-approval publish 409, edit resets approval, fake PDF refused, unknown/malformed/traversal ids 404. **Regression after fixes:** preview and student read in the new reader (`R02`, `R04`), unpublish → library + reader refuse (`R10`), student → all owner routes incl. link 403 | Repeat on production only after production approval; owner training recording |
| CL-08 | PARTIAL | Hosted: upload is a private draft; publish refused without approval and again after an edit reset it; audit trail complete; local pre-upload checker `pdf_preflight.py` (REJECT/REVIEW/OK, 8 tests) | Client-cleared real samples and source manifest |
| CL-09 | **PASS (dev)** | Hosted: one stored file linked to three courses — the third **through the new owner-UI "Link to course" control** (F6 fixed, `R01`); student entitled only via that course reads it; R2 listing shows **one** object (no duplicate upload); empty-choice refused; student cannot link (403) | Exam-specific offering names (client) |
| CL-10 | BLOCKED | Deliberately no prices/products in 0003 | Approved price matrix; Razorpay test mode (9G) |
| CL-11 | PARTIAL | No paid services added; R2 free tier dev bucket; owner grant and revoke are audited operator commands (revoke verified: `/admin/` → "Owner access required", API 403) | Quota measurement; owner training without CLI (owner grant is still an operator command) |
| CL-12 | **PASS (dev)** | Hosted E1–E9: **36 automated PASS / 0 FAIL**, twice (before and after the fixes: `e2e-E1-E9-hosted.txt` in both evidence folders) + **E3, E6, E7 owner-confirmed manual PASS** (client, 2026-09-28; attestation, not automated — `manual-auth-owner-confirmed.md`); displaced session now lands on `session_conflict` (F1 fixed, `R08`); `phase9-dev` preview untouched | Repeat on production only after production approval |
| CL-13 | PARTIAL | Hosted: library and public catalog list only published items; unpublish removes them immediately; items a student cannot open say "Course access required" (F3 fixed, `R06`) | Real published totals on an approved homepage |
| CL-14 | PARTIAL | Hosted: rights basis + evidence + editorial approval required; edit resets approval; audit row for every owner action | Signed rights manifest; rejected/cleared test with real documents |
| CL-15 | PARTIAL | Hosted: in-page PDF.js reader (F2 fixed): one authorized GET, rendered from memory, **no Download control**, Print present, no console/CSP errors, fits 375 px (`R04`, `R05`); PDFs `private, no-store`, `nosniff`; displaced session → `session_conflict` (F1 fixed, `R08`); production isolation audited read-only (no production deployment/bindings, production bucket empty); **dev backup → encrypted → restore → verify → 0004 rollback rehearsal PASSED** (21 tables identical by row count and content digest) and **Pages rollback/roll-forward rehearsal PASSED** on an isolated alias (`tasks/evidence/rehearsal-2026-09-28/`) | Performance run on real devices; R2 legs of D26 backup (need client-owned tokens); production release drill; test real client PDFs (JPEG 2000/JBIG2 decoding fixed without a CSP change, verified locally; hosted check after next deploy) |
