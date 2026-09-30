# Infrastructure estimate: staging and production (itemized, for approval), 2026-09-30

**Nothing here is purchased or authorized.**
- Prices were checked on the providers' public pages on 2026-09-29: Cloudflare Workers pricing and limits, R2 pricing (Free tier), Neon plans, Brevo pricing.
- Anything marked **(verify)** must be re-checked in the client's own accounts before purchase (D27).
- Usage figures are **model estimates** (capacity plan §2) until the staging tests measure them.

## 1. Quotas and prices used

| Service | Free tier | Paid tier used in this estimate | Overage price |
|---|---|---|---|
| Cloudflare Workers / Pages Functions | 100,000 requests/day per account; 10 ms CPU per request; over quota → Error 1027 | Workers Paid (Standard): **$5/month**, 10 M requests + 30 M CPU-ms included | $0.30 per extra million requests; $0.02 per extra million CPU-ms |
| Cloudflare Pages static assets | Unlimited static requests | — | — |
| Cloudflare R2 | 10 GB-month storage, 1 M Class A, 10 M Class B per month, free egress | Stays within Free at the modelled volume | Paid storage and operation prices **(verify)**: not re-verified |
| Cloudflare zone (WAF, 1 rate-limit rule, Notifications) | Free plan (current) | Free | — |
| Neon | 100 CU-hours/project/month; up to 2 CU; 0.5 GB storage; 5 GB transfer; Auth up to 60 k MAU | **Launch**: $0.106/CU-hour, $0.35/GB-month, 500 GB transfer included, Auth up to 1 M MAU, no minimum | $0.10/GB transfer beyond 500 GB |
| Brevo (transactional e-mail) | 300 e-mails/day | Starter listed at $9/month (volume **(verify)**) | — |
| GitHub Actions (backups, k6 runners) | Private repos: included minutes; **the repository is public**, so standard runners are free | — | — |

## 2. Staging: one-time capacity testing (proposed cap $20)

| Item | Basis | Estimate |
|---|---|---|
| Separate Cloudflare account + Workers Paid, 1 month | Needed: a 5,000-reader hour uses 55–110 k requests, above Free's daily 100 k | $5.00 |
| Workers overage during tests | L2 + L3 + A2 + M1 + the 60-min hold ≈ 1–1.5 M requests | $0 (within the 10 M included) |
| Neon Launch staging project | About 12 h of tests at up to 2 CU = 24 CU-h, plus idle scale-to-zero; storage < 0.1 GB | $2.60–$6.00 |
| R2 staging bucket (synthetic PDFs 1–15 MB) | Within Free | $0 |
| GitHub Actions runners (5–10 jobs × 60–90 min) | Public repository, so standard runners are free | $0 |
| Test zone domain (optional, WAF-rule validation) | Registrar | about $10 (per year) |
| **Total** | | **$8–11** (about $18–21 with the optional domain) |

**Teardown** (capacity plan §4A item 7), so there are no lingering charges:
- delete the Neon project;
- downgrade Workers Paid after the month;
- delete the Pages project and the R2 bucket.

## 3. Production: recurring (monthly)

| Item | Low (light use, about 1 h/day at peak) | Target (5,000 concurrent about 3 h/day) | Notes |
|---|---:|---:|---|
| Workers Paid | $5.00 | $5.00–5.30 | Required at the target; Free covers only about 1–2 h/day at 5,000 concurrent |
| Neon Launch compute | about $10 | $19–51 (180–480 CU-h) | **Scale-to-zero on, max CU capped** (see §5) |
| Neon storage | < $0.35 | < $0.35 | < 1 GB expected |
| Neon transfer | $0 | $0 | Within 500 GB |
| R2 | $0 | $0 | Within Free at the modelled volume |
| Brevo | $0 | $0–9 | Starter only if sign-ups plus resets exceed 300 per day |
| Razorpay | per-transaction fees | per-transaction fees | Charged by Razorpay per payment; not an infrastructure cost |
| **Total** | **about $15** | **about $24–65** | Replaced by measured numbers after the staging tests |

## 4. Alerts (all free, all client-owned; set up at 9I)

| Alert | Where | Trigger (proposed) | Covers |
|---|---|---|---|
| Workers usage | Cloudflare Notifications | 80 % of the daily 100 k on Free, or a monthly request threshold on Paid (verify the available notification types) | Quota exhaustion (Error 1027), bot floods |
| HTTP 5xx error rate | Cloudflare (if the plan offers it; verify) | Above 1 % for 5 min | Outages, broken deploys |
| Pages deployment failed | Cloudflare Notifications | Any failure | Bad release |
| Neon usage | Neon project settings, usage e-mails | 80 % of CU-hours (Free), or a monthly spend threshold (Launch) | Compute runaway |
| Billing | Cloudflare and Neon billing e-mails; a card spending limit where available (verify) | Any invoice above the approved monthly figure | Unexpected charges |
| Backup job failure | GitHub workflow-failure e-mail to the client's account | Any failed nightly or weekly run | Silent backup gaps |
| Uptime (optional; new service) | External monitor | `/` and `/api/catalog` down for 2 checks | Total outage |

## 5. Overage risks and caps

| Scenario | Worst case without a cap | Cap / mitigation |
|---|---|---|
| Neon compute never scales down (a steady trickle of requests) | 2 CU × 730 h × $0.106 = **about $155/month**; at 4 CU about $310 | Set **max CU = 2** in production. Keep scale-to-zero (5 min). Neon usage alert at 80 % of the approved budget |
| Bot flood on Workers Paid (10 M extra requests) | +$3 per 10 M requests | P-1 zone rule (300 per 10 s per IP); D32; the Workers usage alert |
| Bot flood on Workers **Free** | No charge: the site stops (Error 1027) until 05:30 IST | This is why the target needs Paid |
| E-mail abuse (sign-up and reset floods) | Brevo quota exhausted, and real students lose reset e-mails | D32 per-recipient and global budget with a reset reserve |
| R2 operations (a PDF re-open loop) | Class B at 10 M/month is still free | Worker-side entitlement check; one GET per open (D11.4) |
| Staging left running after tests | $5/month + idle Neon | Teardown checklist; downgrade after the month |

## 6. What the client must do (none authorized yet)
1. Approve E1 (the one-time $20 cap) and E2 (recurring), per the decision sheet.
2. Create the staging Cloudflare account and the staging Neon project, and hold the billing.
3. At 9I: upgrade production Workers and Neon plans, set the max-CU cap and the alerts in §4.
