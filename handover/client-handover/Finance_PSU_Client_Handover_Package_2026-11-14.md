# Finance PSU Guide — Client Handover Package

**Date:** 14 November 2026 · **Status: NOT FULLY HANDED OVER.** 119 of 287 acceptance rows are blocked (§10, updated 30 Nov 2026). This package is complete as a document. Handover is complete only when §10's blockers are closed or explicitly waived in writing by the client, and §13 is signed.

> This document contains **no passwords, API keys, SMTP secrets, tokens or database connection strings**. Where a secret is needed, it names the place where it is stored. The client holds the value.

---

## 1. Live website and deployment details

| Item | Value |
|---|---|
| Website | https://financepsuguide.com |
| Production release | **D78** signed-in / multi-device layout: header fits at every desktop width when signed in, 320 px brand row, homepage hero on the brand line (CSS only, 30 Nov 2026) on **D77** Study Material chapters ordered (a) Summary Notes, (b) MCQs, (c) Mind Maps on **D76** mock tests from PDF (one transaction), mock tests by Subject → Chapter, Practice again with right/wrong answers, never-stale notification bar (both 30 Nov 2026) on **D75** homepage module cards follow published content on **LIVE Razorpay payments** (`RAZORPAY_ALLOW_LIVE = "true"`, activated 29 Nov 2026 / 30 Nov IST) on **D74** client review (Web Receptionist with WhatsApp hand-off, "Try Free Model Question Sets" hero copy, announcement bar on every page, owner guide to the four site sections I–IV, owner-page edge alignment) on **D73** homepage hero polish + **D72** one unified homepage hero + **D71** public-page design fixes + **D70** no printing in the PDF reader + **D68** analytics CSV/PDF export + **D67** PIN Code + **D69** owner-register mobile labels (updated 29 Nov 2026) |
| Production source commit | `983d17ab8d9b83740e77305f78dd8762d952bf57` (branch `feat/d78-responsive-signed-in-20261130`, one commit on D77 `92e851c` (branch `feat/d77-study-chapter-order-20261130`), one commit on D76 `602783a` (branch `feat/d76-mock-import-20261130`, three commits on D75 `9f49c19`), which is branch `feat/d75-homepage-sync-20261130`, three commits on `7be2922`, which is branch `release/live-activation-20261129-on-d74`: the one-line LIVE flip on the live-activation audit fix `b8cd27b`, on D74 `1efd3ae` (branch `feat/d74-client-review-20261129`), built on D73 `808c30c` → D72 `71d6f96` → `main` `8ace7e7`) |
| Production Pages deployment | `a3bf6d0b-05c5-4063-91fb-0d46b55a68fb` (project `finance-psu-guide`, branch `main`, deployed 30 Nov 2026 21:26 IST by the owner with the guarded `tools/d78-release/deploy.sh --deploy`, post-deploy probe 32/32 including the LIVE probe; layout audit 600/600). D77 went before it as `76539d39-6a89-42cf-9bee-8dc5e5f326a3` (`tools/d77-release/deploy.sh --deploy`, probe 30/30). D76 went first as `5d87e7c0-99c4-4280-8698-b2df68eb92ba` (`tools/d76-release/deploy.sh --deploy`, probe 30/30) after migrations 0030 + 0031. LIVE was turned on by `1556e2cc-55f2-466a-9e06-55ebb97aadf7` (29 Nov ~18:22Z, `tools/live-release/activate_live.sh --deploy`, probe 6/6). |
| Application rollback checkpoint | **D77** `76539d39-6a89-42cf-9bee-8dc5e5f326a3` @ `92e851c` (before D78: signed-in desktop header spills Log out / Admin / theme toggle outside the bar from 1400 px, 320 px menu button wraps, hero text 24 px left of the brand; **keeps LIVE on**). Then **D76** `5d87e7c0-99c4-4280-8698-b2df68eb92ba` @ `602783a` (before D77: chapters list resources by publish order; **keeps LIVE on**). Then **D75** `767cb625-b55d-4cf3-835e-fe2eb72cd9bb` @ `9f49c19` (no PDF import, no Practice again, notification bar cached ~90 s; **keeps LIVE on**; the 0030/0031 database additions stay and are harmless to it). Then **LIVE** `1556e2cc-55f2-466a-9e06-55ebb97aadf7` @ `7be2922` (before D75; **keeps LIVE on**). All answer 200 (30 Nov 16:40Z, after D78, `evidence/handover-20261130/d78-production/01-deployments-rollback.txt`). Then **D74** `c57264d2-d904-4425-a982-496569df0e5c` @ `1efd3ae` (the same site with **LIVE payments off**; checkout answers 503 again; recorded by the LIVE guard, answers 200 on 29 Nov 19:29Z). Then **D73** `7e929717-a963-4d5a-9a04-4ae10379f448` @ `808c30c620577d4511a62ae05a478e0fe8099e12` (brings back the D73 site: "Try Free AAI Question Sets", announcement strip on the homepage only, no receptionist). Then **D72** `291e260c-36f3-47a0-8a4e-dde047f369a3` @ `71d6f96` (before the D73 hero polish), **D71** `c0c413de-595b-4c40-932f-79db60ff6371` @ `032991b`, **D70** `6832a7f8-a819-4015-a338-cdd26fb2bebd` @ `e85413a`, D68 `5f2f9612-fd09-4ab9-88d1-ff4cc5098a78` @ `3e7e573` (also brings back the reader's "Print current page" button). All answer 200 (29 Nov). |
| Database migrations applied | **28** (0001–0005, 0007–0025, 0028–0031); ledger `psu_meta.applied_migrations`, read-only read 30 Nov 13:12Z: 28 rows, 0030 `feb4ef31930c` and 0031 `5342d01c5144` equal to the rehearsed files. **0030** (one-transaction mock import) and **0031** (mock Subject → Chapter placement; two empty columns on `cms.mock_tests`) were applied by the owner on 30 Nov after an encrypted backup (`~/PSU-backups/d76-0030-0031-20261130T172036/`, key in the login Keychain) and a restore rehearsal with 0030+0031 up/down/up on the copy (24 PASS). Both are additive; their rollbacks are `db/rollback/0031_mock_placement.down.sql` then `0030_mock_import.down.sql`. Evidence `evidence/handover-20261130/d76-d77-production/`. |
| Razorpay LIVE | **Enabled** (`RAZORPAY_ALLOW_LIVE = "true"`, live key `rzp_live_…`). On sale: "AAI Finance Paid Course Bundle" ₹4,999 / 365 days (the ₹1 rehearsal plan is off sale). Rehearsed 29 Nov 19:14–19:22Z with a real ₹1 purchase, automatic unlock, refund and revocation (§6, §10). |
| Live verification (20 Nov 2026, read-only, anonymous) | D67/D69 probe 20/20 (Privacy Policy PIN Code section verbatim, dated 14 Nov 2026; 6-digit PIN Code on the profile form; owner Students register 401 to anonymous; entitled PDF 401; checkout 503). D68: served `analytics.js` byte-identical to `3e7e573`; `GET /api/admin/analytics` 401 `no-store` to anonymous and forged sessions. Evidence: `evidence/handover-20261120/post-d68-production/`. Signed-in owner export (real CSV download, Save as PDF) on production is **not yet recorded**. **D70** (20 Nov, on `6832a7f8` and financepsuguide.com, 16/16 each): served `reader.js` and `site.css` byte-identical to `e85413a`; reader has no Print or Download control; Ctrl/⌘+P and Ctrl/⌘+S refused; `beforeprint` hides the canvas; the print stylesheet omits the viewer and canvas (only "Printing is not available for study material." prints); entitled PDF 401 `no-store`; forged session nonce 401; session claim 401 to anonymous; D67/D69 probe 20/20 again. TEST real browser 18/18, desktop + phone. Evidence: `evidence/handover-20261120/post-d70-production/`. A signed-in print attempt on production, Safari/Firefox and physical phones are **not yet recorded**. **D71** (23 Nov, anonymous, read-only): post-deploy probe 51/51 on `c0c413de` — homepage, Courses, Study Materials, page CSS/JS and admin defaults byte-identical to `032991b`; `reader.js` and the client artworks byte-identical to `e85413a`; no Print or Download control; entitled PDF 401 `no-store`; forged session token/nonce 401; session claim 401; checkout 503. On financepsuguide.com 48/51: the three HTML pages differ only by Cloudflare Email Address Obfuscation (footer `mailto:` link rewritten, decoder script added; `cf-cache-status: DYNAMIC`), and are byte-identical to `032991b` once those two rewrites are undone (3/3, each encoded address decodes to the original). Evidence: `evidence/handover-20261121/d71-production/`. A signed-in owner + student pass on D71 (23 Nov 22:08–22:33 IST) is recorded in §10; the owner admin on a phone is **not yet recorded**. **D72** (23 Nov, anonymous, read-only): probe 53/53 on `291e260c`: `index.html` and `home-mobile.css` byte-identical to `71d6f96`; Courses, Study Materials, `site.css`, page JS and admin defaults byte-identical to `032991b`; `reader.js` and the six client artworks unchanged; banner `sizes` 100vw, 1240px overlay and whole 8:3 banner; no Print or Download control; entitled PDF 401 `no-store`; forged session 401; session claim 401; checkout 503. On financepsuguide.com 50/53, with the three HTML pages byte-identical once Cloudflare Email Address Obfuscation is undone (3/3, `DYNAMIC`). Evidence: `evidence/handover-20261123/d72-production/`. **D74** (29 Nov, read-only, anonymous): probe 64/64 on `c57264d2` and 60/64 on financepsuguide.com, the 4 misses being Cloudflare email obfuscation of the footer link; decoded, `/`, `/admin/`, `/courses/` and `/library/read/` are 4/4 byte-identical to `1efd3ae`. Evidence: `evidence/handover-20261129/d74-production/`. Not yet seen on production: a published announcement in the new top bar (none published on 29 Nov), signed-in owner view of the I–IV guide. |
| Pending releases | D72–D74 are on `main` (PR #57 merged as `049f1e8`; PR #58, a SQL regression test, merged as `9127acb`). **PR #59** brings `main` up to production `7be2922` (LIVE); merging deploys nothing. **PR #60** is D75 (`9f49c19`). **PR #61** (D76), **PR #62** (D77) and **PR #63** (D78) are merged: `main` (`5a96f38`) equals the production lineage. |
| TEST previews (to retire) | D67 https://d67-pin.finance-psu-d59-test.pages.dev · D69 https://d69-mobile.finance-psu-d59-test.pages.dev · D68 https://d68-export.finance-psu-d59-test.pages.dev — **now serves the D70 build** (reused 20 Nov so no new origin was trusted) · D70 https://d70-print.finance-psu-d59-test.pages.dev (not a trusted sign-in origin) · D71, **now serving the D72 build** https://critique-fixes.finance-psu-d59-test.pages.dev (not a trusted sign-in origin) · D73 https://hero-polish.finance-psu-d59-test.pages.dev (not a trusted sign-in origin) · D74 https://d74-client-review.finance-psu-d59-test.pages.dev (not a trusted sign-in origin) (isolated TEST project, development database). Remove their trusted origins after acceptance (§2.7). |

**Stack (DECISIONS.md D18/D31):** Cloudflare DNS/CDN/WAF, Cloudflare Pages (site + `/api/*` Pages Functions), Cloudflare R2 (private content and backup buckets), Neon (Neon Auth, PostgreSQL 18, Data API, row-level security), Razorpay, Brevo (e-mail), GitHub (code and Actions). There is no server, VM or SSH host to administer.

**Release history (most recent):** D63 Google sign-up + required profile → D64/D65 visual refinement → D66 header fix → D67 PIN Code + D69 mobile labels (`da6223c2`) → D68 analytics export (`5f2f9612`) → D70 no printing in the reader (`6832a7f8`, verified 20 Nov) → D71 public-page design fixes (`c0c413de`, verified 23 Nov) → D72 unified homepage hero (`291e260c`, verified 23 Nov) → D73 hero polish (`7e929717`, 24 Nov) → D74 client review (`c57264d2`, verified 29 Nov) → LIVE Razorpay payments (`1556e2cc`, rehearsed 29 Nov) → D75 homepage cards follow published content (`767cb625`, 30 Nov) → D76 mock tests from PDF, Subject → Chapter, Practice again, never-stale notification bar + migrations 0030/0031 (`5d87e7c0`, 30 Nov) → D77 Study Material chapter order (`76539d39`, 30 Nov) → D78 signed-in / multi-device layout (`a3bf6d0b`, live; 30 Nov).

---

## 2. Client account ownership and access-transfer checklist

The rule (D30): **every account belongs to the client**, 2FA is on wherever offered, and developer access is removed, or reduced to what the client chooses in writing.

| # | Step | Done by | ✔ |
|---|---|---|---|
| 2.1 | The client confirms they can sign in to each account in §9 with their **own** identity, with 2FA on. | Client | ☐ |
| 2.2 | The client is the **Owner/Super Administrator** of each account, not a member invited by the developer. | Client + developer | ☐ |
| 2.3 | Billing on each paid service is the client's own payment method. | Client | ☐ |
| 2.4 | Rotate every secret the developer has ever seen (§8.3), **after** 2.1–2.2 and before the developer's access is removed. | Client, with developer present | ☐ |
| 2.5 | Remove developer users/tokens, or reduce them to the scope the client chooses in writing (e.g. GitHub read-only for warranty fixes). | Client | ☐ |
| 2.6 | The site owner account (CMS) is the client's own sign-in, listed in `cms.owners`. Test owner accounts are removed. | Developer, client verifies | ☐ |
| 2.7 | Once the client signs acceptance of D67/D69/D68/D70, remove these exact origins from the **development** Neon Auth trusted domains (Neon project → branch `phase9-development` → Auth → Domains; production Neon Auth is not affected):<br>• `https://d67-pin.finance-psu-d59-test.pages.dev`<br>• `https://d69-mobile.finance-psu-d59-test.pages.dev`<br>• `https://d68-export.finance-psu-d59-test.pages.dev`<br>Also still trusted from earlier TEST rounds (read-only list, 20 Nov 2026), remove when those acceptances are closed: `https://d63-test.finance-psu-d59-test.pages.dev`, `https://d66-header.finance-psu-d59-test.pages.dev`, `https://ui-refine.finance-psu-d59-test.pages.dev`, `https://69a046d9.finance-psu-d59-test.pages.dev`. Keep `phase9-dev`, `cms-dev` and `d59-test` (standing development/TEST origins). Evidence: `evidence/handover-20261120/post-d68-production/04-dev-trusted-domains.txt`. | Developer | ☐ |
| 2.8 | Recovery codes for every 2FA account are stored by the client offline. | Client | ☐ |

---

## 3. Owner CMS operating manual

Sign in at https://financepsuguide.com/accounts/login/ with the owner account (e-mail/password or Google). An owner lands on **`/admin/`**. Every action is authorized on the server. A student who opens `/admin/` is refused.

**Tabs:** Courses · Study resources · Previous papers · Practice MCQs · Mock tests · Blog · Announcements · Homepage · Students · Analytics. **Commands (Ctrl K)** jumps to any tab or action.

**Rules that apply everywhere**
- New items are **created as unpublished**. Students see nothing until you choose **Publish…**. Always check the public page after publishing.
- **Versions…** and **Restore** recover earlier text or files. **Restore original artwork** returns homepage images to the client originals.
- Publish only content you have the rights to. Draft or archived items are never shown to students.
- Do not paste full phone numbers, PINs or e-mails into screenshots, chats or issue comments.

**Students tab (D44/D57/D63/D67)**
- Filters: All students · Verified students · New registrations today. Search by name, e-mail or phone (a search is audited).
- Each row shows the profile answers. The mobile is **masked**. **Reveal number** opens the audited record, and **Copy number** copies it. The PIN Code is shown once D67 is released; until a student adds it, the row reads "PIN Code not provided yet".
- **View details** opens the full record. Every opening is written to the audit log. **View access / Manage access** grants, extends (**Change end date**) or **Revoke**s course and mock-test access.

**Analytics:** registrations and usage, with custom date ranges. It shows nothing private beyond what the Students tab shows.

---

## 4. How to add content

| What | Where | Steps |
|---|---|---|
| **Course** | Courses → **New course or package** | Fill title, description, offering type → **Create as unpublished** → **Save details** → add **plans** (validity days, price) with **Add plan** → **Publish…**. Prices can be changed later with **Change price** / **Original price**. A plan that is on sale on a published course can be bought immediately: Razorpay LIVE is on (§6). |
| **Subject / chapter / topic** | Courses → open a course | **Add subject** → **Add chapter** → **Add topic**. Link resources with **Add to course**. |
| **PDF** | Study resources → **Upload a resource** | Choose the file → **Check file (nothing is saved)** (it refuses non-PDF or damaged files) → **Upload as unpublished** → attach it to the chapter → publish. **Upload replacement** swaps the file and keeps the history. Students read PDFs in the protected viewer. There is no download link, print button or public file URL (D11.4, D70). In Study Materials each chapter lists its resources as **(a) Summary Notes** (summary and notes PDFs), **(b) MCQs** (MCQ PDFs + Practice MCQs) and **(c) Mind Maps** (D77), whatever order you publish them in. |
| **Previous paper** | Previous papers → **Upload a previous paper** | Uploaded unpublished. The access tier is **Open and fails closed** until the client decides it (D29). The Drive importer is **not built** (§11). |
| **Practice MCQ** | Practice MCQs | Write the question, four options, the correct answer and an explanation → **Save question**. Bulk import: **Import**, which validates first and saves nothing on errors. |
| **Mock test** | Mock tests → **New mock test**, or **Import Mock Test from PDF** | **From a PDF (D76):** choose an MCQ PDF ("Q1."/"1.", options A–D, "Correct Answer: B", optional "Logic:"); it is read on your computer, nothing is uploaded until you save. Review and fix the questions in the list (warnings are shown, e.g. a ₹ sign read as "I"), pick the course(s) (the free course is pre-ticked) and the **Subject / Chapter** it appears under, then **Save and publish**: everything is saved in one step or not at all. Imported tests allow unlimited attempts and show right/wrong answers with explanations on submit; students get **Practice again**. **By hand:** set rules (duration, marks, negative marks, result/solution visibility) → **Save rules** → add questions → **Where it appears** (Subject → Chapter) → **Publish…**. Release results manually with **Release results now** when visibility is "owner release". Mock Tests lists tests by subject, then chapter. |
| **Blog post** | Blog → **New post** | Write → **Save as unpublished** → **Preview** → **Publish…**. |
| **Announcement** | Announcements → **New announcement** | Text and optional link → save → publish. It shows in the bar at the top of every page on the next page load (D76: never cached); highest priority first, then newest. |
| **Homepage** | Homepage | Edit the banner text (**Save banner text**) and feature cards (**Save card**). Each card's **Status** is **Automatic** by default: it shows Available Now, with the live count, as soon as you publish something for it, and Coming Soon when nothing is published. Choose Available or Coming Soon to fix it yourself. Use **Upload image** for artwork, and **Restore original artwork** to undo. Changes show within about 90 seconds. |

---

## 5. Student registration and account recovery

- **Sign up:** https://financepsuguide.com/accounts/signup/ with **Sign up with Google**, or e-mail + password (a verification e-mail is sent; the account works only after verification).
- **Profile completion (D63, + D67 after release):** after the first sign-in, a student fills in Full Name, Mobile No. (10 digits, not SMS-verified), **PIN Code** (6 digits, cannot start with 0), Qualification and How did you hear about us. Existing students who are missing an answer are asked on their next sign-in. Their other answers, courses and purchases are kept.
- **Forgot password:** "Forgot password?" on the login page → e-mailed reset link (e-mail/password accounts). A Google-only student signs in with Google.
- **One active session (D20):** signing in on a new device signs out the older one. The older device shows "signed in elsewhere" (`?error=session_conflict`). This is intended, not a fault.
- **Student cannot sign in — owner checks:** (1) the address is spelled correctly; (2) the verification mail is in spam; (3) send a password reset; (4) Students tab → View details shows whether the e-mail is verified or the account is suspended. The owner **cannot see or set passwords**.
- E-mail delivery depends on Brevo's daily plan limit (§6/§11).

---

## 6. Payment configuration and limitations

- Razorpay integration (D59) grants access **only** through the verified server-side webhook for `payment.captured` with `status == "captured"` (REQ-PAY-02). A browser success never grants access.
- **Production: LIVE is on** since 29 Nov 2026 (`1556e2cc` @ `7be2922`, `RAZORPAY_ALLOW_LIVE = "true"`). The owner ran the guard after attesting KYC approved, live webhook configured, prices/policies approved and a test purchase to follow. To switch LIVE off at once: Cloudflare Pages → `finance-psu-guide` → Deployments → **Rollback** to `c57264d2` (D74).
- **LIVE rehearsal, 29 Nov 19:14–19:22Z (30 Nov IST):** a non-owner student bought the bundle at ₹1 / 1 day; the order was verified by the webhook 38 s later and access appeared in My Courses at the same instant; Admin Orders showed **Paid (verified)**; the owner refunded ₹1 in the Razorpay Live dashboard (`rfnd_U66XZBvEZCjipv`, bank processing pending) and revoked the access in Students. Evidence: `evidence/handover-20261130/live-payments/`.
- **After every refund, revoke access by hand:** Students → the student → Manage access → **Revoke**, with the refund id as the reason. The site does not receive Razorpay refund events.
- **Receipts:** Razorpay customer email notifications were off during the rehearsal; turn them on in Razorpay → Account & Settings → Emails & SMS. No receipt has been observed yet (C08.20).
- **Reconcile safety net:** `payment-reconcile.yml` is scheduled every 15 minutes, but GitHub has started it only every 5–9 hours (27–29 Nov). Its first run with `RECONCILE_URL`/`RECONCILE_TOKEN` set (29 Nov 18:57Z) answered HTTP 200 and checked 1 order: `not_captured` (an abandoned ₹4,999 checkout). It catches a paid order whose webhook was missed; it was not needed in the rehearsal (webhook in 38 s).
- **Limitations:** refunds and revocations are manual. There are no automatic refunds, coupons, GST invoices or subscriptions/auto-renewal.

---

## 7. Data backup and restoration

| Backup | Status today |
|---|---|
| Database (`neon-backup.yml`: pg_dump → AES-256 → private R2 bucket) | **Manual trigger only. The nightly schedule is not enabled** (it waits for the client-owned backup secrets in the GitHub `production-backup` environment and a first passing run). **Blocker, §10.** |
| R2 content (`r2-content-backup.yml`) | **Manual only, schedule not enabled.** Blocker. |
| Neon point-in-time restore | Provided by Neon within the plan's history window. Check the window in the Neon console. |
| Operator backups before each release | Done for every migration so far. The latest is the encrypted production dump of 13 Nov 2026 19:23 IST, rehearsed with a full restore (evidence: `d67-pin-code/08-prod-copy-rehearsal.txt`). The key is stored only in the operator's Keychain and must be **handed to the client and rotated** (§8.3). |

**To take a backup now:** GitHub → Actions → "Neon backup (D26)" → Run workflow. It fails loudly if anything is wrong.

**To restore (disaster only):** (1) put the site in a safe state by rolling Pages back if the app is at fault (§12.2); (2) download the encrypted dump from the backup bucket; (3) decrypt with the client-held passphrase; (4) **first restore into a new Neon branch or a disposable PostgreSQL 18** and compare row counts (the `rehearse_restore.sh` pattern); (5) only then point production at it, or use Neon's own branch restore. Never restore over production without a fresh backup of the current state. Database changes otherwise **roll forward** through new migrations.

**Monthly:** one restore rehearsal. A failed rehearsal is an incident.

---

## 8. Security and access-management guidance

1. **Principle:** every protected action is checked on the server (row-level security, owner check, current-session check). Hiding a button is never the protection.
2. **Secrets live only in:** Cloudflare Pages production secrets (`NEON_AUTH_BASE_URL`, `NEON_WORKER_DATABASE_URL`, Razorpay keys and webhook secret, `D32_*`), GitHub environment secrets (backups), Neon (the owner password), the Brevo console, and the Google Cloud OAuth client. **Never** in the repository, e-mails, chats or this document.
3. **Rotation at handover** (after the client owns every account): Neon owner and `psu_worker` passwords → update `NEON_WORKER_DATABASE_URL`; `D32_KEY_SECRET` / `D32_DEVICE_SECRET`; the Razorpay webhook secret (and keys when LIVE); the Cloudflare and GitHub tokens the developer used; the Brevo SMTP key; the Google OAuth client secret; the backup encryption passphrase (new backups use the new one; keep the old one only as long as old backups are kept).
4. **Owners:** keep exactly the people who need it. Removing an owner is a database change. Ask for it in writing until an "owner management" screen exists (§11).
5. **Personal data:** mobile numbers are masked in lists, and full numbers are only in the audited record. Every record view is logged. Do not export student lists into personal e-mail or WhatsApp.
6. **2FA** on Cloudflare, GitHub, Neon, Google, Razorpay, Brevo and the domain registrar.
7. **Incident:** suspected compromise → rotate the affected secret → review the Cloudflare and Neon logs and `cms.audit` → roll back the deployment if code is involved → restore only under §7.
8. Google is the only social sign-in. E-mail/password stays available (REQ-ACC-04).

---

## 9. Ownership checklist by provider

| Provider | What must be client-owned | ✔ |
|---|---|---|
| **Domain registrar** | Registration of `financepsuguide.com`, auto-renew on, registrar lock on, nameservers pointing at Cloudflare. | ☐ |
| **Cloudflare** | The account holding DNS, WAF, Pages project `finance-psu-guide` (and TEST project `finance-psu-d59-test`, which can be deleted after acceptance), R2 buckets (content + backup). Client is Super Administrator; developer API tokens revoked. | ☐ |
| **Neon** | Production project/branch (and `phase9-development`), Neon Auth configuration (trusted origin = production domain only), Data API. Client is the organization owner; developer API key revoked. | ☐ |
| **Brevo** | Sender domain authenticated (SPF/DKIM), SMTP key owned by client, plan limit known. | ☐ |
| **GitHub** | Repository `finance_psu_guide` in the client's account or organization, Actions secrets/environments (`production-backup`, `preview`), branch protection on `main`. | ☐ |
| **Razorpay** | Merchant account, KYC, live keys (never shared), webhook configured. | ☐ |
| **Google Cloud** | OAuth client used by Neon Auth for "Sign up with Google"; the consent screen is published under the client's name. | ☐ |
| **Google Search Console** | Property verified by the client. | ☐ |

---

## 10. Acceptance register: evidence and outstanding blockers

Source of truth: `evidence/handover-20261110/REGISTER-287.json` / `.md` and `client-handover/Finance_PSU_287_Row_Handover_Truthful_Status.csv` (both regenerated 30 Nov on D78). Each PASS row names its environment, deployment and evidence file.

| Outcome | Rows |
|---|---|
| PASS (with evidence) | **143** |
| BLOCKED | **119** |
| REMOVED (client-cancelled scope, e.g. score tracking, phone OTP, reader printing — D70) | 25 |
| **Total** | **287** |

**Blocked, by what unblocks them**

| Blocker | Rows | Who acts |
|---|---|---|
| **C** Signed-in production journeys not yet recorded (second-browser session conflict, live Google OAuth with a new account, owner CMS at 390px, email signup/login/reset/logout, student dashboard and My Courses, reader page/zoom/fullscreen use, CMS publish/upload and default-restore, cross-student data isolation; a desktop viewport is not this evidence) | 53 | Developer + client, signed-in pass on production |
| **F** Owner approvals, account ownership, docs review, monitoring/backup automation, sign-off | 26 | Client (§2, §9, §13) |
| **A** Razorpay: UPI on a real device, receipts (C08.20), scheduler, prices/policy and other payment rows still open after the LIVE rehearsal | 13 | Client (§6) |
| **D** Client content and Previous Papers Drive importer (REQ-PAPERS-01…07) | 17 | Client |
| **E** Physical Android/iPhone, screen reader, field Core Web Vitals, load test | 7 | Client or tester with real devices |
| **B** Auth0/MSG91 phone stack leftovers (phone OTP cancelled, D63) | 3 | Client confirms removal |

*(Groups from `evidence/handover-20261110/blocked-groups.json`, re-counted against the 23 Nov register (after the signed-in pass below). This replaces an earlier breakdown that labelled 81 rows "physical devices": only 7 rows need real devices. Most of the rest need signed-in production evidence.)*

**Signed-in production pass, 23 Nov 2026 (22:08–22:33 IST, owner + test student on `c0c413de` @ `032991b`)**: `evidence/handover-20261120/signed-in-pass/Signed-in Pass — Row C12.08.md`, with redacted screenshots and the analytics CSV. Promoted to PASS (13): C02.17, C03.22, C05.08, C05.09, C05.11, C05.15, C09.02, C09.07, C09.09, C09.10, C09.11, C14.10, C14.15. C12.08 now cites a fresh D71 ledger read (26 applied / 0 pending on `ep-odd-hill`, equal to the 26 migrations at `032991b`). Still BLOCKED from that pass because they were **not run**: second-browser login and the `?error=session_conflict` landing (C03.18), a live Google OAuth sign-up with a separate disposable account (C14.06), the owner CMS at 390px (C09.23). Seen but **not proven**: reader page/zoom/fullscreen controls present but not used (C05.12–C05.14); homepage "restore" done by retyping the original, not by the empty-field default restore (C09.12); no owner-visible audit history (C09.22); PIN validation shown but no profile saved (C02.15, C04.09); one admin API refusal only (C10.04, C10.10); study-resource publish/unpublish not exercised (C14.09). Remaining Group C rows (53): C02.12 C02.13 C02.14 C02.15 C03.01 C03.02 C03.03 C03.04 C03.05 C03.18 C03.19 C03.21 C04.01 C04.02 C04.03 C04.04 C04.05 C04.08 C04.09 C04.10 C04.13 C04.14 C04.15 C05.12 C05.13 C05.14 C05.17 C05.19 C05.22 C09.01 C09.04 C09.05 C09.12 C09.13 C09.14 C09.17 C09.18 C09.19 C09.22 C09.23 C09.24 C10.02 C10.04 C10.05 C10.06 C10.09 C10.10 C10.17 C10.21 C11.20 C13.18 C14.06 C14.09.

**Also open, outside the 287 rows**
- Scheduled database and content backups are **not enabled** (§7). The `production-backup` environment exists with **0 secrets** (20 Nov). The R4 verified-backup workflows are on `main` (PRs #52 and #51, merged 20 Nov) with their schedules still commented out. Crons stay commented out until the client creates the secrets and a manual backup + restore rehearsal passes.
- **D67 PIN Code + D69 mobile labels: in production** (`da6223c2` @ `17f5724`, migration 0029 applied 14 Nov). The PIN rule (no leading zero) was seen refusing an invalid value for an existing student on production (23 Nov, nothing saved). Still needs written client acceptance and a **real Google sign-up with the six-field profile** recorded on production.
- **D68 analytics export: in production** (`5f2f9612` @ `3e7e573`, still served under D71). Signed-in owner check on production (23 Nov): **Download CSV** worked (aggregate figures only); **Save as PDF** timed out, so no PDF is confirmed. The CSV shows **7** total verified students in Overview but **8** verified accounts in Users. This difference is unexplained and needs a look. Still needs written client acceptance, a working Save as PDF, and the CSV opened in Excel/Google Sheets.
- **D70 no printing in the reader: in production** (`6832a7f8` @ `e85413a`, 20 Nov; client mandate superseding D15 and the 9 November print permission). Register row C05.16 "Printing permitted" is now **REMOVED (client decision)**. This is best-effort deterrence, not DRM: screenshots, OS-level capture and some browser-menu prints cannot be stopped by a web page (D70-4). Signed-in student on production (23 Nov): the reader shows no Print or Download control. Ctrl+P did not open a print preview in the browser used for the pass, so the blank printout is **not verified**. Still needs written client acceptance and a signed-in print attempt on production (desktop Chrome, Safari, a phone). On `main` since PR #53 (20 Nov); the reader is unchanged under D71.
- **D71 public-page design fixes: in production** (`c0c413de` @ `032991b`, 23 Nov; owner decisions recorded as DECISIONS.md D71-1…7). The client's hero banner is shown whole; one gold action per band; Model Question Sets is the featured module with its live topic count; the free PDFs are called "question sets" everywhere ("e-book" and "chapter-wise" retired from public pages; the unoffered "instant answer explanations" withdrawn); subject coverage details moved to `/courses/#coverage`. No register outcome changes: rows C12.08, C12.12 and C14.01 now name D71. The homepage and page rows D71 touches (C01.01, C01.02, C01.04, C01.06, C01.07, C01.09–C01.11, C01.14–C01.17, C01.20, C02.01, C02.04, C05.07, C11.01, C11.08, C11.10, C14.05) keep the deployment they were proven on (`fef98a5d`, 9–10 Nov; C01.16 on D66 `c2258554`) and have **not been re-proven on D71**. Signed-in production check (23 Nov): in the course-filtered Study Materials, Topics 29 and 30 (no document yet) show **Practice MCQs** links. Still needs written client acceptance and the owner admin's student details on a phone. D71 is on `main` (PR #55 merged as `8ace7e7`) and is now the rollback target.
- **D72 unified homepage hero: in production (under D73 and D74)** (`291e260c` @ `71d6f96`, 23 Nov; DECISIONS.md D72-1…4, owner-approved on TEST including the 1240px breakpoint). The client banner is the hero's own picture, whole at 8:3; from 1240px a navy scrim covers its baked-in lettering, and below 1240px the words sit flush on the full-width banner. No register outcome changes. The homepage and page rows listed under D71 above keep the deployment they were proven on and have **not been re-proven on D72** either. Still needs written client acceptance. D72 reaches `main` through **PR #56**.
- **D73 homepage hero polish: in production under D74** (`7e929717` @ `808c30c`, deployed 24 Nov; DECISIONS.md D73-1…4). Headline weight 600, quiet point markers, the reader look beside Model Question Sets removed. No register row was re-proven on D73; it is D74's rollback target.
- **D74 client review: in production** (`c57264d2` @ `1efd3ae`, 29 Nov; DECISIONS.md D74-1…5, from the Srinivas Narishetty review call). First-party Web Receptionist (no third-party script, frame, storage or tracking; answers from site copy and published topics; WhatsApp hand-off to +91 90103 97696); hero action "Try Free Model Question Sets"; announcement bar at the top of every page; owner guide to Previous Papers / Study Material / Model Question Sets / Mock Tests; owner-page edges aligned. No register outcome changes: **C12.08, C12.12 and C14.01 now name D74 `c57264d2` @ `1efd3ae` with D73 `7e929717` as rollback** (ledger 26/0 re-read 29 Nov). Evidence `evidence/handover-20261129/d74-production/`.
- **LIVE Razorpay payments: in production** (`1556e2cc` @ `7be2922`, 29 Nov). Rehearsal with a real ₹1 purchase, refund `rfnd_U66XZBvEZCjipv` and owner revocation (§6). **Promoted to PASS (4): C08.18 owner payment records, C08.26 LIVE activation, C08.27 genuine production paid checkout, C14.14 G14 paid checkout in production.** (C12.12 and C14.01 named `1556e2cc` until D75.) Still BLOCKED: **C08.20** receipt email (notifications were off). Evidence `evidence/handover-20261130/live-payments/`.
- **D75 homepage cards follow published content: in production** (`767cb625` @ `9f49c19`, 30 Nov; DECISIONS.md D75-1…3).
  - **Cards:** each of the four cards shows Available Now, with a link and the live count, once anything is published for it, and Coming Soon at zero. Admin → Homepage still overrides; its default is now "Automatic".
  - **Package section:** it follows the cards, and the old line "No paid courses or prices are available yet." now reads "1 paid course is on sale now, from ₹4,999."
  - **Audit:** admin changes reach public pages without a deploy, within about 90 s (D22.1 cache); signed-in, owner and payment responses are never cached.
  - **Register:** no outcome changes. **C12.12 and C14.01 now name D75 `767cb625`, with LIVE `1556e2cc` as rollback.**
  - **Evidence:** `evidence/handover-20261130/d75-production/`.
  - **Not yet seen on production:** a card opening after a real publish (nothing is published yet for Previous Papers, Study Material or Mock Tests).
- **D76 + D77: in production** (D77 `76539d39` @ `92e851c` on D76 `5d87e7c0` @ `602783a`, 30 Nov; DECISIONS.md D76-1…5, D77-1…2; migrations 0030 + 0031, ledger 28/0).
  - **Mock tests from PDF:** saved in one transaction; all 28 client AAI PDFs parse (2,757 questions).
  - **Mock tests by Subject → Chapter.**
  - **Practice again:** with Correct/Wrong/Not answered and explanations; still no score shown.
  - **Notification bar:** shows a newly published notice on the next page load.
  - **Study Material chapters:** list (a) Summary Notes, (b) MCQs, (c) Mind Maps; the homepage Study Material card counts Study Material MCQ PDFs.
  - **Register:** no outcome changes. C12.08, C12.12 and C14.01 named D77 `76539d39` until D78.
  - **Evidence:** `evidence/handover-20261130/d76-d77-production/`.
  - **Not yet seen on production:** an owner PDF import and a student attempt (attested on TEST; no mock test published yet), and labelled chapters (no Study Material published yet).
- **D78 signed-in / multi-device layout: in production** (`a3bf6d0b` @ `983d17a` on D77, 30 Nov; DECISIONS.md D78-1…3; CSS only, no migration, ledger 28/0).
  - **Signed-in header:** at 1400 px and wider, Log out (and for the owner Admin and the theme toggle) now stay inside the header bar; the owner's pages no longer scroll sideways at 1440 px.
  - **Small phones:** at 320–359 px the menu button stays on the brand's row (bar 66 px, was 110 px).
  - **Homepage hero:** from 1240 px its words start on the brand's line (were 24 px to the left).
  - **Audit:** D77 failed 51 of 250 checks; D78 passes 600/600 (signed out, student, owner; 12 widths 320–1920 px; light and dark; axe WCAG 2.2 AA) on the local mock, and 192/192 signed out on TEST.
  - **Register:** no outcome changes. **C12.08 (ledger 28/0), C12.12 (rollback D77 `76539d39`, chain `76539d39` → `5d87e7c0` → `767cb625` → `1556e2cc` → `c57264d2`) and C14.01 now name D78 `a3bf6d0b`.**
  - **Evidence:** `evidence/handover-20261130/d78-production/`.
  - **Signed-in on production (owner attestation, 30 Nov):** the owner signed in to financepsuguide.com as the owner and as a student, at 1440 px and on a phone: Log out, Admin and the theme toggle sit inside the header bar, with no sideways scroll.
- **Repository:** `main` (`5a96f38`) carries the full production lineage up to D78: PR #51 reconciled it with production (20 Nov), PRs #53–#55 added D70–D71, PR #57 merged D72–D74 and PR #58 a SQL regression test, PR #59 the LIVE release (`7be2922`), PR #60 D75 (`9f49c19`), PR #61 D76 (`602783a`, merged as `d8574ae`) PR #62 D77 (`92e851c`, merged as `29ffec5`) and PR #63 D78 (`983d17a`, merged as `5a96f38`). `RECONCILE_URL` (variable) and `RECONCILE_TOKEN` (GitHub and Pages secret) exist since 29 Nov; the first configured reconcile run was 29 Nov 18:57Z (§6).
- **Privacy Policy:** the PIN Code section (D67-7) is live, using the owner-approved text (`PRIVACY-APPROVAL.md`, hash `fbed8359…`). The client's own PDF is still the 3 October original. Qualification/referral answers are not named.
- D63-6 option lists (qualification, "how did you hear") are a retained implementation choice awaiting client confirmation.

**D69 evidence** (`evidence/handover-20261114/d69-mobile/`): production storage correct (`+91` E.164, CHECK-enforced); hosted TEST 27/27 (masked list, audited Reveal/View details, Copy, "Not provided yet", student 403, anonymous 401); fresh production-copy rehearsal of 0029 on 14 Nov PASS with users, sessions, Google links, entitlements, orders and PDF records unchanged. **D68 evidence** (`evidence/handover-20261114/d68-export/`): hosted TEST 17/17, PDF/CSV parity, A4 multi-page.

**D67 evidence** (`evidence/handover-20261113/d67-pin-code/`): unit/integration suites (vitest 1174, SQL 494, scripts 73) and GitHub CI pass; local browser 38/38 at 320/390/768/1366 px; hosted TEST API 24/24 and real browser 9/9; TEST migration with every existing row unchanged; **production-copy restore rehearsal PASS** (48 tables identical, 0029 up/down/up).

---

## 11. Known limitations and unresolved requirements

- **Previous Papers Drive importer (D29)** is not built. Manual CMS upload works. The client either provides a read-only Drive credential and folder confirmation, or decides that manual upload replaces the importer.
- **Mock tests:** the engine is complete, but approved question sets with subject-matter sign-off are needed. "Question navigator" and "mark for review" are not approved requirements.
- **Phone/SMS OTP** is cancelled (D63). Mobile numbers are **not verified**. PIN codes are **not verified** against any postal database (no external lookup by design).
- **Score/progress tracking** is cancelled (client directive, 9 Nov). It is not advertised.
- **Owner management** (adding/removing owners) has no screen and needs a developer-run database change.
- **Payments:** manual refunds only. No GST invoices, coupons or auto-renewal. LIVE is off.
- **E-mail volume** is bounded by the Brevo plan. Large sign-up spikes can exhaust it.
- **PDF protection** is access control plus best-effort copy deterrence, not DRM. A screenshot or printed page cannot be prevented.
- **Load test** against 4,000–5,000 concurrent users (D27) is not yet run. It is a post-handover gate before public scale launch.
- **One active session per student** is intended behaviour.

---

## 12. Maintenance and disaster recovery

### 12.1 Routine (no server to maintain)
- **Weekly:** look at Cloudflare and Neon usage dashboards and alerts; check that GitHub Actions runs are green; skim the Students tab for anomalies.
- **Monthly:** run the backup workflow (until scheduled) and a restore rehearsal; review owners and account members; check Brevo usage.
- **Per release:** fresh backup → restore rehearsal → migration with typed approval → deploy with a separate typed approval → live checks. Record the previous Pages deployment ID first.

### 12.2 Application rollback (seconds)
Cloudflare → Pages → `finance-psu-guide` → Deployments → choose the previous production deployment → **Rollback**. Current checkpoint: **D70 `6832a7f8`** (`e85413a`; restores the public pages as they were before D71). Next: D68 `5f2f9612` (`3e7e573`; also brings back the reader's "Print current page" button, which D70 removed), then D69 `da6223c2` (`17f5724`; also removes the D68 export buttons), then D66 `c2258554` (`c4ae533`). No database step is needed for any of them: D68, D70 and D71 have no migration, and the D66 pages work unchanged on a database that already has migration 0029. All four answered 200 on 23 Nov.

### 12.3 Database rollback
Prefer rolling forward. Each recent migration has a guarded `db/rollback/*.down.sql` that **refuses** to delete student data once any exists (D28). Restore from backup is for disaster recovery only (§7).

### 12.4 Release checklist: D67 + D69, then D68
Full sequence: `evidence/handover-20261114/RELEASE-SEQUENCE-D67-D69-D68.md`.
| # | Step | Gate | ✔ |
|---|---|---|---|
| 1 | Client accepts the TEST Students register (Reveal, View details, Copy, PIN Code) and a real Google sign-up with the six-field profile | written acceptance | ☐ |
| 2 | Privacy Policy decision for the PIN code (D67-7) | client — approved text recorded 14 Nov (`d69-mobile/PRIVACY-APPROVAL.md`) | ☑ |
| 3 | Fresh production backup + restore rehearsal of 0029 (manifest valid 6 h) | rehearsal PASS — 14 Nov 12:42 IST (`d69-mobile/rehearsal-20261114T124205.txt`) | ☑ |
| 4 | Migration 0029: `tools/d67-release/01_migrate_0029.sh --apply` | **typed approval 1** — applied 14 Nov 15:36 IST | ☑ |
| 5 | Independent production verification: ledger 26/0, row counts and digests unchanged | `d69-mobile/POST-MIGRATION-0029.md` PASS | ☑ |
| 6 | Deploy PR #50 head (D67+D69 together): `tools/d69-release/deploy.sh --deploy` | **typed approval 2** — `da6223c2` @ `17f5724` | ☑ |
| 7 | Live checks: Google sign-up + PIN, returning login, owner Students register; checkout still disabled | anonymous checks 20/20 (20 Nov). **Signed-in Google sign-up/returning login and owner register still to record.** | ☐ |
| 8 | Rebase D68 onto the deployed commit; CI, TEST preview, gate dry run; deploy | **typed approval 3** — `5f2f9612` @ `3e7e573`, 1205/1205 tests | ☑ |
Rollback checkpoint now: D69 `da6223c2`, then D66 `c2258554` (both compatible with migration 0029). Razorpay LIVE stays disabled.

### 12.5 Disaster scenarios
| Event | First action |
|---|---|
| Site broken after a release | Pages rollback (§12.2) |
| Data corrupted or deleted | Stop changes; restore into a new branch, compare, then switch (§7) |
| Secret leaked | Rotate it (§8.3), review logs, roll back if code is affected |
| Quota exceeded or plan changed | Check the provider dashboard; raise the plan or reduce load; D27 runbook |
| Payment granted wrongly or missing | Check the Razorpay dashboard against the webhook/reconcile logs; fix access in Students; never grant from a browser report |
| Domain or DNS lost | Registrar + Cloudflare recovery with the client's 2FA recovery codes |

---

## 13. Client training checklist and handover acknowledgment

**Training (a live session, the client drives)**
| # | Topic | ✔ |
|---|---|---|
| 1 | Sign in as owner; tabs; Commands (Ctrl K) | ☐ |
| 2 | Create, publish and unpublish a course with a subject, chapter, topic and PDF; check it as a student | ☐ |
| 3 | Practice MCQ and mock test, including results release | ☐ |
| 4 | Blog post, announcement, homepage text and image restore | ☐ |
| 5 | Students: search, reveal/copy (audited), view details, grant/extend/revoke access | ☐ |
| 6 | Student help: verification, password reset, session conflict, profile/PIN prompt | ☐ |
| 7 | Run a backup; read a backup result; explain the restore steps | ☐ |
| 8 | Pages rollback walkthrough (no actual rollback in production) | ☐ |
| 9 | Where each secret lives and how to rotate it | ☐ |
| 10 | Razorpay go-live sequence (§6). No live switch during training. | ☐ |

**Acknowledgment**

The client confirms receipt of this package and that: ☐ they own every account in §9 with 2FA; ☐ secrets were rotated after the transfer; ☐ training in §13 was completed; ☐ the open blockers in §10/§11 are understood, and each is either closed with evidence or waived in writing below.

Waived or deferred items (list each, with reason). **PROPOSED — none of these is waived until the client initials the line.** Row IDs are from the 23 Nov register (§10).

| # | Item | Rows | Proposed treatment | Client initials |
|---|---|---|---|---|
| W1 | Razorpay LIVE and commercial terms (group A) | C05.20 C08.05 C08.17 C08.18 C08.20 C08.21 C08.22 C08.23 C08.24 C08.26 C08.27 C09.15 C09.16 C09.21 C13.05 C14.13 C14.14 | **Deferred** until the client completes Razorpay KYC, decides prices, access periods and refund policy (`OWNER-DECISIONS-D59-20261110.md`), and enters LIVE keys. LIVE stays disabled until then. (C08.25 migration 0025 is already PASS and is not waived.) | |
| W2 | Client content and Previous Papers Drive importer (group D) | C02.05 C02.06 C02.09 C05.02 C06.02 C06.03 C06.04 C06.06 C06.07 C06.08–C06.14 C09.20 | Importer (C06.08–C06.14, D29): **waived** in favour of manual CMS upload, *or* **deferred** until a read-only Drive credential is provided (client chooses one: ☐ waive ☐ defer). Content rows: **deferred** until the client supplies signed-off material. (C06.05 chapter-wise MCQs is already PASS.) | |
| W3 | Physical devices, screen reader, field data, load test (group E) | C03.23 C11.17 C11.18 C11.19 C11.21 C11.22 C14.16 | **Deferred** to the client. Real Android/iPhone and screen-reader journeys, field Core Web Vitals (needs RUM/CrUX) and the 4,000–5,000-user load test (D27) run post-handover, before a public scale launch. | |
| W4 | Scheduled backups, restore schedule, monitoring alerts | C12.21 C12.22 C12.23 | **Deferred** to the client. They add the `production-backup` secrets (0 today), run one manual backup + restore rehearsal, then uncomment the crons (§7, PR #52) and set up alert ownership. | |
| W5 | Phone-stack leftovers (group B) | C10.07 C13.06 C13.07 | **Removed/waived**: phone OTP was cancelled (D63); no Auth0/MSG91 accounts are in use. | |

**Not proposed for waiver; these close with evidence at handover:**
- **Group C, 53 signed-in rows** (13 closed by the 23 Nov signed-in pass; list in §10). Close the rest with a recorded signed-in pass on production: a second browser for the same student (`?error=session_conflict`); a live Google sign-up with a separate disposable account (with PIN entry); the owner CMS at 390px; owner: analytics Save as PDF, CMS publish/unpublish/upload, empty-field default restore, search and view details; student: email signup/verification/login/reset/logout, dashboard and My Courses, reader page/zoom/fullscreen used, a blank printout (D70), and cross-student denial. Record the evidence, then regenerate the register. Any row not proven must be listed here as its own waiver.
- **Group F (other than W4), 23 rows.** Account ownership with 2FA (§2, §9), secret rotation (§8.3), docs review, Search Console, CI secret scan (PR #40) and this signature. These close in the session or stay open.

| | Name | Signature | Date |
|---|---|---|---|
| Client | | | |
| Developer | | | |

*Until this table is signed and §10's remaining blockers are closed or waived, the website is **not** fully handed over.*
