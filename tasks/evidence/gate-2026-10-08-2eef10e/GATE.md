# Release gate — `2eef10e` (2026-10-08, cloud container, local steps only)

Candidate: `release/final-green-sprint` @ `2eef10e` (95f6a01 + gate fix). Production stays RC6.2 `a4fa24d`.
No schema migration in 95f6a01 or 2eef10e (`git diff a4fa24d 2eef10e -- serverless/db` is empty).

## Result: LOCAL GATE PASS · HOSTED GATE NOT RUN

| Step | Result | Log |
|---|---|---|
| vitest | 812/812 | `logs/vitest.txt` |
| Offline script suite (`scripts/test_*.py`) | 53/53 | `logs/offline.txt` |
| SQL suite | 352/352 on local PostgreSQL **16.15**. The project baseline is PG 18; this does not prove PG 18 behaviour | `logs/sql.txt` |
| Browser suites (`test/ui-mock/*.browse.sh`, 11) | all pass: home 38, checkout 44, courses 12, resources 18, papers 8, practice 10, mocks 16, blog 9, import 9, student 37, students 12 | `logs/ui-*.txt` |
| PAPER_PDF lifecycle | in vitest (`cms-owner-api.test.js`) + papers browser suite 8/8 | — |
| verify-payment | 5 vitest + 7 browser checks (forged and valid callback, payment.failed, no access from the callback) | `logs/ui-checkout.txt` |
| Mutation proof | recorded earlier: callback HMAC input mutated → 1 failed; restored → 39/39 | commit `95f6a01` message |
| Secret scan | gitleaks 8.28.0, tracked tree + all history: 0 real secrets (4 dummy test fixtures) | — |
| Preview deployment | **NOT RUN**: this container's network policy refuses api.cloudflare.com | — |
| Hosted preview smoke | **NOT RUN**: same reason | — |

## Failure found and fixed (stop → triage → fix)

`95f6a01` FAILED the checkout browser suite at check 3 (`logs/baseline-a4fa24d-ui-checkout.txt` shows the
same suite 37/37 on RC6.2). Cause: the page now calls `rzp.on("payment.failed")`; the suite's
`window.Razorpay` stub modelled only `open()`. Production code unchanged; `2eef10e` fixes the stub, adds the
ui-mock `verify-payment` route (422 on malformed ids, like the Worker) and 7 checks. Lesson 2026-10-08.

## Browser harness used here

The gstack `browse` binary is not available in this container. `shim/` is a Playwright stand-in for the
commands the suites use (goto, js, click, fill, select, upload, dialog-accept, console, url, viewport).
Environment adjustments, none in app code:
- Bootstrap 5.3.3 is served from the npm package because cdn.jsdelivr.net is blocked here; SHA-384 of both
  files equals the pages' SRI values.
- `beforeunload` dialogs are accepted (Playwright otherwise cancels navigation away from a dirty page).
- Fixture PDFs were minimal synthetic `%PDF` files.
Each suite ran with a fresh mock server and browser. The owner's gstack run on Windows stays the reference.
