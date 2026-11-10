# D59 guarded candidate — 2026-11-07

Requirements: D59 (amends D11.1), REQ-PAY-01/02; D20/D31 session authorization; D60/D61 preservation.

Accepted production source: `93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830`.
Verified Cloudflare deployment: `59b06198-ec10-4f55-9614-2d7cce1516a1`; LIVE binding is `false`.
Candidate branch: `integration/d59-release-20261107`; use `git rev-parse HEAD` for its exact SHA.
Only the four D59 commits were cherry-picked. The old D59 branch also reverted homepage files; those reversions are excluded.
Homepage, D60 CSS, D61 directory/auth changes, Neon Auth/Data API authentication, dependencies and wrangler configuration are unchanged. No D62/0026 is included.

## Changes and checks

- Original D59 order-error diagnostics, authenticated own-order reconciliation and bearer-protected scheduled sweep.
- Conditional timestamp upsert makes concurrent student claims exclusive for 30 seconds; SQL contention regression and 51-order cap test.
- Provider/settlement failures return 503 from a sweep while preserving other successful settlements; the existing scheduler fails on non-200.
- Explicit signed-out handler regression. Existing raw webhook signature, captured event+status, amount/currency, duplicate/anomaly, student ownership, cancellation/failure, session and free-course tests remain in the full suites.
- Refund events are acknowledged/ignored by the existing webhook. Automatic refund execution or entitlement revocation is not implemented; this release adds neither.
- 458 SQL tests, 1,129 JS tests and 71 tooling tests passed; production dependency audit zero vulnerabilities. Build and generated-page consistency passed. Two new negative release-control tests passed.
- Secret scans of the four integrated commits and payment library/database source passed. A broad directory scan followed the ignored node_modules symlink and reported dependency fixture findings; it is not counted as a passing gate. Final candidate diff must pass the separate secret scan before commit.

## Backup and rehearsal

Fresh backup: `/Users/taylor/PSU-backups/d55-0025-20261107T230225/manifest.json`.
Encrypted digest: `ed171a221ab2b9a3db9b670b66f79fe5114d0052a91191b7adbc7fa168ca1e77`.
47 tables / 428 rows restored with identical counts/content digests. Only the Neon-specific pg_session_jwt extension was excluded and replaced with the established local auth stubs.
0025 up/down/up succeeded on the isolated restored copy: no existing table data changed; new check table empty; catalogue unchanged. A second rollback correctly refused. Copy and plaintext were destroyed. Production was read only throughout.
The manifest expires six hours after creation; rerun the pinned `backup_rehearse_0025.sh` when needed.
0025 SHA256 prefix: `1e4a03dbd92d`; rollback: `f0dbd1bb2028`. No production migration applied.

## Real Razorpay TEST evidence — BLOCKED

The earlier Worker log records `razorpay_order_create=failed reason=refused http_status=401 razorpay_code=BAD_REQUEST_ERROR`.
This locates failure at Razorpay API authentication, before checkout capture or webhook delivery. The exact cause (mismatched, revoked, mistyped or wrong-account pair) cannot be distinguished from this log. Local Neon configuration contains no Razorpay pair, and Cloudflare secret values cannot be read back. Presence of secret names is not proof of valid credentials. No fresh authenticated provider probe or successful real TEST payment is claimed.
Production currently lacks RECONCILE_TOKEN. No production secrets have been changed.

Owner secure setup (use the agreed non-production environment only):

1. In Razorpay Dashboard select **Test mode**, then Account & Settings → API Keys. Obtain the matching active TEST key ID and secret from the same merchant account. If the secret is unavailable, follow the provider's regeneration process and update both together. Do not paste either into chat, Git, shell arguments or logs.
2. In Cloudflare Pages → the agreed TEST project/environment → Settings → Variables and Secrets, enter encrypted `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Keep plain `RAZORPAY_ALLOW_LIVE=false`. Avoid changing production or shared preview bindings without checking the environment owner.
3. In Razorpay **Test mode** configure webhook `https://<agreed-test-host>/api/razorpay/webhook`, event `payment.captured`. Generate a separate webhook secret; store the same value in that TEST environment as encrypted `RAZORPAY_WEBHOOK_SECRET`. API secret and webhook secret are separate values.
4. Configure encrypted `RECONCILE_TOKEN` (48+ random characters), mirrored to the scheduler secret only when its target deployment is agreed. Set repository variable RECONCILE_URL to that host's `/api/razorpay/reconcile`. Do not point the scheduled job at production before release authorization.
5. Redeploy only the approved TEST environment through its existing guard. Validate the key pair by a server-side authenticated API read that reports status only. Then drive actual Checkout with the provider's TEST payment method; verify captured payment, exact amount/course/student, authentic webhook delivery and exactly one entitlement in the TEST database.
6. Run the existing owner evidence tools in `tools/d59/` against the agreed environment: `test_purchase.mjs`, `verify_test_purchase.py`, `hosted_reconcile.py`. Inspect their parameters/target guards before running: they create TEST fixtures and must never target production by accident. Preserve provider-derived evidence for ordinary, delayed and repeated webhook delivery and reconciliation without webhook delivery. Browser callback alone must grant nothing.

Provider documentation: https://razorpay.com/docs/api/authentication/ and https://github.com/razorpay/markdown-docs/blob/master/webhooks/validate-test.md .

## Check-only owner command

```sh
cd /private/tmp/finance-psu-d59-release
/Users/taylor/Desktop/finance-psu-handover/tools/venv/bin/python tasks/d59-release-20261107/preflight.py \
  --candidate "$(git rev-parse HEAD)" \
  --evidence /path/to/fresh-real-test-evidence \
  --backup-manifest /Users/taylor/PSU-backups/d55-0025-20261107T230225/manifest.json
```

This script cannot deploy or migrate. It refuses absent TEST evidence, unsuccessful/missing exact-SHA CI, stale backup, changed production or out-of-scope files. Text logs alone do not establish provenance: operator must review provider records and freshness. Existing external deployment/migration scripts still pin the OLD SHA/digest and must not be used unchanged or bypassed.

NO-GO for production until real TEST evidence, CI and release review pass. Only then prepare/review the exact-SHA deployment guard and get separate owner authorization for migration and deployment. The guarded migration tool's typed phrase is `APPLY 1 TO tiny-mode-61261264`; do not execute it now. No valid production deploy command/typed approval is issued while required evidence is missing.
Rollback target is the accepted deployment/source above. Migration rollback removes only reconciliation functions and timestamps, preserving orders/payments/entitlements; the ledger must be reconciled by approved tooling. App rollback must precede removing functions used by the candidate. Never enable LIVE as part of D59.

## Re-pinned 2026-11-10 (release/d59-on-4690e34-20261110)

- Baseline is now the accepted production `4690e34aeccc0808ca0f75854011fc49cc165619` / `fef98a5d-2cd2-460a-8ee5-64273de2cc64` (also the rollback target).
- Evidence gate now requires the genuine Razorpay TEST evidence actually produced on `finance-psu-d59-test` (`evidence/handover-20261110/d59-test-genuine-20261110`): card, netbanking and wallet purchases verified, duplicate replay, failed payment, reconcile token checks and 4/4 forged-signature refusals.
- Callback-before-webhook and webhook-after-reconcile ordering were not reproduced against the provider; they rest on the automated JS/SQL suites only.
- If the premium homepage `1830d2e` is released first, re-pin `BASE`/`ROLLBACK` to that release and use `release/d59-on-1830d2e-20261110`.
