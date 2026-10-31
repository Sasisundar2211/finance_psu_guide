# D48 GO/NO-GO, 2026-10-31

**Superseded: D48 was deployed on 2026-10-31 as `08d33704`. Results are in report 4.**

## Decision: NO-GO until the owner authorizes. All guards pass, last run 2026-10-31 14:33 IST.

| Blocker | Cleared by |
|---|---|
| Approved release platform | macOS copy validated: three changed lines, no guard removed (`evidence/d48-guard-negative-controls.txt`). Running it is the owner's authorization |
| Typed confirmation | Owner types it in the terminal |

Razorpay key mode is not a D48 blocker: guard 1c shows D48 changes no payment file, LIVE is refused, and production has 0 price plans. It stays open for payment acceptance. The owner reports a TEST pair returning HTTP 200, but that doesn't show which key production stores, and production checkout answered 503 on 2026-10-31.

Vitest counts 1015 on a fresh export of `a13a1d0` and 1016 after a build. The extra test scans the generated `static/js/config.js`; test-name comparison shows no other difference.

## Guarded dry run, 2026-10-31: every guard passes, nothing deployed

| Guard | Result |
|---|---|
| 0 Remote CI on exact SHA | Success, run 40364724795 |
| 1 Clean worktree; patch gate vs tested `e436698` | OK |
| 1b Production ledger through the release's own `neon_prod.py` | Applied 20, pending 0 |
| 1c No payment, auth or session change | OK, only the reviewed live-off patch |
| 1d Release order | OK, production is D47 `2d9c6c9` |
| 2 `wrangler.toml` production section | OK, flag false |
| 3 Secret names | OK, values never read |
| 3b Price plans | 0 |
| 4 Install, 1015 tests, production build, CSP and output checks | OK |
| 5 Rollback target | `1d9091b5` |

**Adaptation.** The reviewed script assumes Windows. The run used a copy with exactly three changes, in `evidence/mac-adaptations.txt`: the Python path, macOS `wc -l` padding, and the import path in `prod_plans_count.py`. No guard was removed, and the typed confirmation is untouched. `docs/NEW_DEVICE_SETUP.md` marks macOS releases as unsupported, so using this copy for the real deployment needs the owner's explicit approval.

## Other checks today

Vitest 1015, SQL 418, tooling 71 at `a13a1d0`. Migration 0021 digest `28294034e982` matches in production. Payment and auth paths are unchanged from D47. Browser against the UI mock at three widths: 23 of 24.

## Known issue to accept or fix

The Homepage tab's banner preview overflows sideways by 142 px on a 375 px phone. Saving still works. This is the single failed browser check. It is cosmetic and owner-only, and is fixed in PR #15. I recommend shipping D48 as tested, because changing the SHA would invalidate its patch gate.

## Still needed after deployment

| Check | Evidence that counts |
|---|---|
| Owner homepage editing and publication controls | Owner signs in on production; `/admin/` Homepage tab shows 5 slots |
| CMS authorization | Anonymous 401 on `/api/admin/homepage` (404 today because D47 lacks the route) |
| Content loading | `/api/home` returns 200 JSON |
| Student isolation | A real test student, if approved. Today this rests on cms-dev |
| Mobile | A real phone |
| Rollback target | Recorded by guard 5 before deployment |

The UI-mock run uses real page code with a fake API. It does not exercise Neon Auth, R2 or the Worker. The hosted path last passed on cms-dev on 2026-10-24 and 2026-10-26.
