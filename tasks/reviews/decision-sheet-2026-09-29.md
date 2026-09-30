# Decision sheet: what the client must decide before release work continues (2026-09-29)

**How to use this:** mark each row Approved, Amended (with your values) or Rejected.
- Rows marked **client content** have no recommendation from us. We do not invent commercial or academic requirements.
- Nothing here is approved until you mark it.
- Background documents: `release-gate-audit-2026-09-29.md`, `D32-security-spec-rev4.md` (supersedes rev 3), `capacity-plan-5000.md`, `incident-runbook-and-recovery-objectives.md`, `rate-limiting-proposal.md`.

## 0. The smallest set needed to finish implementation (update 2026-09-30)

Everything else in this sheet can follow later. These items alone unblock **all remaining feature code and its development tests**:

| # | Needed | Unblocks | Form |
|---|---|---|---|
| 1 | **A1: mock-test specification** (types, count, duration, marking incl. negative, unanswered, attempts, result/solution display) | Mock engine, My Mock Tests, question/test admin, M1/M2 oracle | Filled table or a sample paper with its rules |
| 2 | ~~A2: practice feedback rule~~ **Resolved by D25.1 (2026-09-30):** existing immediate feedback (correct/incorrect + explanation); questions entered manually in the owner CMS | — | — |
| 3 | ~~A3: pricing model~~ **No longer a build blocker (D25.1):** the owner enters prices, validity and sale status in the CMS. Real values are still the client's to enter; whether a course includes its mock tests stays per-link (REQ-MOCK-05) | — | — |
| 4 | **B1: D32 rev 4** (six decisions, `D32-security-spec-rev4.md` §9) | The per-account limiter | Approve/amend rows |

Credentials (created by the client in their own accounts; none go in the repo or in chat):

| # | Credential | Where it goes | Unblocks |
|---|---|---|---|
| 5 | **Razorpay test-mode** key id, key secret, webhook secret | Pages Preview secrets for cms-dev | Hosted payment correctness tests (the webhook verification core is already built and unit-tested, `lib/razorpay-webhook.js`) |
| 6 | `D32_KEY_SECRET` and `D32_DEVICE_SECRET` (random, 32+ bytes) | Pages Preview secrets | D32 hosted test T-12 |
| 7 | (Optional) a temporary **owner grant** on dev | `neon_dev.py grant-owner`, recorded approver | Hosted checks of populated My Courses and the owner-upload 413 path |

Staging and production accounts, budgets and the Neon request (B4, C, E) are needed later, for the capacity stages. They are not needed for feature implementation.

## A. Academic and product content (client content: no defaults proposed)

| # | Decision | What we need from you | Blocks |
|---|---|---|---|
| A1 | **Mock-test specification** (CL-06) | For each mock test: question types (single-answer MCQ only?); number of questions; duration; sections or section timing; **marking** (marks per correct answer; negative marking, and how much); treatment of unanswered questions; attempts allowed (one, or re-attempts); when results and answers are shown (immediately, or after the deadline); whether solutions or explanations are shown | Mock engine, M1/M2 load tests, the scoring oracle |
| A2 | **Practice MCQ behaviour** (REQ-COURSE-05, API.md §10.5) | Immediate per-question feedback with the correct option and explanation (§10.5 allows it) or not; the question-set source and format for upload | Practice MCQs |
| A3 | **Course and mock-test pricing** (CL-10) | Price per course and per standalone mock test; validity period (e.g. 6 or 12 months); what a course includes (REQ-MOCK-05: its mock tests?); discounts or coupons (yes/no); GST display on the price | Catalogue and detail pages, checkout, payments |
| A4 | **Previous-papers access tier** (D29) | Open to everyone, signed-in only, or entitled only. It fails closed until decided | Papers listing and reading |
| A5 | **Content and course names** | Final course names; the approved real PDFs; the rights manifest (CL-02/03/05/08/14) | Real-content acceptance |

## B. Security and access

