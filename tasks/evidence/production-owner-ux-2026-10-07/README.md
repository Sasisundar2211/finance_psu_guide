# Production owner UX (RC5) — 2026-10-07 — PASS

Production deployment `45a3d286-df3e-4ec0-b2f9-e7c0022acd52` = RC5 `3ac6cfa7487d04ca20b63322f697632a9e0b2840`
(rollback: `a485f61f` = RC3 `2255ae9`). Gate: `tasks/evidence/final-gate-rc5-2026-10-07/`.

## Result

| Check | Result | Evidence |
|---|---|---|
| Signed out: no Admin link (real browser), `/dashboard/` and `/admin/` → login, `/api/admin/catalog` 401 | PASS | automated smoke after deploy (26/26) |
| Owner `financepsuguide@gmail.com`, fresh Incognito, email/password → `/admin/#courses`, CMS loads, AAI course visible | PASS | owner report 2026-10-07 23:55; `../production-cms-acceptance-2026-10-07/screenshots/01-course-list.png` |
| Ordinary student account (name redacted), fresh Incognito → `/dashboard/`, **no Admin link** | PASS | `student-dashboard-no-admin-link.png` |
| Server authorisation (scripted, cookie + `x-psu-session`): anonymous 401, student 403, owner 200, `/admin/` 200 | PASS | `prod_admin_authz.py` run |

Address-bar navigation to `/api/admin/catalog` returns 401 for every account (a typed URL cannot send the
`x-psu-session` nonce, D20); it is not an authorisation test.

## Earlier failure — root cause (no code defect, no RC6)

The owner's browser had cached the RC3 scripts (`pages.js` without `homeAfterSignIn`, `nav.js` without the owner rule)
before the RC5 deploy (22:24 IST). The Cloudflare zone's **Browser Cache TTL = 4 hours** rewrote the Pages header for
`/static/js/*` on `financepsuguide.com` to `public, max-age=14400, must-revalidate` (the deployment URL served
`max-age=0, must-revalidate`; HTML is `no-store`), so new HTML ran with stale RC3 JS for up to 4 h.

**Cloudflare change (by the owner):** Caching → Configuration → Browser Cache TTL → **Respect Existing Headers**.
Verified 2026-10-07 23:56 IST: `financepsuguide.com/static/js/{pages,psu-auth,nav}.js` now
`Cache-Control: public, max-age=0, must-revalidate` (was `max-age=14400`).

## Non-blocking console messages (CSP not loosened)

CSP blocks the Cloudflare Web Analytics beacon (`static.cloudflareinsights.com`) and DevTools' jsDelivr source-map
requests (`bootstrap*.map`). No functional impact. Optional later: disable Cloudflare Web Analytics for the zone.

## Course publication — intentional production owner action (not an incident)

`cms.audit` records `status:published` on course **AAI Finance Course Bundle** at **23:42:35 IST** by actor
`47b67eae-2c1d-4e2a-83e6-7696a6861aad` (the owner, `financepsuguide@gmail.com`, in the owner CMS), 27 s after
`01-course-list.png` (23:42:08, "Unpublished"). **The owner confirmed on 2026-10-08 that this publication is
intentional** and the course stays published.

Intended launch state, verified read-only 2026-10-08 00:00 IST: course `published`; public course + topic metadata
visible (`/api/courses`, screenshots `public-course-detail-after-publish-*.png`); **28 STUDY_PDF resources, all
`draft`** (public resource count 0, no PDF exposed); `PAPER_PDF` 0; practice + mock questions 0; `price_plans` 0,
`mock_price_plans` 0; orders 0, entitlements 0; checkout `POST /api/checkout/create-order` → 503 (fail-closed pending
Razorpay Live approval). No PDF/resource is to be published yet; Razorpay and SMS unchanged.
