# N4 — P5 print layout fix and reader-security regression

Commit `66304a2` (`site.css` print rules + `reader.test.js` +2), deployed in `aa760ab2` (cms-dev), 2026-09-29 02:07.

## Print layout (local render harness, production CSP, headless Chromium print) — `print-matrix.txt`

- Control (committed CSS): on US Letter the bug reproduces — **2 sheets, sheet 1 only the heading, image on
  sheet 2** (`print-output/old-jpx-1280x900-default-sheet1/2.png`); on A4 1 sheet but the heading is printed.
- Fixed: **24/24** = JPEG, JPEG 2000, JBIG2 × 1280 px / 375 px × fit / 2× zoom × A4 / Letter → **1 sheet**, page
  image on sheet 1, heading not printed (`print-output/fixed-*.pdf`, `fixed-jpx-1280x900-z0-letter-sheet1.png`).
- Known limit unchanged: Print prints the page currently shown (as in the approved Django reader).
- Guard: `test/reader.test.js` "reader print layout (P5)" (2 tests; both fail against the old CSS).
  vitest 196/196, 8 consecutive clean runs. One earlier full run showed "1 failed" right after the CSS file was
  restored during the mutation check; it did not recur in 8 reruns and the failing test was not captured —
  disclosed as unexplained.

## Reader-security regression (hosted, `aa760ab2`, verified student without course access) — `hosted-reader-security.txt`

| Check | Result |
|---|---|
| Unknown document id | refused ("This document isn't available…"), nothing rendered |
| Student with `preview=1` | refused ("You do not have access…") |
| Non-UUID id | "This study material link is not valid.", no request |
| API: PDF / owner preview / owner catalog | 404 / 403 / 403 |
| Download control, `blob:`/`download` links, iframes | none; Print present |
| CSP on `/library/read/` | unchanged (no `unsafe-eval` / `wasm-unsafe-eval`) |
| Anonymous reader | redirects to login (R1 checks) |

Not run: a hosted authorized print of a published document — that needs a temporary owner grant to publish
synthetic content, which this stage did not approve. The authorized render + print path itself is unchanged
code (CSS only) and was verified hosted on 2026-09-28 (S3 T1–T7) and locally for all codecs above.
