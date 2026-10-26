# D48 application release — preparation evidence, 2026-10-26 (NOT deployed)

Separate release control from D47 (`evidence/production-d47-2026-10-20`), migration 0021
(`evidence/production-0021-2026-10-25`, applied and verified 2026-10-26) and Razorpay activation (not started).

## 1. Release

| Item | Value |
|---|---|
| Release SHA | `b7b386258b7b7003562a52c548229bf9a7cd73ec` (`main` after PRs #4, #3, #2, #5) |
| Content vs production `37146d6` | D47 SEO; D48 homepage CMS + `GET /api/home`; CMS CRUD fixes `ba33278` (public resources listed in `/api/catalog`) and `01e1823` (Neon Auth 5xx keeps the session); C51 password Show/Hide (PR #2); D49 "Read on Website" (PR #5) |
| Not in it | no checkout, Razorpay, webhook, auth, session or `wrangler.toml` change (guard 1c); no migration beyond the applied 0001..0021 (guard 1b) |
| Tested build | `serverless/` byte-identical to `e436698`, deployed to cms-dev as `45d6f3c1` by `deploy-cms-dev.sh` (vitest 1009, SQL 418, tooling 71 — log 01) |
| Remote CI | `b7b3862` serverless-ci success, run 40316760896; candidate `e436698` success, run 40309788573 |
| Deploy worktree | `D:/financepsuguide-d48-deploy`, detached at the release SHA, clean |
| Prerequisite | D47 (`cebba2a`) deployed and accepted first — guard 1d refuses `--deploy` otherwise |

## 2. Evidence (`logs/`)

| # | Check | Result |
|---|---|---|
| 01 | cms-dev deploy of the candidate through the guarded dev script | PASS |
| 02 | Entitlements (hosted API, cms-dev): unpaid / paid / expired / revoked students + anonymous; expected answer = the database's `cms_can_read`, HTTP must match it and the policy | PASS after two harness fixes recorded in the log (missing session nonce header; anonymous expectation ignored Public documents). Paid: entitled 200 PDF; unpaid, expired, revoked: entitled 404; draft 404 for everyone; `my_courses` lists the course only for paid; sign-out → 401; anonymous: 42/42 dev documents match the database (Public only), 0 entitled served |
| 03 | Entitlements in a real browser (login form, library, reader, logout), desktop 1366 + mobile 375 | paid: "Read on Website", reader renders, no Print/Download, logout → 401 + login redirect — PASS ×2. expired: "Course access required", reader "isn't available to your account" (404), logout → 401 — PASS ×2 (first attempts lost to a local network outage, recorded) |
| 04 | PR #2 / PR #5 browser evidence, desktop + mobile; merge conditions | PASS |
| 05 | Guarded production dry run (`tooling/02_deploy_d48.sh`) | all guards OK; 1d PENDING (production is `37146d6`, D47 not yet deployed); vitest 1008/1008; production build checks; rollback target recorded; nothing deployed |

Not covered here: the revoked student was verified by API, not in the browser; the owner homepage editor was accepted
on cms-dev on 2026-10-24 (`tasks/evidence/cms-crud-e2e-2026-10-24`, Phase 2 30/30) and is re-checked in production
by the owner after deploy (§4). No production test student was created (owner decision 2026-10-26).

## 3. Payments — what a deploy changes

Production secrets include `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` (names only; added
2026-10-20; mode unverified), and `wrangler.toml` sets `RAZORPAY_ALLOW_LIVE = "true"` for production (RC2, `b4d169d`).
The running build `137d252e` predates those secrets (checkout answers 503). **Any new deploy — D47 or D48 — loads
them.** Nothing becomes purchasable by the deploy itself: a checkout needs an active price plan and production has 0
(guard 3b), and access is granted only by a verified `payment.captured` webhook. But from the moment a price plan is
created in the CMS, checkout runs in whatever mode the stored keys are — LIVE if they are live keys.
Controls until the separate Razorpay activation release: no price plan is created in production; the owner checks the
key mode without revealing it (`tasks/evidence/razorpay-activation-2026-10-20/tooling/rzp_key_check.py`); if the keys
turn out to be LIVE, replace them with TEST keys (or remove them) before deploying.

## 4. Production smoke test after deploy (plan)

Signed out: `/` 200 with the four module cards and the shipped hero; `GET /api/home` 200 JSON with no overrides;
`/library/` 26 "Read on Website"; Model Question Sets exam page 28 + 3 disabled; `/accounts/login/` and `/accounts/signup/`
Show/Hide works; `/sitemap.xml`, `/robots.txt`, favicons, one canonical per page; `/api/assets/<id>/pdf` 401;
`/api/admin/homepage` 401; console clean except the known Cloudflare beacon (I1); `/api/checkout/create-order` without a
plan never returns an order.
Owner (signs in personally, as on 2026-10-25): dashboard 26 materials, all 26 PDFs open, Topics 29/30 still drafts;
Content Manager → Homepage tab lists the 5 slots (no change saved unless the owner wants one); logout → 401.
Read-only database: ledger 20/0; orders, entitlements, price plans unchanged.

## 5. Rollback

Cloudflare Pages instant rollback to the deployment recorded by guard 5 (today `137d252e` = `37146d6`; after D47 it is
the D47 deployment). No database step: 0021 stays applied (the old build never calls it).
