# Razorpay activation — release coordination (2026-10-20). NO production change made.

Production: Pages `137d252e` (`37146d6`), ledger 18 applied + `0020` pending, **0 price plans**. No secret value was read,
printed, logged or committed; only secret NAMES (wrangler) and public key-id PREFIX classes are reported.

## 1. Production secrets (names only)

`D32_DEVICE_SECRET D32_KEY_SECRET NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET`
(the three Razorpay names were added 2026-10-20 13:01–13:12 IST, outside engineering). The running deployment does
not load them (secrets bind at deploy time): create-order → 503, webhook → 500 `not_configured`. The NEXT production
deploy of any commit (D47 included) loads them; with 0 plans nothing is purchasable. `wrangler.toml` [vars] already
has `RAZORPAY_ALLOW_LIVE = "true"`, so `razorpayConfig` accepts a `rzp_live_` key in production.

## 2. cms-dev TEST-mode diagnosis (create-order → 503)

| Evidence | Finding |
|---|---|
| `lib/checkout.js` request code | unchanged since `9c6c967` (2026-10-01); `95f6a01` only added verify-payment. The orders that worked on 2026-10-02/03 used the same request. Not a code regression. |
| Preview `[env.preview.vars]` | no `RAZORPAY_ALLOW_LIVE` → `razorpayConfig` returns a config only for a `rzp_test_` key id. An order row IS created, so the Preview key id is TEST-format and both key names are set. |
| Order timeline (dev, read-only) | 2026-10-02: 6 created + 2 verified (+3 failed in negative tests); 10-03: 2 verified; **no attempt between 10-03 and 10-20**; 10-20: every attempt `failed`, no Razorpay id. |
| Timing (`logs/01`, run `84df6a`) | 503 in 0.62–0.66 s; order created→failed in 0.09–0.13 s → Razorpay ANSWERED immediately with a non-2xx (not the 10 s timeout, not a network hang). |

Conclusion: Razorpay refuses the Preview TEST key pair — almost certainly HTTP 401 (key regenerated or revoked in the
Razorpay TEST dashboard, or `RAZORPAY_KEY_SECRET` not the secret of that key id). The Worker deliberately logs no
provider status, so the exact code is confirmed by `tooling/rzp_key_check.py --expect test` (owner-run, hidden prompts,
read-only `GET /v1/orders?count=1`). Fix: fresh TEST key → Preview secrets → redeploy cms-dev.

## 3. Payment lifecycle results

| Level | Result |
|---|---|
| vitest checkout + webhook (`logs/03`) | 74/74 — server price, raw-body HMAC, forged/missing signature, replay/duplicate, wrong amount/currency, non-captured events, DB outage → 503 retry |
| SQL 0010/0011/0013/reader access (`logs/04`) | 63/63 — row lock, parallel deliveries grant once, conflicting payment, failed/pending grant nothing, course + mock entitlement, renewal, repurchase after revoke, expired/unpaid denial |
| Full vitest in the D47 production dry run | 950/950 |
| cms-dev hosted (`logs/02`) | server price 49900 INR despite tampered 1/USD; forged webhook 400; forged checkout signature false; **Razorpay order creation fails** → capture, failed payment, hosted duplicate delivery and entitlement issuance NOT run (blocked on TEST keys) |

## 4. Key-mode validation method (no value ever leaves the owner's machine except to Razorpay)

1. Owner: `python tooling/rzp_key_check.py --expect live` with the pair installed in production → must print `LIVE` and `PASS … HTTP 200`.
   Same with `--expect test` for the Preview pair.
2. After the next production deploy (backend, no secret): anonymous `POST /api/checkout/create-order` with a valid
   body must return 401 (config loaded) instead of 503; a forged webhook must return 400 `invalid_signature` instead of 500.
3. On the first controlled order (owner-authorized): the create-order response's public `keyId` prefix must be `rzp_live_`.
