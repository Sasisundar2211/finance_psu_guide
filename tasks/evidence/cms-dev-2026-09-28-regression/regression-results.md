# Hosted regression after F1–F6 fixes — cms-dev preview

- Preview: `https://cms-dev.finance-psu-guide.pages.dev`, deployment `94334018`, commit `e4fc36a`
- Data: Neon `phase9-development` (branch guard verified; migration 0004 applied there only), private R2
  `finance-psu-content-dev`
- Date: 2026-09-28 01:45–02:30 IST. Browser: gstack browse, **headless** Chromium. The new reader renders
  to a canvas with PDF.js, so no built-in browser PDF viewer is needed (the old blob-tab approach needed
  headed mode).
- Accounts and content: the preserved synthetic run `f20e9a` (owner + student `@example.com`, synthetic
  1451-byte PDF). One extra synthetic course was created in the UI: "SYNTHETIC TEST course C f20e9a (UI link test)".
- Automated local gates at the same commit: vitest 174/174, SQL 74/74 (0001–0004; two mutation probes on
  0004 and two on the client code were each caught), Django reference suite 549 OK.

## Findings re-tested

| Finding | Check on the hosted preview | Result | Evidence |
|---|---|---|---|
| F2 viewer (CL-15) | Student "Open PDF" → `/library/read/?id=…`: page 1/2 rendered, Next/Previous, Zoom, Fullscreen, **Print** present, **no Download** control, no `blob:` navigation, exactly **one** API request (`/api/assets/<id>/pdf`), no console/CSP errors | PASS | `R04` |
| F2 mobile | Fresh load at 375 px: page width = viewport (375/375), canvas fitted 325 px in a 349 px stage | PASS | `R05` |
| F2 owner | Private preview uses the same reader (`preview=1` → owner-only route), renders the draft/published file | PASS | `R02` |
| F4 hierarchy (CL-04) | Library: subject heading → chapter → MCQs/Summary/Mind map; owner list shows "Subject / Chapter" per document | PASS | `R03`, `R01` |
| F6 reuse (CL-09) | Owner UI "Link to course": empty choice refused with a message; linking to course C succeeded ("nothing was uploaded again"); row lists all 3 courses; student entitled **only via course C** could read it | PASS | `R01` |
| F3 label | Entitlement revoked → library shows "Course access required" (no button); direct reader URL still refused by the server | PASS | `R06`, `R07` |
| F5 status | After Private preview the status line reads "Private preview opened in a new tab…" (no stuck "Working…") | PASS | — |
| F1 wording (D20) | Same student signs in + claims on a second client; the browser's next protected request lands on `/accounts/login/?error=session_conflict` — "You were signed out because your account was signed in on another device." | PASS | `R08` |

## Negative security tests (after the fixes)

| Test | Expected | Actual |
|---|---|---|
| Anonymous `GET /api/assets/readable`, PDF route, owner preview | 401 | 401 ×3 PASS |
| No cookie + never-issued random nonce (must stay "ended", not "conflict") | 401 | 401 PASS |
| No cookie + malformed nonce (`' OR 1=1--`) | 401 | 401 PASS |
| Cross-origin POST to the new link route | 403 | 403 PASS |
| `POST /api/assets/readable` (not routed) | 404 | 404 PASS |
| Raw R2 key path on the site | 404 | 404 PASS |
| Student session → admin catalog, **link-to-course**, unpublish, preview API | 403 | 403 ×4 PASS |
| Student opens reader with `preview=1` | refused | "You do not have access to this study material." PASS |
| Reader with non-UUID id | no request, message | PASS |
| Reader with unknown UUID | refused | "This document isn't available…" PASS (`R09`) |
| Student without entitlement, direct reader URL | refused | PASS (`R07`) |
| Owner unpublishes → student library and reader | removed / refused | PASS (`R10`) |

## E1–E9 authentication regression (hosted)

`e2e_live.py --app https://cms-dev…`: **36 PASS / 0 FAIL**, 3 MANUAL (E3/E6/E7 — already
owner-confirmed PASS by the client on 2026-09-28, see `../cms-dev-2026-09-27/manual-auth-owner-confirmed.md`),
1 INFO. Log: `e2e-E1-E9-hosted.txt`. Throwaway accounts deleted by the script.

## Incident during the run (disclosed)

A mistyped CSS selector clicked **Unpublish** on the synthetic document (the confirm dialog was
auto-accepted). Dev-only synthetic content; it was republished through the owner UI (approval retained,
as designed) and the run continued. No other data was affected.

## Known limits (not defects of this fix)

- Printing prints the page currently shown (same as the approved Django reader).
- The reader fits the page width on load; rotating a phone does not refit (same as Django).
- "No download" means no download control and no browser PDF viewer. Bytes still reach the browser;
  screenshots, developer tools and printing to PDF remain possible (D15 allows printing).
- PDFs with JPEG 2000 images need PDF.js's WebAssembly decoder, which the CSP does not allow
  (`wasm-unsafe-eval`). Test with the client's real sample files before launch.
