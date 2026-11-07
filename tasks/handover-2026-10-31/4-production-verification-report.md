# Production verification report, 2026-10-31

Checks were read-only: anonymous requests, Cloudflare reads with the owner's login, and server-enforced READ ONLY Neon sessions through the project's own tools. Non-GET requests were one unauthenticated cross-origin POST to `/api/admin/blog` (403) and the verifier's two anonymous checkout POSTs (503). Nothing was written or deployed.

## D53 candidate, not deployed

See [d53-go-no-go.md](d53-go-no-go.md) and [d53-load-test.md](d53-load-test.md). Load testing found a Neon Auth limit that also applies to production today, so no capacity claim is made.

## D51 production results, 2026-11-01

Deployment `e8fb7cc1` from `6577815`. **Technically accepted with exceptions; no critical check failed.** Full record: [d51-post-deploy-acceptance.md](d51-post-deploy-acceptance.md).

| Check | Result |
|---|---|
| Verifier: identity, payments off, SEO, headers, anonymous refusals, ledger 21/0, 0 plans, rollback available | **44 of 44 PASS** |
| Public browser on the custom domain, 8 widths | **121 PASS, 1 FAIL** (Cloudflare beacon, I1) |
| Owner browser: Content Manager, homepage edit, save and restore, 26 of 26 PDFs, logout | **0 FAIL** |
| Database against the pre-migration backup | 39 of 47 tables identical; all 8 differences accounted for |
| Student isolation on production | **NOT VERIFIED:** needs an approved test student |

## D48 production results, 2026-10-31

Deployment `08d33704-1be4-4362-b702-22d12e295463` from `a13a1d0`, on both domains. `RAZORPAY_ALLOW_LIVE` bound `"false"`.

| Check | Result | Evidence |
|---|---|---|
| Identity, `/api/home`, SEO, headers, all 26 documents anonymous 401, rollback `1d9091b5`, ledger 20/0, 0 plans | **40 of 40 PASS** | `evidence/d48-post/05-post-deploy.txt` |
| Layout at 375, 768 and 1366 px; Show password | **0 FAIL** | `evidence/d48-post/public-walk.txt` |
| Owner: Homepage tab with 5 slots, 26 of 26 PDFs rendered, no-store, no Download or Print, logout | **0 FAIL, 0 UNKNOWN** | `evidence/d48-post/owner-browser-check.txt` |
| Owner saving a homepage change on production | **NOT VERIFIED:** a real write, left to the owner | |
| Student isolation on production | **NOT VERIFIED:** needs a test student | |

**D48 status: technical checks pass; acceptance open on the two items above.**

## D47 acceptance: key mode outstanding

| Item | Result | Evidence |
|---|---|---|
| Deployment identity | **PASS:** `1d9091b5-06e4-424e-8211-3429c45dab27` from `2d9c6c9`, aliases `financepsuguide.com` and `www`. Rollback target `137d252e` | `evidence/deployment-1d9091b5-bindings.txt` |
| Effective `RAZORPAY_ALLOW_LIVE` | **PASS:** bound `"false"` on the project and on this deployment | same |
| D47 verifier | **22 of 22 PASS**, with one path line adapted for macOS | `evidence/05-post-deploy-verifier.txt` |
| Migrations | **PASS:** 20 applied, 0 pending | `evidence/guarded-dry-run.txt` |
| Owner database access | **PASS:** 26 of 26 published readable; 0 of 2 unpublished | `evidence/verify-0021-prod.txt` |
| Owner access in a browser, all 26 PDFs | **PASS:** owner signed in personally. 26 of 26 rendered, responses private or no-store, no Download or Print control, zoom, fullscreen and page controls present. After logout the Content Manager redirects to login and the reader serves and shows nothing | `evidence/owner-browser-check.txt`, script `evidence/owner-d47.mjs`. An earlier run's two FAILs were script faults: `evidence/owner-browser-check-run1-script-faults.txt` |
| Razorpay key mode | **NOT VERIFIED.** Checkout answers 503 with key names present, so the stored key is not TEST, or is empty | Owner: `rzp_key_check.py` |
| Public smoke, 16 pages at two widths, axe on 10 pages | Pass | smoke, walk and axe logs |

