# D48 GO/NO-GO, 2026-10-31

## Decision: NO-GO today

Release `a13a1d0` is ready as far as local checks can show, but its required production gates have not run.

| Blocker | Why it blocks | Who clears it |
|---|---|---|
| D47 not accepted through Cloudflare | Guard 1d refuses `--deploy` unless production is `2d9c6c9`. Identity and the effective `RAZORPAY_ALLOW_LIVE` are unconfirmed | Owner: `wrangler login` |
| Razorpay key mode unknown | Any deploy loads the stored keys | Owner: `rzp_key_check.py`, which never reveals the value |
| Guarded script not run on this release today | `02_deploy_d48.sh` uses Windows paths (`/d/...`, `.venv/Scripts`) and macOS releases are unsupported. Guards were not edited | Run on the Windows machine, or separately approve a path change |
| Typed deployment authorization | Required by the release process | Owner |

## Verified today, without production access

| Check | Result |
|---|---|
| Remote CI on exact SHA | `serverless-ci` success, run 40364724795 |
| Vitest / SQL / tooling at `a13a1d0` | 1015 / 418 / 71 passed |
| Migration 0021 tests | 11 of 11 passed. File digest `28294034e982746f` matches the prepared release evidence |
| Migration count | 20 files, as guard 1b expects |
| Patch gate | Diff vs tested `e436698` is only `wrangler.toml` (LIVE off) and two test files |
| Payment and auth paths vs D47 `2d9c6c9` | No differences in the paths compared |
| Browser, UI mock, 1366 / 820 / 375 px | 23 of 24 passed |

## Known issue to accept or fix

The Homepage tab's banner preview overflows sideways by 142 px on a 375 px phone. Saving still works. This is the single failed browser check. It is cosmetic and owner-only, and is fixed in PR #15. I recommend shipping D48 as tested, because changing the SHA would invalidate its patch gate.

## Still needed after deployment

| Check | Evidence that counts |
|---|---|
| Production 0021 and 20/20 ledger | Read-only `neon_prod.py plan`. Recorded as applied on 2026-10-26, not re-run today |
| Owner homepage editing and publication controls | Owner signs in on production; `/admin/` Homepage tab shows 5 slots |
| CMS authorization | Anonymous 401 on `/api/admin/homepage` (404 today because D47 lacks the route) |
| Content loading | `/api/home` returns 200 JSON |
| Student isolation | A real test student, if approved. Today this rests on cms-dev |
| Mobile | A real phone |
| Rollback target | Recorded by guard 5 before deployment |

The UI-mock run uses real page code with a fake API. It does not exercise Neon Auth, R2 or the Worker. The hosted path last passed on cms-dev on 2026-10-24 and 2026-10-26.
