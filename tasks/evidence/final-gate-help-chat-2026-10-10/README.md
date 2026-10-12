# Help chat (D40, REQ-SUPPORT-01) — gate + live validation — 2026-10-10/11 — PASS (preview only; NOT production)

**Candidate: `21aada85d50abd61d5dcf5548b9abe753a159597`** (`feature/help-chat`, from `main` `b13e91d`, RC7).
cms-dev: `67e815e4` built with `PUBLIC_HELP_ORIGIN=https://help.financepsuguide.com`. Help site (`finance-psu-help`
Pages project, `help.financepsuguide.com`): `serverless/help-site/` at `dcc6983`.

## Gate (attempt 4) — PASS
vitest 868/868 · scripts 55/55 · guard/dry run OK (nothing pending) · build + pages check + tree clean · 13 browser
suites 286 ok / 0 fail (help suite 30) · SQL 378/378 · guarded cms-dev deploy · hosted: D32, public 200, anon 401,
announcements, analytics, WhatsApp/poster, phone UI hidden, D38 forms hidden, **help isolation** (config names only
the help origin; CSP `frame-src https://help.financepsuguide.com;`; "thunderbolt" 0× in main-site HTML/headers/JS;
help.js 200) · secret scan (diff `b13e91d..21aada8` + evidence) clean.

Earlier attempts (kept): `-attempt1-red` — stale error in the shared browse console from the live help-origin session
(harness; driver now clears the console first). `-attempt2-red` — the guarded deploy's vitest failed: build-config
test inherited the deploy's PUBLIC_HELP_ORIGIN (test made hermetic, `8cc76a5`). `-attempt3-pass-superseded` — PASS on
`8cc76a5`, superseded by the banner-overlap fix found in the cms-dev E2E (`21aada8`).

## Live help origin (https://help.financepsuguide.com), real browser
- Requests: `www.thunderbolt.com` (embed.js, widget page, JS, CSS, SVG icons, 3 woff2 fonts) and `api.thunderbolt.com`
  (`widget/public/theme/read`, message POSTs) only; plus the zone-injected Cloudflare Insights beacon, blocked by CSP
  (owner action: disable Web Analytics injection).
- CSP: only addition = `style-src 'sha256-i0tAZizBpv4l7ZCkExP17EBUVsEXrWsBgcM11up+JwA='` (loader's phone/tablet chat-bar
  `<style>`; without it the message box is hidden below 980 px). No style attributes, nonce or unsafe-inline needed;
  fonts/icons load inside the vendor frame (no img/font/media source needed on the help page).
- Storage: no cookies, no localStorage/sessionStorage/IndexedDB on the help page or in the vendor frame; a reload
  starts a new conversation. Provider receives IP/user agent by normal HTTP and the help origin (`parentOrigin`).
- Fixes found live: phone message box (hash, `8e1e185`); widget × left no way back (first-party "Start chat",
  `dcc6983`).
- Agent: 8 prompts + 2 → only generic "Thank you… received" acknowledgements: **AGENT KNOWLEDGE / RESPONSE CONFIG
  INCOMPLETE** (owner configures in the Thunderbolt dashboard). Invented nothing about prices/accounts/payments.
  ~10 test messages are in the owner's Thunderbolt inbox. Widget title "Chat" (vendor setting; owner action).
  Appearance read logs `widgetOwnerNotFound` (warning; defaults rendered).

## cms-dev end to end (signed out; signed-in simulated)
- Launcher on `/`, `/courses/`, course detail, `/blog/`, `/library/`, `/mock-tests/`, `/accounts/login/`; absent on
  `/mock-tests/attempt/` (and `/admin/` by code; signed out it redirects to login). No frame and no vendor script
  before the click on any page.
- Open → panel + `https://help.financepsuguide.com/` frame (no-referrer, sandbox), focus on Close; chat message sent by
  keyboard and answered; Escape closes, focus returns, reopen reuses one frame — at 1280, 390, 360, 320 px with the
  analytics banner shown: panel above the banner, in view, no horizontal scroll. No console errors except the blocked
  Cloudflare Insights beacon.
- Isolation with session-shaped values in cms-dev storage/cookies: help frame sees no storage, cookies or referrer;
  `parent.document` → SecurityError. No postMessage is used (none needed).

## Not done / blocked
Production (D40-5): client approval of the vendor + D40, Spaceship terms ([TO CONFIRM] items), privacy wording live.
Agent knowledge configuration and widget title (owner, Thunderbolt dashboard). A real signed-in student session on
cms-dev (dev password) was not used; isolation is enforced by the browser's origin boundary, verified above.