Production database, read-only: 9 users (8 non-owner), 5 profiles, 0 orders, 0 entitlements, 0 price plans, 0 payment anomalies, homepage 5 slots with 0 overrides.

## Failures and findings

| Severity | Finding | Next step |
|---|---|---|
| P0, client | Refund policy Section 2 ends at "Please include:" | Client wording |
| P1 | Cloudflare Web Analytics beacon is injected and blocked by CSP, so every page logs a console error | Owner turns it off in the dashboard |
| Info | The site's WhatsApp number differs from the one on the unused alternative artwork | Client confirms the right number |

## Phase 5 status

| Area | Status | Basis |
|---|---|---|
| Student registration and CMS | NOT VERIFIED | Pages render. No real sign-up has been run; CMS passed on cms-dev |
| Course and content publishing | PARTIAL | cms-dev pass; owner check pending |
| Model question sets | PARTIAL | 26 in the catalog; Topics 29/30 draft; Topic 28 discrepancy open |
| Previous papers and study materials | CLIENT APPROVAL | Papers not uploaded; access and price undecided |
| Mock tests | NOT VERIFIED | Engine SQL-tested; no content |
| Paid and unpaid access | NOT VERIFIED in production | cms-dev API and browser pass; anonymous 401 in production |
| Refund policy | **FAIL** | Client wording missing |
| Razorpay TEST flow | NOT VERIFIED | Needs fresh TEST keys |
| Mobile | PARTIAL | Public pages clean; no real phone or signed-in pages |
| Security regression | PARTIAL | See report 5 |
| Backup and restore | NOT VERIFIED | See report 6 |

**P0 work I could fix alone:** none remained. Every open P0 needs client content, credentials or a release authorization. The one defect fixable in code, the owner preview overflow, is fixed in PR #15.

## Hero (Phase 3): PR #15, not deployed

Before and after screenshots at 1440, 1280, 820 and 390 px are in `evidence/hero/`. Results: axe 0 violations at all four widths, no overflow, Vitest 1023, SQL 426, tooling 71, GitHub CI pass, and owner editor 16 of 16 against the UI mock. The module cards keep 3 Coming Soon and 1 Available. **Not tested:** the hosted path, a real phone, and production LCP.

## D50 production acceptance, 2026-10-31

Deployment `9e1150e1` from `e40859c8954ab163f45b77355d9def69050b3011`, deployed by the owner. Rollback `08d33704` listed and answering 200. Evidence: `evidence/d50/post/`.

| Check | Result |
|---|---|
| Deployment current on financepsuguide.com | PASS |
| Verifier (headers, CSP policy, auth, documents, ledger, plans, rollback) | PASS, 45 checks |
| Search, sort, skeletons, reading tools, 3 widths, axe (anonymous) | PASS |
| Dark mode hidden, recently viewed stores nothing | PASS, anonymous and owner |
| Owner login, dashboard, 10 Content Manager tabs with axe 0, command menu, draft in tab only, logout | PASS |
| 26 PDFs: owner opens all, anonymous 401 on all | PASS |
| Ledger 20 applied, 0 pending; 0 plans; homepage `{}` | PASS |
| `RAZORPAY_ALLOW_LIVE` "false"; checkout 503 | PASS |
| Console errors on financepsuguide.com | OPEN, not caused by D50: known issue I1. Cloudflare Web Analytics auto-injection is blocked by the CSP, one error per page. The deployment's own URL shows 0. Owner setting |

Not tested: authorized student entitlement and isolation (no account), real email journeys, Google consent, Content Manager writes on production (publish, Undo, save).
