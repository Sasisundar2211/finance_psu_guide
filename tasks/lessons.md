# Lessons (Phase 9B)

## 2026-09-27 — API-level E2E hid a page bug (E6)
- **What happened:** `e2e_live.py` exercised password reset by calling `/api/auth/*` directly and passed, but the real reset page sent an empty email (it disabled the form, then read it; browsers drop disabled fields from `FormData`) and showed a neutral "sent" message over the 400.
- **Rule:** a flow is not "passed" until it has been driven through the actual page in a real browser (or a DOM test that honours browser form semantics), not only through the API it calls.
- **Rule:** in page handlers, read form values before disabling the form.
- **Rule:** a neutral anti-enumeration message is only for a 2xx from the server; a non-2xx must surface as an error.

## 2026-09-27 — "Duplicate account" and "E5 not working" were not what they looked like
- **What happened:** repeat signups got Neon Auth's decoy 200 (no identity created), and our page said "Account created", which read like a duplicate. The two-browser test signed out between logins, so a displaced session never existed.
- **Rule:** before calling an identity defect, prove distinct user IDs in the database; before calling an enforcement defect, prove two concurrent sessions existed (use `scripts/watch_sessions.py`).
- **Rule:** manual test instructions must say what NOT to do (e.g. "do not sign out in browser A before logging in on browser B").

