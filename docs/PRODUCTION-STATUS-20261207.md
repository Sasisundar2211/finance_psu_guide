# Production status, operations and recovery: 7 December 2026 (D92)

This record supersedes [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md), which is kept as history. No secret value appears here: each secret is named only with where it is stored. Day-to-day owner instructions are in [OWNER-GUIDE.md](OWNER-GUIDE.md).

## 1. Live production record (read back 7 Dec 2026)

| Item | Value |
|---|---|
| Domain | https://financepsuguide.com (admin `/admin/`) |
| Pages project | `finance-psu-guide`, branch `main` |
| Live deployment | **D92 `8ab1ff49-e599-4073-a23b-34b4fc46aecf`**, source `81569ef5342f14e8d790b12dc50d9ee0debbe80b` (PR #81, merged to `main` as `6d63425`) |
| Database | Neon project `tiny-mode-61261264`, endpoint `ep-odd-hill-azmr9yq0`, branch `production` |
| Migration ledger | **35 applied, 0 pending** (last: `0038_paid_lock_items_analytics.sql`) |
| Payments | Razorpay **LIVE** (`RAZORPAY_ALLOW_LIVE = "true"`); access is granted only from the verified `payment.captured` webhook (raw-body HMAC-SHA256) or the server-side reconcile read, via `cms_payment_captured` |
| Paywall | Paid-only lock on Study Resources, Previous Papers, Model Question Sets, Mock Tests, Courses and Bundles; a price always beats a Free parent or a Public / Signed-in tier (D88, D91, D92) |
| Security headers | Strict CSP (`script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`; only the checkout pages frame Razorpay Checkout) |
| Reader | D70 protected PDF reader: one authorised in-memory fetch per open, no download or print control, no permanent PDF URL |
| Sessions | D20 single active session (newest login wins; a stale session is refused server-side) |

**Not in production:** D93 CSS polish (PR #82, merged to `main` as `2a5ced0`), which needs a normal Pages deploy; and the D73 hero polish branch, which was never shipped. **Open for the client:** a subject or chapter purchase does not open that chapter's Practice MCQs (D92-9). **Owner action:** single-item purchases cannot be revoked from Admin (see OWNER-GUIDE "Known gap").

## 2. Architecture map

```
Browser ── Cloudflare DNS / CDN / WAF / TLS (domain at Spaceship, nameservers → Cloudflare)
   │
   ├── Cloudflare Pages: static site (serverless/public)
   └── Pages Functions /api/*: the only secret-bearing code
         ├── Neon PostgreSQL 18: role psu_worker runs named app_private SECURITY DEFINER functions only (RLS on)
         ├── Neon Auth: e-mail/password + Google; same-origin /api/auth/* proxy; e-mail via Brevo SMTP
         ├── Cloudflare R2 (private bucket): PDF bytes, served only after an entitlement check
         └── Razorpay: create-order (server-priced, integer price_paise) · webhook /api/razorpay/webhook
GitHub Actions
   ├── serverless-ci: Vitest + SQL tests on every push / PR
   ├── payment-reconcile: scheduled every 15 min, calls /api/razorpay/reconcile (catches missed webhooks)
   └── neon-backup, r2-content-backup: MANUAL trigger only (schedules are commented out)
```

There is no server, VM, SSH host, Redis or queue to administer.

## 3. Where each secret lives (names only)

| Secret / setting | Stored in | Rotate together with |
|---|---|---|
| `NEON_WORKER_DATABASE_URL` (psu_worker connection) | Cloudflare Pages → production secrets | The Neon `psu_worker` password |
| `NEON_AUTH_BASE_URL` | Cloudflare Pages (configuration) | Not a secret |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Cloudflare Pages secrets | Razorpay Dashboard → API keys |
| `RAZORPAY_WEBHOOK_SECRET` | Cloudflare Pages secret | Razorpay Dashboard → Webhooks (the same value in both places) |
| `RAZORPAY_ALLOW_LIVE` | `wrangler.toml` | Keep `"true"` |
| `RECONCILE_TOKEN` | Cloudflare Pages secret **and** GitHub Actions secret | Both at once, or the reconcile job fails |
| `RECONCILE_URL` | GitHub Actions variable | Not a secret |
| `D32_KEY_SECRET`, `D32_DEVICE_SECRET` | Cloudflare Pages secrets | — |
| Brevo SMTP key | Neon Auth e-mail provider settings (Brevo console) | — |
| Google OAuth client secret | Google Cloud console + Neon Auth provider settings | — |
| Neon owner password | Neon console only (used by operators for migrations) | — |
| Backup encryption passphrase | macOS Keychain on the operator machine; GitHub environment `production-backup` | Keep old passphrases while old backups are kept |

## 4. Backup and rollback

**Application rollback (seconds, no data change):**
1. Cloudflare dashboard → Pages → `finance-psu-guide` → Deployments.
2. Open **`103d0b12-b375-4b10-b999-07cb5a78a81c`** (D91, source `d500a6a`).
3. Choose **Rollback to this deployment**.
4. **Keep migration 0038 applied.** The D91 app runs on it, and the paywall stays closed.
5. LIVE payments stay on.
6. Afterwards, check that `https://financepsuguide.com` serves the D91 build and that `/api/admin/analytics` still answers 401 without a session.

The deployments before that are `dac4b437` (D90, `cb86c4e`), `2254fba5` (D89, `7a8886a`) and `ea556a9b` (D88, `cac6e1f`). They exist, but only the first hop (`103d0b12` with 0038 kept) was rehearsed against ledger 35. Check any deeper hop before using it.

**Database rollback:** `serverless/db/rollback/0038_paid_lock_items_analytics.down.sql` restores the six functions' earlier bodies and grants byte-for-byte. It was rehearsed on a restored copy of production on 7 Dec 2026:
- the rehearsal removed 0 access pairs;
- after it ran, the database was byte-identical to its pre-0038 state;
- running it a second time is idempotent.

It is destructive to the D92 rules, so run it only with explicit approval and a fresh backup.

**Backups:** before 0038, an encrypted full dump of production was taken and verified on 7 Dec 2026 at 17:28 IST:
- read-only session;
- 51 tables, 1,136 rows;
- AES-256-CBC with PBKDF2;
- restored to a local PostgreSQL 18, and every table was digest-identical to production.

The manifest and encrypted dump are kept on the operator machine under `PSU-backups/d92-0038-20261207T172758/`, with the key in the macOS Keychain. The `neon-backup` and `r2-content-backup` workflows run on manual trigger only. Until the client enables schedules with client-owned credentials, run both monthly and rehearse a restore. A production restore is destructive and is never implied by permission to back up or roll back code.

**Deploy-root hygiene:** `wrangler pages deploy public` uploads every file in `serverless/public`, including files Git ignores. Before any deploy, make sure `ls -a serverless/public` shows no `.swarm`, `.claude-flow` or `ruvector.db`.

## 5. Verification summary (7 Dec 2026)

| Check | Result |
|---|---|
| `node scripts/build-pages.mjs --check` | pages up to date |
| Vitest (`npm test`, main `6d63425`) | **1,651 passed** (57 files) |
| SQL tests (`python -m unittest discover -s db/tests`, local PostgreSQL 18) | **591 passed** |
| Headless Chrome D92 flow (UI mock) | 51/51 |
| Chrome role suites with axe WCAG 2.2 AA (`psu.theme`, light and dark) | student 80/80, owner 104/104, 0 violations |
| Post-deploy probe on `8ab1ff49` (read-only) | **0 failures**: analytics 401 + no-store; anonymous PDF reads of priced files refused with no bytes; no priced mock test listed as Free; checkout and admin writes refuse without a session; checkout CSP frames only Razorpay |
| Production ledger (read-only session) | 35 applied, 0 pending |
| CI on PR #81 | serverless-ci green |

Still unverified, as recorded in the 2026-11-14 package §10/§11: physical Android/iPhone and screen-reader journeys; scale/load targets; the open signed-in acceptance rows.
