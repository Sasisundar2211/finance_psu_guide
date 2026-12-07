# Finance PSU Guide — Final Handover Package

**Client:** Srinivas Narishetty · **Date:** 7 December 2026 · **Production release:** D92
**Supersedes:** [Finance_PSU_Client_Handover_Package_2026-11-14.md](Finance_PSU_Client_Handover_Package_2026-11-14.md). That package is kept: its acceptance register (§10) and known limitations (§11) remain the record for rows not closed below.
**Companion documents:** [Owner Guide](../../docs/OWNER-GUIDE.md) for daily use · [Production status & recovery](../../docs/PRODUCTION-STATUS-20261207.md) for technical operations.

This document contains **no passwords, keys, tokens or connection strings**. Each secret is named only together with where it is stored.

---

## 1. Executive summary

Finance PSU Guide is live at **https://financepsuguide.com** (Admin: **https://financepsuguide.com/admin/**). It sells and delivers finance exam-preparation content in four independent sections:
- Study Resources
- Previous Papers
- Model Question Sets
- Mock Tests

Every item can be Free or Paid in ₹, and payments go through Razorpay in **live mode**. Paid content is locked on the server, so a student opens it only after a verified payment, an owner grant, or a paid bundle that includes it.

The site runs on Cloudflare (Pages, Workers, private R2), Neon (PostgreSQL and Neon Auth), Razorpay and Brevo. There is no server to maintain.

### Live production record (read back 7 Dec 2026)