## 2026-09-27 — A 429 is not a pass or a fail
- **What happened:** back-to-back live suites made Neon Auth rate-limit sign-in (HTTP 429); the "old password refused" check stopped the run. After a 90 s cooldown the unchanged check returned 401 and the suite passed 36/36.
- **Rule:** treat 429 as inconclusive: stop, wait out the window, rerun the unchanged check; never widen an assertion to accept it. Space live suites apart. (Neon Auth's sign-in rate limit also matters for students behind one shared IP, e.g. campus Wi-Fi — measure before launch.)

## 2026-09-28 — A loose selector clicked a destructive button
- **What happened:** during the hosted run, `click "#asset-list button.secondary:last-of-type"` hit **Unpublish** instead of "Link to course" (the confirm dialog was auto-accepted). Dev-only synthetic data; republished and disclosed in the evidence.
- **Rule:** in browser automation, click only exact refs from a fresh `snapshot -i` (or an id/text-anchored selector), never a positional CSS selector — especially on pages with destructive buttons behind confirm dialogs.

## 2026-09-28 — A secret scan that does not gate the commit is not a gate
- **What happened:** `gitleaks …; git add …; git commit` ran in one chain; gitleaks reported 1 finding and the commit still happened (the finding was a pre-existing dummy test password, but that was only known afterwards).
- **Rule:** make the commit conditional on the scan result (`scan | grep -q "no leaks found" && git commit …`), and read any finding before committing.

## 2026-09-29 — An upstream library's documented default is not the managed tenant's policy
- **What happened:** rev 2 of the rate-limit proposal reasoned from Better Auth's documented `/sign-in/email` default (3 per 10 s) and predicted Neon would throttle classrooms. The client said not to assume it; T0 measured 5 per ~10 s on direct calls and **no** limit at that rate through our proxy — the opposite risk.
- **Rule:** for a managed service, label library defaults as "unverified for this tenant"; measure with a small, stop-early probe and ask the provider before building a plan on them.

## 2026-09-29 — Git Bash rewrote Docker paths, so gitleaks scanned the wrong thing
- **What happened:** `docker run -v D:/…:/repo … gitleaks dir /repo/…` from Git Bash turned `/repo/…` into a Windows path; gitleaks scanned the container's own filesystem ("5 leaks") and `git --staged` scanned 0 bytes with an error. Both looked like results.
- **Rule:** set `MSYS_NO_PATHCONV=1` for Docker from Git Bash, and gate commits on `git diff --cached | docker run --rm -i zricethezav/gitleaks:latest stdin --redact` — check the "scanned ~N bytes" line is non-zero, not only "no leaks found".

## 2026-09-29 — A DOM shim that is simpler than the DOM hid a lock bug
- **What happened:** P3's `busy()` used "has `querySelectorAll`" to tell a form from a lone button. The test shim's fake button had no `querySelectorAll`, so 220 tests passed; on the hosted page a real `<button>` (which has it) was never disabled. Only hosted testing with a stubbed 429 showed it.
- **Rule:** test fakes must model the real element's API surface for any property the code branches on (a `<button>` is an Element: it has `querySelectorAll`, `tagName`, …). Branch on an explicit property (`tagName`), not on method presence.
- **Rule:** keep one hosted check per UI state change even when unit tests are green; stub `window.fetch` on the deployed page to reach states (429, 5xx, network error) that must not be produced for real.

## 2026-09-30 — A piped test run does not gate a commit
- **What happened:** `bash courses.browse.sh | grep … | tail -2 && git commit …` committed the Resources tab although the script had failed: the pipeline's exit status was `tail`'s. The failure was a fragile test selector (first `.badge` on the page, which changed once a second course existed), not an app bug, but that was only known afterwards.
- **Rule:** run each check to a file, test `$?` of the check itself (or `set -o pipefail`), and only then commit. Never chain a commit after a pipe that ends in `grep`/`tail`/`head`.
- **Rule:** browser-test selectors must be scoped to the component under test (e.g. the editor column), not "first match on the page"; run each tab script after the others on the same mock state to catch it.

## 2026-10-01 — A deploy ran after its build failed
- **What happened:** `npm run build …; wrangler pages deploy …` deployed although the config step had failed (public Data API URL not set in the local shell). Functions bundle from source and the served `config.js` was unchanged, so nothing broke — by luck.
- **Rule:** deploy only through `serverless/scripts/deploy-cms-dev.sh` (guard → clean tree → tests → build → deploy, `set -e`); never hand-chain build and deploy.

## 2026-10-01 — The mock UI server hid a router defect
- **What happened:** all owner-tab browser tests passed against `test/ui-mock/server.mjs`, but the real router read every array as `[body, status]`, so student search broke on cms-dev.
- **Rule:** a UI slice is not done until one hosted run goes through the real Worker router; give list endpoints a 0/1/2-row router test.

## 2026-10-08 — A Razorpay stub without `.on()` hid the payment.failed wiring
- **What happened:** 95f6a01 added `rzp.on("payment.failed", …)`. vitest stayed 812/812, but the checkout browser suite stubs `window.Razorpay` with only `open()`, so the page threw before opening checkout (check 3 of 37). The real SDK has `.on()`; only the full browser gate caught it.
- **Rule:** when page code starts using a new method of a third-party object, extend every stub of that object in the same commit (same rule as 2026-09-29: fakes model the real API surface).
- **Rule:** a new Worker route the page calls needs a matching ui-mock route that mirrors the Worker's status codes (422 for malformed input), or the browser suite never exercises it.

## 2026-10-22 — vitest "green" can still exit 1
- Pattern: filtering vitest output for `Tests ` hid 9 unhandled rejections (`Errors  9 errors`); the deploy gate caught it.
- Rule: judge a test run by its EXIT CODE and the `Errors` line, never by the pass count alone.
- Rule: page scripts read the URL via `window.location.*` (the test shims provide `window.location`, not a bare `location`).
- Rule: on Windows, Python `write_text` writes CRLF; patch files with `write_bytes`/`newline=""` or the Edit tool, then `file` check.

## 2026-11-06 — Editorial revision and structured release verification
- The client's latest six-section brief supersedes Option B. Reverify availability, qualify incomplete syllabus areas, and keep the exact newly approved headline without carrying earlier editorial assertions into tests.
- Release guards must use test process exit status plus structured failure/unhandled-error results, never an exact passed-test count. A production-config build can change dynamically enumerated test counts; any guard failure stops release until reviewed.

## 2026-11-08 — Client imagery is a required acceptance contract

- Inventory original client assets and their intended section associations before redesigning. Do not infer permission to hide them from Coming Soon labels, generic audit heuristics or stale implementation tests.
- Preserve required images on desktop and mobile; qualify availability in visible copy instead of removing art. Restore original source bytes and full meaningful content, with responsive dimensions and image-by-image evidence.
- An integrity verifier must retain the failing raw response, its hashes and a minimal diff at the first mismatch. Diagnose established deterministic transforms with narrow regression-tested reversals; never assume provenance metadata proves exact served bytes.

## 2026-11-09 — Score tracking cancelled by client
- Never present score history, progress analytics or automated-scoring marketing as current or future scope.
- Remove interface/roadmap commitments while retaining historical student data, entitlements, payments, security audits and reconciliation logs. Database retirement requires separate schema approval.
