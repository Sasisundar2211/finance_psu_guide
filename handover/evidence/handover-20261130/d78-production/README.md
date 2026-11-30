# D78 production evidence: 30 November 2026

| Item | Value |
|---|---|
| Production now | **D78** `a3bf6d0b-05c5-4063-91fb-0d46b55a68fb` @ `983d17ab8d9b83740e77305f78dd8762d952bf57` |
| Under it | **D77** `76539d39-6a89-42cf-9bee-8dc5e5f326a3` @ `92e851c8d2926bb967c4d1de14096b2dbbfe228a` |
| Rollback chain | `76539d39` (D77) → `5d87e7c0` (D76) → `767cb625` (D75) → `1556e2cc` (LIVE on D74) → `c57264d2` (D74, **LIVE off**). All answer 200. Every target except the last keeps LIVE on. |
| Change | CSS only, plus the `home-mobile.css` version stamp in `index.html`. No server, database or payment change. |
| Database | No migration. The guard's read-only ledger read before the deploy gave **28 applied / 0 pending**, unchanged from D76/D77. |
| Razorpay | LIVE on (`RAZORPAY_ALLOW_LIVE = "true"`). The guard and the post-deploy probe both confirm the `rzp_live_` key (value not read). |
| Who deployed | The owner, with the guarded `tools/d78-release/deploy.sh --deploy` (typed confirmation `DEPLOY D78 983d17a TO PRODUCTION`), 30 Nov 2026 21:25–21:26 IST. The owner then deleted the production credentials link. |
| Pull request | #63, merged into `main` (16:04Z). The `d78` worktree has been removed. |

## What D78 fixes

| Fault on D77 | Who saw it | Fix (DECISIONS.md D78-1…3) |
|---|---|---|
| Log out, and for the owner also Admin and the theme toggle, sat outside the header bar. The owner's pages scrolled sideways by about 30 px at 1440 px. | Signed in, 1440 px and wider | The compact signed-in link sizing of 1200–1399 px now also applies from 1400 px, because the container stops at 76rem. |
| The menu button wrapped below the brand, making the bar 110 px tall. | Everyone, 320–359 px | Slightly smaller brand mark, gap and text below 360 px. |
| The homepage hero text started 24 px left of the brand line. | 1240 px and wider | The hero's two middle columns now add up to the header's content width (36.5rem + 36.5rem). |

## Files

**Readback**
- `01-deployments-rollback.txt`: read-only. Production deployment list (`a3bf6d0b` at `983d17a` on top), reachability of `a3bf6d0b` and every rollback target (all 200), and the custom domain serving the new stylesheet stamp `396140b88f8d`.

**Deploy (`d78/`)**
- `deploy-console.txt`: the guard's gates as the owner ran them:
  - CI run 46442990139 green;
  - exactly one commit on `92e851c`;
  - scope (CSS only, one grid line, one stamp);
  - ledger 28/0;
  - rollback target `76539d39`;
  - LIVE secrets present;
  - vitest 1297;
  - CSPs, build, typed confirmation.
- `deploy.txt`: wrangler output (deployment `a3bf6d0b`).
- `post-deploy-probe.txt`: **32 PASS, 0 failures**:
  - LIVE probe: checkout configured (`rzp_live_`, 401 signed out), forged webhook 400, reconcile 401, verify-payment 401, checkout `no-store`, homepage 200;
  - D76–D78 files byte-identical to `983d17a` on `a3bf6d0b` and on financepsuguide.com;
  - `/api/announcements` `no-store`, other public JSON caching unchanged;
  - mock import 401 without a session;
  - Subject → Chapter mock list;
  - reader without print or download.
- `rollback-target-D78.txt`: `76539d39` recorded as production before the deploy.
- `vitest-D78.txt`: 1297/1297.
- `dry-run-deploy.txt`: the dry run before the owner's run, every gate OK.

**Browser layout audit (`pre-release/`)**

The checks come from `tools/d78-release/signed_in_audit.mjs`. Each page is checked for:
- no sideways scroll;
- the header on one row, inside the bar, with nothing overlapping (desktop), or the menu button on the brand's row (drawer);
- header, body and footer sharing one edge, and the hero text on the brand's line;
- card rows with equal heights;
- axe WCAG 2.2 AA.

| File | Code | Where | Scope | Result |
|---|---|---|---|---|
| `audit-baseline-D77.txt` | D77 | Local mock | Signed out, student and owner; light | **51 of 250 failing**, all in the shared header |
| `audit-local-after-D78.txt` (+ `.json`) | D78 | Local mock | Signed out 216, student 216, owner 168; 12 widths 320–1920 (including 1200 and 1240); light and dark | **600 / 600 pass** |
| `audit-test-signed-out-D78.txt` | D78 | TEST alias `d66-header.finance-psu-d59-test.pages.dev` (`0ec4092c`) | Signed out | **192 / 192 pass** |

- `sql-d78.txt` (511 tests OK) and `scripts-d78.txt` (73 tests OK).
- `screenshots/`: signed out, student and owner at 390 and 1920 px after the fix, plus the 320 px dashboard.

## Signed-in verification on production
- **Owner attestation, 30 Nov 2026, after the deploy:** the owner signed in to https://financepsuguide.com as the owner and as a student, at 1440 px and at phone widths. Log out, Admin and the theme toggle sit inside the header bar, with no sideways scroll. This was reported by the owner; there are no screenshots in this folder.
- **Earlier checks:** the same layout passed 600/600 on the local mock (signed out, student, owner) and 192/192 signed out on TEST. The production files are byte-identical to the audited commit `983d17a` (probe above).
