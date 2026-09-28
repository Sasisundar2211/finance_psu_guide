# Real-content acceptance tests (prepared 2026-09-28, NOT yet executed)

For the five resource types of the owner CMS, run on the `cms-dev` preview (Neon `phase9-development`,
private R2 `finance-psu-content-dev`) once the client supplies approved PDFs.

**Preconditions (each needs separate client approval — none is given by this document):**
1. Client-approved, rights-cleared sample files: at least one per type (table below), plus the rights
   record for each (licence basis + where the evidence is held).
2. A temporary owner grant for a named test account (`neon_dev.py grant-owner --by "<approver>"`), revoked
   after the run.
3. A verified student test account; dev entitlement grants via `neon_dev.py grant-entitlement`.
No live payments are involved (entitlements are dev grants).

## A. Before any upload — local only (no upload, no login)

| # | Check | Tool | Pass |
|---|---|---|---|
| A1 | Pre-flight every file | `python serverless/scripts/pdf_preflight.py <files>` | no **REJECT**; every **REVIEW** item decided by the client (e.g. forms, attachments, scripts → remove or re-export) |
| A2 | Render every file in the real reader under the production CSP | `serverless/test/compat/README.md` | all pages drawn; no blank image areas; no "Unable to decode image" console warning; Hindi/symbols/₹ glyphs correct |
| A3 | Size and pages recorded | pre-flight output | ≤ 15 MB (CMS limit); page count matches the source |
| A4 | Codecs recorded | pre-flight `codecs` | if `JPXDecode` or `JBIG2Decode` appears, A2 is mandatory for that file (see §D) |

## B. Per-type hosted tests (owner UI, then student)

Common owner steps for every file: upload as a private draft → Private preview (reader, `preview=1`) →
record rights + editorial approval → publish → student check → unpublish check (at least once per type).

| ID | Type (CMS kind) | Requirement | Owner specifics | Student checks | Pass criteria |
|---|---|---|---|---|---|
| RC-MCQ | Subject/chapter MCQs (`MCQ_PDF`) | CL-04 | subject → chapter created with final names; upload with chapter | library: subject heading → chapter → "MCQs: <title>"; open in reader | renders; entitled student reads; unentitled sees "Course access required" |
| RC-NOTES | Revision notes / summaries (`SUMMARY_PDF`) | CL-04 | same chapter as RC-MCQ | "Summary" row under the chapter (no longer "Coming soon") | as RC-MCQ |
| RC-MAP | Mind maps (`MIND_MAP_PDF`) | CL-04 | same chapter; typically one large landscape page | "Mind map" row; zoom in/out and fullscreen legible on desktop and a phone | text readable at max zoom; no blank regions |
| RC-PAPER | Previous question papers (`PAPER_PDF`) | CL-03, D29 | paper number, company, role/exam, year as on the source (invent nothing, D29) | "Previous question papers" list shows company · role · year | metadata exactly as source; **access tier stays as the client decides (D29: fails closed until then)**; scanned papers render (JBIG2/CCITT/JPEG 2000) |
| RC-MODEL | Model questions (`MODEL_PDF`) | CL-05 | subject **or** exam tag + version label | "Model questions" list | renders; version label shown to owner |
| RC-REUSE | One file in two courses | CL-09 | "Link to course" on an uploaded file (no re-upload) | student entitled via the 2nd course only reads it | one R2 object (bucket listing), two course links |

Per file, also check: CL-01 layout at 375 px and desktop (no page overflow; reader fits width on load),
CL-13 only published items listed, CL-14 edit after approval resets approval and publish is refused.

## C. Negative tests with real files (hosted)

| # | Test | Expected |
|---|---|---|
| N1 | Publish before rights/editorial approval | 409 "Rights and editorial approval are required first." |
| N2 | Edit title after approval, then publish | refused until re-approved |
| N3 | Unentitled student opens the reader URL directly | "This document isn't available to your account…" (server 404) |
| N4 | Student requests `preview=1` / any `/api/admin/*` | refused (403) |
| N5 | Unpublish | library + reader refuse immediately |
| N6 | Anonymous request to the PDF route | 401 |
| N7 | A REJECT file from A1 (e.g. encrypted) uploaded anyway | refused by the CMS or unreadable — record which, and that nothing is published |

## D. JPEG 2000 / JBIG2 compatibility — done with synthetic files on 2026-09-28

Result and evidence: `tasks/evidence/content-compat-2026-09-28/`. Before the fix, JPEG 2000 and JBIG2
pages rendered **blank** with no visible error; after it (reader loads PDF.js's decoders; CSP unchanged),
both render like the JPEG control. With real files, A2 confirms this per file; if any file still shows
blank images, stop and record the console warning — do not publish it.

## E. Evidence to capture per run

Screenshots: owner list (hierarchy + courses), private preview, student library per section, reader per
type (desktop + 375 px), refusals N1–N6. Files: pre-flight output (`--json`), bucket listing (keys + sizes
only), audit rows for the run. Record: file SHA-256 of each uploaded PDF (proves the stored object is the
approved file), who approved rights, deployment id and commit.

## F. After the run

Revoke the owner grant (verify `/admin/` → "Owner access required"); keep or remove the real files per the
client's instruction (real content is not deleted without the client's say-so); update CL-03/04/05/08/09/14/15.
