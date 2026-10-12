# Client temporary release exceptions — 2026-10-07

Recorded against release candidate RC1 `b8c175928b31c7769c69f2d330d6585fbb1ce193`
(`release/finance-psu-production-rc1`), carried into RC2. The developer personally confirmed on 2026-10-07 that both
exceptions are genuine, client-approved, and are to be recorded. Client text verbatim.

## Exception 1 — Previous Papers (REQ-PAPERS-01…07, D29) — compliance row 18

> The Previous Papers module (REQ-PAPERS-01…07 / D29) is not included in this production release.
> No Previous Papers content will be created or published in production during this release.
> The client approves production launch without this module and accepts it as a post-release item.

Scope of the control (stated plainly, not overclaimed):
- **Procedural, not code-enforced.** The RC does not enforce Previous Papers fail-closed globally: it still supports
  the `PAPER_PDF` asset kind with `public` / `authenticated-free` / `entitled` access policies, and `/api/catalog`
  lists `PAPER_PDF` as a kind.
- Production starts with **zero** Previous Papers data. The 4 published `PAPER_PDF` QA fixtures on cms-dev
  (`phase9-development`) are development data and are not imported or copied into production.
- Production smoke must verify: zero `PAPER_PDF` assets / `paper_metadata` rows in production, and no paper item
  exposed by the public or student catalog.
- The D29 build (importer, reconciliation, listing, protected delivery) is a post-release item.

## Exception 2 — Phone OTP (MSG91 + DLT, D35) — compliance row 8a

> Phone OTP activation is pending MSG91/DLT provider approval and credentials.
> The engineering path is fail-closed; no successful SMS delivery is claimed.
> The client approves launch with email/password and Google authentication active while phone OTP remains unavailable.

Verified in RC1 source (read-only, 2026-10-07):
- `serverless/lib/sms.js:51` `createSms()` returns `null` unless `SMS_PROVIDER` is set (and its MSG91 settings).
- `serverless/lib/neon-webhook.js:95-97` with no SMS client, `send.otp` logs `sms_not_configured` and answers
  `503 sms_unavailable`; no code is sent; OTP and number are never logged.
- Production keeps `SMS_PROVIDER` and every MSG91 secret **absent**.
- Developer decision (option b): the phone-login option is **hidden** in the UI until MSG91/DLT is live (RC2).
- No successful SMS delivery is claimed.