| # | Decision | Recommendation | Options |
|---|---|---|---|
| B1 | **D32 rev 4** (READY FOR CLIENT/ENGINEERING APPROVAL; amendments A1–A3 applied 2026-09-30), six decisions (`D32-security-spec-rev4.md` §9; supersedes rev 3) | D32-1 approve; D32-2 **fail closed**; D32-3 limits as proposed (5 forwarded attempts per 15 min; cool-down 60 → 120 → 240 → 480 → 900 s with one recovery attempt after each; strikes decay after 24 h; e-mail 3/h and 10/day; global 250 + 50 reset reserve; exact logical cap 1,000,000 rows; overflow 20 per 10 s per shard); D32-4 **429**; D32-5 approve trusted device (epoch looked up by account key; success clears its budget) + verified reset (epoch upsert, device rows expire naturally) + fail-closed 503 for a new trusted-device row at a fully exhausted shard; e-mail Retry-After exact, unclamped; D32-6 Turnstile **not now** | Amend any value |
| B2 | **Largest supported shared-IP classroom** | **300** students logging in within 30 s. The P-1 rule is 300 per 10 s per IP (rate-limiting proposal rev 3) | 100 / 300 / higher: above about 300, the model requires raising P-1 and re-running SH |
| B3 | **P-1 zone rule** (the single Free rule, path-only) | Enable at 9I with 300 per 10 s per IP, Block | Different threshold |
| B4 | **Send the Neon support request** and authorize its **test rates** (`neon-support-question.md` Q5) | Send. Rates: up to 17 sign-ins/s in 2-min steps, 6/s for 15 min, a 300-student single-IP check, and 5,000 test users created at ≤ 5/s | Lower rates. The report then states the lower proven limit; criteria are not lowered |
| B5 | Production HSTS and Neon `allow_localhost` off | Enable HSTS (≥ 6 months, no preload yet); `allow_localhost` **off** in production | — |

## C. Capacity acceptance criteria

| # | Decision | Recommendation |
|---|---|---|
| C1 | Capacity contract: the 5,000-active definition, workload mix and peak scenarios (audit §3.1–3.3) | Approve |
| C2 | Performance targets (capacity plan §5) and mock thresholds (audit §3.4); **amends D27's "no numeric thresholds" clause** | Approve as written |
| C3 | k6 as test-only tooling (never in production) | Approve (implementation prepared, `serverless/loadtest/`) |
| C4 | Stage order L0 → L1 → L2 → L3 → A1 → A2 → SH → M1 → M2 → 60-min 5,000 hold, a go/no-go between stages | Approve |

## D. Operations

| # | Decision | Recommendation |
|---|---|---|
| D1 | Recovery objectives (runbook §1): deploy 15 min / 0; migration 60 min / 0; restore 4 h / 24 h; secret rotation 1 h | Approve as **targets**. They count as demonstrated only when §1A's rehearsals are done |
| D2 | Alerts in client-owned accounts (Cloudflare Notifications, Neon usage and billing, GitHub workflow failures) | Approve (free) |
| D3 | External uptime monitor (a new service) | Optional; decide |

## E. Costs (USD; estimates, to be replaced by measured values)

### E1. One-time: capacity testing (**proposed cap $20**, spent only with your per-item authorization)

| Item | Estimate |
|---|---:|
| Workers Paid on the separate staging Cloudflare account, 1 month | $5 |
| Neon Launch staging project during the tests (about 12 h at 2 CU, plus storage) | $3–6 |
| R2 staging bucket | $0 (Free tier) |
| GitHub Actions runners | $0 within the free minutes |
| **Total** | **about $8–11 (cap $20)** |

### E2. Recurring: production at the capacity target (monthly, if 5,000 concurrent for about 3 h/day)

| Item | Estimate / month | Needed when |
|---|---:|---|
| Cloudflare Workers Paid | $5–5.30 | Workers Free lasts only about 1–2 h/day at 5,000 concurrent |
| Neon Launch (compute 180–480 CU-h; storage < 1 GB; transfer within 500 GB) | $19–51 | Free's 100 CU-h and 5 GB transfer are likely exceeded |
| Brevo Starter | about $9 | Only if sign-ups plus resets exceed 300 e-mails/day |
| R2 | $0 | Within Free at the modelled volume |
| **Total recurring** | **about $24–65** | Zero-cost operation (D27/NFR-04) is possible only far below the target |

### E3. Recurring, small, separate

| Item | Estimate | Note |
|---|---:|---|
| Test zone domain for validating the production WAF rule equivalently | about $10 / year | Optional, if you want the rule proven before production |
| Production domain | existing | Already owned |

**Not included:** Razorpay fees (per transaction, charged by Razorpay) and taxes.

**Not yet authorized:** any of E1–E3.
