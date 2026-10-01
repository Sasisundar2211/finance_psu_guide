# P3 local gate (2026-10-01) — Razorpay TEST MODE — PASS, LOCAL ONLY

Nothing applied to `phase9-development`, nothing deployed, no real Razorpay call (Orders API and
Checkout are stubbed locally), no live keys, production untouched. Hard stop before the dev apply of 0010.

| Check | Result | Log |
|---|---|---|
| vitest (full) | 568/568, exit 0 | logs/vitest.txt |
| vitest — payments only (checkout + webhook) | 55/55 | logs/vitest-payments.txt |
| SQL (full, local PG 18) | 198/198, exit 0 | logs/sql.txt |
| SQL — 0010 only | 24/24 (incl. up/down/up, refusal with data, lock interleaving, 5 parallel deliveries) | logs/sql-0010.txt |
| Branch guard offline / live (read-only) | 14/14 / OK `phase9-development` | logs/guard-*.txt |
| Build | exit 0; Razorpay CSP only on the two checkout pages | logs/build.txt |
| Browser: owner tabs 85, student 37, checkout 18 | 140/140 | logs/ui-*.txt |
| SQL mutation probes (0010) | amount check, duplicate branch, on-sale check, grant-on-conflict, lock+guard — caught; lock alone survives by design (guarded transition) | commit 252a967 |
| Worker break tests | W1 any signature, W2 payment.authorized, W3 status check, W4 browser amount, W5 no echo check — all caught | commit 9c6c967 |
| Static: body fields read by create-order | `targetType`, `planId` only | logs/static-checks.txt |
| Secrets | no live key / secret value in tracked files; gitleaks P3 commits + worktree: no leaks | logs/gitleaks-*.txt |

## Case results (SQL unless noted)
valid course capture → granted, one `payment` entitlement (180 d), visible in my_courses; valid mock capture →
mock entitlement, my_mock_tests, mock_start works; invalid signature → 400, no DB call (vitest);
payment.authorized / order.paid → 200 ignored, no DB call (vitest); captured event with authorized status → 400
(vitest); wrong amount / wrong currency → mismatch, nothing written; price change after order → old amount still
expected; duplicate delivery → duplicate, entitlement + audit byte-identical; conflicting payment id → anomaly row,
nothing changed; payment id reused on another order → anomaly; unknown / pending (no Razorpay id) order → nothing;
5 parallel deliveries → 1 granted + 4 duplicate; Razorpay failure → order failed, checkout never opens (vitest + UI).

## Flake fixed (pre-existing, not P3)
`test/jwt-cache.test.js` built the expected JWT twice; `exp` comes from the current second, so a tick between the
two calls failed the full run once. Each test now builds its token once.

## Secrets / config (names only)
Local `.dev.vars`: no RAZORPAY_* names (not needed locally: stubbed). Pages **production** environment: no secrets
(untouched). Pages **preview** secrets are set in the dashboard and are verified after deploy by behaviour
(create-order 503 PAYMENT_UNAVAILABLE / webhook 500 not_configured while missing).
