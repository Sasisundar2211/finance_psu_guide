# Production verification report, 2026-10-31

Checks were anonymous and read-only: GET requests, plus one unauthenticated cross-origin POST to `/api/admin/blog`, which was refused with 403. No login, no data written, nothing deployed.

## Phase 1: D47 acceptance is incomplete

| Item | Result | Evidence |
|---|---|---|
| Authenticated Cloudflare deployment ID | **NOT VERIFIED**: no Cloudflare login on this computer | `wrangler whoami`: not authenticated |
| Effective `RAZORPAY_ALLOW_LIVE=false` | **NOT VERIFIED**: source says false; the bound value needs Cloudflare. A 503 doesn't prove it | D47 source only |
| Content matches `1d9091b5` | Matched on 2026-10-30: 13 pages, 10 assets, after normalizing Cloudflare rewrites | Earlier session logs |
| Public smoke | Pass, with the items below | `evidence/production-public-smoke.txt` |
| 16 pages at 1366 and 375 px | 0 horizontal overflow; protected pages redirect to login; 0 non-GET requests | `evidence/production-browser-walk.txt` |
| Accessibility, 10 public pages at 1366 px | axe WCAG A/AA: 0 violations | `evidence/production-axe.txt` |
| Sitemap, favicon, canonical, Pages noindex | Pass | smoke and API logs |
| Owner protected PDF access | **NOT VERIFIED**: needs the owner's session | — |
| 20/20 migrations | **NOT VERIFIED today**: recorded on 2026-10-26 | D48 evidence |
| Anonymous PDF | 401 | `evidence/production-api-anonymous.txt` |

## Failures and findings

| Severity | Finding | Next step |
|---|---|---|
| P0, client | Refund policy Section 2 ends at "Please include:" | Client wording |
| P1 | Cloudflare Web Analytics beacon is injected and blocked by CSP, so every page logs a console error | Owner turns it off in the dashboard |
| P1 | Show-password control absent | Ships with D48 |
| Info | `/api/home` and `/api/admin/homepage` return 404 | Expected on D47; D48 adds them |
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
