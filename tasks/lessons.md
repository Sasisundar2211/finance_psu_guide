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
