# Hosted Owner CMS browser run — cms-dev preview

- Preview: `https://cms-dev.finance-psu-guide.pages.dev`, deployment `4f9382ca`, commit `b4c9a29`
- Data: Neon `phase9-development` (branch guard verified), private R2 `finance-psu-content-dev` (`dev/` prefix)
- Date: 2026-09-27 22:40 – 2026-09-28 00:05 IST. DNS: Windows system resolver set to 1.1.1.1 by the client
  (`nslookup` without a server argument and `curl` both resolved both previews).
- Browser: gstack browse (Chromium). Headless for the flows; **headed** for the two PDF render screenshots
  (headless Chromium has no PDF viewer, so blob PDFs cannot render there).
- Test run id `f20e9a`. Accounts: `psu-cms-owner-f20e9a@example.com` (owner grant approved by the client in
  chat; recorded in `cms.owners.granted_by`), `psu-cms-student-f20e9a@example.com`.
- Test file: `SYNTHETIC-TEST-cms-2026-09-27.pdf`, 1451 bytes, SHA-256
  `8be8ff2297cb7e66ea692bab4daf04af50a59dddf8b53b86862e486bc3c62f55`, every page labelled
  "SYNTHETIC TEST DOCUMENT - NOT CLIENT CONTENT".

## Email verification — SIMULATED, not real-inbox

Both CMS accounts were signed up through the real `/accounts/signup/` page. Verification was **simulated** by
setting `emailVerified=true` on these two `@example.com` test addresses only (script refuses any other
address). Real-inbox verification (E3) and real reset email (E6) remain **MANUAL, not run**.

## Owner workflow (real browser, real Neon Auth session + nonce)

| # | Step | Result | Evidence |
|---|---|---|---|
| O1 | Signup via page | PASS — neutral "check your inbox" message | `01` |
| O2 | Login before verification | PASS — refused, "Please verify your email first" | `02` |
| O3 | Verified account **without** owner grant opens `/admin/` | PASS — page "Owner access required"; API `GET /api/admin/catalog` → **403** | `03` |
| O4 | `neon_dev.py grant-owner --by …` then `/admin/` | PASS — "Owner content manager ready" | `04` |
| O5 | Create course, subject, chapter via forms | PASS — all three saved | — |
| O6 | Upload plain text named `.pdf` | PASS (refused) — "PDF signature missing"; nothing stored | `05` |
| O7 | Upload synthetic PDF, linked to course | PASS — private draft, rights pending | `06` |
| O8 | Publish before rights approval | PASS (refused) — "Rights and editorial approval are required" (409) | `07` |
| O9 | Private preview bytes | PASS — 200, `application/pdf`, `private, no-store, max-age=0`, SHA-256 identical to upload | — |
| O10 | Private preview renders (headed) | PASS — synthetic PDF shown in new tab from a `blob:` URL | `16` |
| O11 | Record rights + editorial approval (`owned`, `entitled`) | PASS — cleared, still draft | `08` |
| O12 | Edit title after approval | PASS — rights reset to `pending`; publish refused again | — |
| O13 | Re-approve, publish | PASS — `published` | `09` |
| O14 | Storage | PASS — key `dev/assets/<id>.pdf`; object in `finance-psu-content-dev` is byte-identical (SHA-256 match) | — |
| O15 | Audit trail | PASS — create×3, upload_draft, link, clear, edit_draft, clear, publish (in order) | — |
| O16 | Unpublish | PASS — back to draft; student loses access (below) | `17` |

## Student workflow

| # | Step | Result | Evidence |
|---|---|---|---|
| S1 | Library before course access | Lists the item with an **Open PDF** button (see finding F3) | `10` |
| S2 | Open PDF without access | PASS (refused) — "This document isn't available to your account"; API → 404 | `11` |
| S3 | `grant-entitlement` (dev-grant) then fetch | PASS — 200, 1451 bytes, SHA-256 identical, `private, no-store`, `nosniff`, `inline` | — |
| S4 | Open PDF renders (headed) | PASS — both pages visible, loaded from memory (`blob:`) | `13` |
| S5 | Library desktop / mobile 375 px | PASS — no horizontal overflow (scrollWidth = clientWidth) | `14`, `15` |
| S6 | After owner unpublish | PASS — library empty, PDF → 404, public `/api/catalog` → `[]` | `18` |
| S7 | Reuse: link same asset to course B (owner **API**, no UI control), republish, student entitled to **B only** | PASS — 200, same 1451 bytes, one asset row / one R2 object | — |

## Negative security tests (real sessions)

| Test | Expected | Actual |
|---|---|---|
| Anonymous `/api/admin/catalog`, `/api/assets/<id>/pdf`, forged nonce, cross-origin POST (earlier run, `http-anonymous.txt`) | 401/401/401/403 | PASS |
| Verified non-owner → admin catalog / preview / unpublish / create subject | 403 | 403 ×4 PASS |
| Student without entitlement → published `entitled` PDF | refused | 404 PASS |
| Unknown UUID / malformed id / `..%2F` traversal / raw R2 key path on site | 404 | 404 ×4 PASS |
| Non-PDF bytes with `.pdf` name | refused | PASS |
| Publish without approval; publish after edit reset approval | 409 | PASS ×2 |
| Unpublished item → entitled student | refused | 404 PASS |
| Single session: same student logs in on a 2nd client while browser is open | old browser loses access on next protected request | PASS — redirected to `/accounts/login/?error=session_ended` (see F1); DB shows only the newest session |
| Production R2 bucket does **not** hold the object | not found | **NOT CONFIRMED** — lookup errored; inspecting the error was blocked by the tool permission policy |

## E1–E9 authentication regression (hosted, `e2e_live.py --app https://cms-dev…`)

36 PASS, 0 FAIL, 3 MANUAL, 1 INFO — full log `e2e-E1-E9-hosted.txt`. MANUAL: E3 real-inbox verification,
E6 real reset email, E7 Google consent. Throwaway accounts deleted by the script.

**Update 2026-09-28:** the client personally ran E7 (Google login), E3 (real-inbox verification) and E6
(real-inbox reset + login) on this preview — all PASS, **owner-confirmed manual** results, recorded in
`manual-auth-owner-confirmed.md`. They are not automated results.

## Findings (not fixed in this run)

- **F1 (UX/wording, D20):** a displaced session on the CMS routes lands on `?error=session_ended`
  ("Your session has ended") instead of `?error=session_conflict`, because the claim Worker also revokes the
  other Neon Auth sessions, so the CMS Worker sees an invalid cookie (401) rather than a stale nonce (409).
  The Data API path still returns PSU01 → `session_conflict`. Security outcome is correct either way.
- **F2 (CL-15 / D11.4):** PDFs open in the browser's built-in viewer, which shows **Download** (and Print).
  The approved viewer is "no download, print allowed"; porting that viewer (9F) is still required.
- **F3 (UX):** the library shows **Open PDF** for `entitled` items to students without access; clicking gives
  a clear refusal, but the button should read e.g. "Course access required".
- **F4 (CL-04):** the library does not show subject or chapter names — only "MCQs: <title>".
- **F5 (UX):** owner "Private preview" leaves the status line on "Working…" after success (`app.js` never
  reports success for that action).
- **F6 (CL-09):** no owner-UI control to link an existing document to another course (API route works).
- **Note:** unpublish keeps the rights approval, so republish needs no re-approval (only edits reset it).
