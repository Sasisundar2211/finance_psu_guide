# Production verification — 2026-10-12 (client-meeting check, no deploy)

Read-only checks against https://financepsuguide.com. Nothing was deployed or changed in production.

| Item | Result |
|---|---|
| Live deployment | `eea5caa1-5ca7-4b1b-bb0d-51f8f19c6bc5` = `b13e91d` (wrangler deployment list); rollback `e53f4249` (RC6.2 `a4fa24d`) |
| Anonymous production smoke (`tooling/03_public_smoke.sh` from production-safe-mode-2026-10-10, unchanged) | **PASS 43/43** — `logs/01-public-smoke-43.txt`. Covers pages, AAI 30 chapters + PAPER_PDF count field, announcements, WhatsApp links, Google buttons, phone login hidden, admin/auth APIs 401, checkout fail-closed 503, draft PDF refused, analytics dashboard served + collection OFF, no banner, D38 forms hidden, no reviews, CSP = rollback, served JS/CSS = fresh `b13e91d` build (hash match) |
| Security headers on `/` | CSP (`default-src 'self'`, `frame-ancestors 'none'`, no `frame-src`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`; `/admin/` `Cache-Control: private, no-store`; HTTP → HTTPS 301. No `Strict-Transport-Security` header observed |
| Mobile 320/360/390 | `/`, `/courses/`, `/accounts/login/`: horizontal overflow 0 at all three widths — `screenshots/home-*.png` |
| Main-site help launcher | Absent (0 references on `/`; `config.js` has no help origin) — correct while D40 is unapproved |
| help.financepsuguide.com | 200, standalone, strict CSP, title "Finance PSU Help" on the page; **widget title still "Chat"** |
| Thunderbolt acceptance prompt 1 "How do I find courses?" | **FAIL** — generic "Thank you for reaching out. Your message has been received…" (`screenshots/help-prompt1-generic-reply.png`). Prompts 2–5 not sent: acceptance already failed, vendor not yet approved |
| Cloudflare Web Analytics | Still auto-injected (`cloudflareinsights` in HTML of `/`, `/admin/`, `/courses/`, help subdomain); blocked by main-site CSP |
| Email forwarding DNS | MX `mx1/mx2.efwd.spaceship.net`; SPF `v=spf1 include:spf.efwd.spaceship.net ~all`; Brevo verification TXT present. End-to-end delivery NOT tested |
| Signed-in checks (dashboard, owner CMS, mocks, PDF reader) | Not re-run (no credentials in this session). Last PASS on this same deployment: production-safe-mode-2026-10-10 (signed-in PASS) |