| Item | Value |
|---|---|
| Live deployment | D92 `8ab1ff49` (source `81569ef`; on `main` as `6d63425`, PR #81) |
| Database ledger | **35 / 35** migrations applied (latest `0038_paid_lock_items_analytics.sql`), 0 pending |
| Payments | Razorpay LIVE, `RAZORPAY_ALLOW_LIVE = "true"`. A payment grants access only after the server verifies Razorpay's raw-body HMAC-SHA256 signature on `payment.captured`; a 15-minute reconcile job catches missed webhooks |
| Rollback chain | `103d0b12` (D91, rehearsed: keep 0038 applied) → `dac4b437` (D90) → `2254fba5` (D89) → `ea556a9b` (D88) |
| Security | Strict CSP (`script-src 'self'`, `style-src 'self'`); D70 protected reader (no download or print control); D20 one active session per account |
| Post-deploy probe | 0 failures (read-only, 7 Dec 2026) |

## 2. What has been delivered (D76 – D92)

| Area | What you can do now | Decision |
|---|---|---|
| **Four independent sections** | Study Resources, Previous Papers, Model Question Sets and Mock Tests each have their own Admin tab, public page and homepage card | D85a, D88-3 |
| **Free / Paid at every level** | Set Free or a ₹ price on a course/bundle, subject, chapter, file, previous paper, question set or mock test. A price always wins: a Free parent never opens a priced item, and Free and a price never coexist on one item | D86, D88, D91, D92 |
| **Single-item checkout `/buy/`** | Students buy a full subject, a full chapter, a single file or a paper. Before the Pay button, the page says exactly what is included, the access period and the price | D86-3, D90 |
| **Courses & Pricing: bundle builder** | Combine subjects and previous papers into a bundle, with a sale price, an original price, access days, on/off sale and publish/unpublish | D86-5 |
| **Publish controls** | Publish / Unpublish separately for subject, chapter and file. Admin flags a published subject that has no published file | D88-4, D89-3 |
| **Mock Test PDF importer** | Import the PSU Finance Elite question banks and the AAI PDFs. The PDF is read in your browser; nothing is uploaded elsewhere. The test saves as a draft and needs Free or Paid chosen before publishing | D76-1, D87, D91-4 |
| **Mock Tests by Subject → Chapter** | Place tests under subjects and chapters. Right/wrong answers with explanations, and **Practice again** | D76-2, D76-5 |
| **Announcements** | Top bar on every page, with the highest-priority notice also shown as a popup. Updates appear on the next page load | D74, D76-3 |
| **Homepage editor + auto-sync** | Edit the banner and the four cards. Each save confirms "live on homepage within ~10 seconds", and cards follow what is published | D89-4, D92-7 |
| **Admin Analytics (live)** | Users, revenue & orders, and content figures, with a refresh every 60 s and a Last synced time (IST). CSV and PDF export by date range. Website-traffic collection stays off until the Privacy Policy wording is approved | D68, D92-4…6 |
| **Protected PDF reader** | Signed-in, entitled students read inside the site. No download or print control, no permanent PDF link | D70 |
| **Students** | Search; grant or revoke course and mock-test access, each with an audited reason; owner-only audited phone reveal | D67, D82 |

## 3. Account ownership and 2FA transfer checklist (8 providers)

The rule (D30): every account belongs to the client, two-factor authentication is on, recovery codes are stored offline by the client, and developer access is removed or reduced to what the client approves in writing.

| # | Provider | What the client must own and check | 2FA on | Developer access removed | ✔ |
|---|---|---|---|---|---|
| 1 | **Spaceship (domain registrar)** | `financepsuguide.com` in the client's account, with auto-renew on, registrar lock on, and nameservers pointing to Cloudflare | ☐ | ☐ | ☐ |
| 2 | **Cloudflare** | DNS, WAF, Pages project `finance-psu-guide` and the R2 buckets; the client is Super Administrator. Revoke developer API tokens. The TEST project `finance-psu-d59-test` may be deleted | ☐ | ☐ | ☐ |
| 3 | **Neon** | Project `tiny-mode-61261264` (production branch), Neon Auth and the Data API; the client is organization owner. Revoke the developer API key | ☐ | ☐ | ☐ |
| 4 | **Brevo** | SMTP account, sender domain authenticated (SPF/DKIM), plan limit known | ☐ | ☐ | ☐ |
| 5 | **GitHub** | Repository `finance_psu_guide` in the client's account or organization, Actions secrets/variables, and branch protection on `main` (not enabled today) | ☐ | ☐ | ☐ |
| 6 | **Razorpay** | Merchant account and KYC, live API keys (never shared), webhook to `/api/razorpay/webhook` | ☐ | ☐ | ☐ |
| 7 | **Google Cloud** | OAuth client used by Neon Auth for "Continue with Google", with the consent screen published under the client's name | ☐ | ☐ | ☐ |
| 8 | **Google Search Console** | `financepsuguide.com` property verified by the client; sitemap submitted | ☐ | ☐ | ☐ |

## 4. Secret rotation checklist (after the client owns every account)

Rotate each secret, store the new value only in the location shown, then confirm that the site works: sign-in, a protected PDF, and Admin.

| # | Secret (name) | Where it is stored | Notes | ✔ |
|---|---|---|---|---|
| 1 | Neon `psu_worker` password → `NEON_WORKER_DATABASE_URL` | Neon console; Cloudflare Pages production secret | Update both, then redeploy | ☐ |
| 2 | Neon owner password | Neon console only | Used by operators for migrations | ☐ |
| 3 | `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay Dashboard; Cloudflare Pages secrets | Live keys | ☐ |
| 4 | `RAZORPAY_WEBHOOK_SECRET` | Razorpay Dashboard → Webhooks; Cloudflare Pages secret | Change both at once | ☐ |
| 5 | `RECONCILE_TOKEN` | Cloudflare Pages secret **and** GitHub Actions secret | Change both at once, or the reconcile job fails | ☐ |
| 6 | `D32_KEY_SECRET`, `D32_DEVICE_SECRET` | Cloudflare Pages secrets | — | ☐ |
| 7 | Brevo SMTP key | Brevo console; Neon Auth e-mail settings | Check that a sign-up or reset e-mail arrives | ☐ |
| 8 | Google OAuth client secret | Google Cloud console; Neon Auth provider settings | Check Google sign-in | ☐ |
| 9 | Cloudflare and GitHub tokens used by the developer | Cloudflare / GitHub account settings | Revoke rather than rotate | ☐ |
| 10 | Backup encryption passphrase | Operator's macOS Keychain; GitHub environment `production-backup` | Keep each old passphrase while backups made with it are kept | ☐ |

## 5. Open items the client should know

- **Refunds:** a Razorpay refund does not remove access by itself. Use Admin → Students → **Revoke** for course/bundle and mock-test access. Single subject, chapter, file or paper purchases have no Revoke button yet; they expire at the end of their access period.
- **Practice MCQs** are not opened by a subject or chapter purchase (D92-9); practice access follows courses.
- **Backups** are manual-trigger GitHub workflows. Run them monthly, with a restore rehearsal, until the client enables a schedule with client-owned credentials.
- **Website-traffic analytics** stays off until the Privacy Policy wording (D38-12) is approved.
- **Branch protection** on `main` is not enabled. The client may turn it on after the transfer.
- **Not yet shipped:** D93 design polish (PR #82, CSS only) is merged to `main` as `2a5ced0` and needs a normal Pages deploy.
- Rows still open in the 2026-11-14 register (§10/§11) stay open until evidenced or waived in writing. These include physical device and screen-reader journeys, load targets, and the remaining signed-in acceptance rows.

## 6. Handover sign-off

By signing, the client confirms receipt of this package, the Owner Guide and the Production status sheet, and confirms that:
- ☐ they own every account in §3, with 2FA on;
- ☐ secrets in §4 were rotated after the transfer;
- ☐ they understand the open items in §5, and each is either accepted or listed below.

Open items accepted or waived (write "none" if none):

&nbsp;

| | Client | Developer |
|---|---|---|
| Name | Srinivas Narishetty | |
| Signature | | |
| Date | | |
