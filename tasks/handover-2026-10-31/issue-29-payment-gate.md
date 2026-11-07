# Issue #29: Razorpay purchase and automatic access, 2026-11-03

**Verdict: NO-GO for selling, and BLOCKED on the client's Razorpay TEST keys.** No real TEST payment could be made. Everything that does not need one was built and tested. LIVE stays off.

## Production today

| Item | Value |
|---|---|
| Deployment | Pages `54da502e-b736-48ef-8181-f66215fe1110`, source D55 `69b49f7f8d4410966628282b5cab3620522419cb`. **D54, D56 and D57 are not deployed** |
| Ledger | 21 applied |
| Price plans | 0 |
| Razorpay | `RAZORPAY_ALLOW_LIVE="false"`. The bound key is not `rzp_test_`, so checkout answers `503 PAYMENT_UNAVAILABLE`, as intended |

## Blocker: Razorpay refuses the TEST key on cms-dev

`cms-dev`'s TEST key passes the site's own gate, but Razorpay's Orders API answers **401 `BAD_REQUEST_ERROR`** (authentication failed). The key pair in the Preview secrets is no longer valid. Every dev order since 2026-10-03 failed this way and was correctly stored as `failed` with no Razorpay id; the last 4 real TEST payments were on 2026-10-02 and 2026-10-03. Found with a new log line that records only Razorpay's HTTP status and error code (`evidence/d59/razorpay-test-key-refusal.txt`).

**Client action, D30:**
1. In the Razorpay TEST dashboard, generate a key pair.
2. Run `wrangler pages secret put RAZORPAY_KEY_ID --env preview` and the same for `RAZORPAY_KEY_SECRET`.
3. Set a TEST webhook to `https://cms-dev.finance-psu-guide.pages.dev/api/razorpay/webhook` for `payment.captured`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`, Preview.

Then run the purchase steps below.

## What already worked and was rechecked

The owner put an INR plan on sale through the owner page, and the student saw the owner's price (₹499 for 6 months) on cms-dev. The free AAI course stays separate: a free course cannot have a live plan (0023, D56).

## Built: D59 reconciliation (owner decision, amends D11.1)

| Release | Full SHA | CI |
|---|---|---|
| D59 | `928e82b46e4e4fc58c01e22d9870e462b1a4c779` | serverless-ci 41687445194 success |

A captured payment that no webhook delivered is now recovered.
- **Grant source:** an authenticated server-to-server read of Razorpay's Payments API, through the unchanged `cms_payment_captured` transaction (same `captured`, order, amount and currency checks). Browser callbacks still grant nothing.
- **Student's own order:** the waiting page asks the server to check at about 15, 45 and 90 s. It sends the order id only. Each order is checked at most once per 30 s.
- **Sweep:** a bearer-token endpoint, called every 15 minutes by `payment-reconcile.yml`. It takes the least recently checked orders first, 10 per run, five at a time, under `SKIP LOCKED`. It refuses (503) until `RECONCILE_TOKEN` is set.
- **Order failures:** they now log Razorpay's status and error code, never ids, amounts or keys.

The independent review found no Critical or High issues. Its two Medium findings (sweep starvation, no per-order throttle) and three Low ones were fixed in `928e82b`.

**Superseded:** `6e9e5d1` was pushed while its SQL suite was failing; it must not be released. The release gate refuses it: it has no successful CI.

## Test results on `928e82b`

| Check | Result |
|---|---|
| Unit | 1115 |
| SQL | 456, including 9 for 0025: own order only, 30 s throttle, 7-day bound, sweep rotation (no starvation), no grant from lookups, exactly-once with a late webhook, a second payment is an anomaly, worker-only, rollback |
| Existing payment SQL | Pass: payment id reused on another order grants nothing; amount and currency must match; duplicate delivery idempotent; renewals, including parallel ones; permanent access never resold; order rate limit; session required |
| Tooling | 71 |
| Hosted, cms-dev, negative | 8/8: forged, missing and zeroed webhook signatures 400; no entitlement or verified order created; a browser callback with an invented signature is refused and grants nothing; an unentitled student gets 404 on the paid PDF; anonymous gets 401 |
| Hosted, cms-dev, reconcile refusals | 7/7: sweep unconfigured 503; own reconcile anonymous 401, cross-site 403, bad id 422, another student's order `nothing_to_check`, wrong nonce 409 |
| Checkout page, local mock | 9/9: plan only sent; callback alone grants nothing; one reconcile at 15 s with the order id only; confirmed only after server verification; course in My Courses |
| Gitleaks, production audit | 0, 0 |
| Gate dry run | Pass; refuses deploy until production is D57 and 0025 is applied |

## Not done, because there is no valid TEST key (NOT VERIFIED)

- A real Razorpay TEST payment from browser to webhook to entitlement.
- Callback before webhook, delayed webhook and repeated webhook with Razorpay's own deliveries.
- Reconciliation of a real captured payment.
- Expiry and repurchase with a real payment.

The SQL suite covers the database side of each; none of it proves Razorpay's side.

After the keys are fixed:
1. `tools/d59/test_purchase.mjs` up to the checkout window, then pay with Razorpay's TEST netbanking or card.
2. `tools/d59/verify_test_purchase.py <users.json> <course> <plan>`. It checks amount, currency, student, plan, Razorpay order and payment, a single linked paid entitlement, one audit row, and PDF access for the buyer only.

## Release order

D54 → D56 (0023) → D57 (0024) → **D59 (backup, 0025, deploy)** → hero (PR #28). Each gate refuses until the one before is live.

```
WT=$P/d59 PY=$PY PGBIN=$P/tools/pgserver/bin bash backup_rehearse_0025.sh
SHA=928e82b46e4e4fc58c01e22d9870e462b1a4c779 WT=$P/d59 PY=$PY MANIFEST=<dir>/manifest.json bash 01_migrate_0025.sh --apply
RELEASE=D59 WT=$P/d59 PY=$PY bash deploy.sh --deploy       # type: DEPLOY D59 928e82b TO PRODUCTION
```

Rollback: promote the D57 deployment; then `db/rollback/0025_payment_reconcile.down.sql` and remove its ledger row. Orders and entitlements are untouched.

Production needs `RECONCILE_TOKEN` (48+ random characters) as a Pages secret and a GitHub secret, plus the GitHub variable `RECONCILE_URL`. Until then the sweep refuses and the scheduler warns.

## LIVE activation: separate, NO-GO today

`tools/d59-release/activate_live.sh` is read-only and changes nothing. Today it reports **NO-GO with 13 preconditions missing**:
- the real TEST purchase and webhook evidence;
- D59 in production;
- `RECONCILE_TOKEN` and `RECONCILE_URL`;
- the owner's typed attestations: merchant KYC, LIVE webhook, approved prices and policies, and a watched first low-value purchase with refund.

When it says GO, activation is its own one-line `wrangler.toml` change, reviewed, through CI and a guard asking for `ACTIVATE LIVE PAYMENTS <sha>`. Rollback: promote the previous deployment.

## Open

- Neon Auth `token`, sign-in and sign-up throttling under checkout load, unchanged.
- Refund and dispute handling: there is no refund webhook; a refund does not revoke access. This needs the client's policy first.
- Alerting on reconcile outcomes: logs only.
