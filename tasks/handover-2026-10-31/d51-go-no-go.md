# D51 + D52 GO/NO-GO, 2026-10-31

**Decision: NO-GO today.** The engineering checks pass, but the client has not approved the design and neither step has been authorized. Migration 0022 has not been applied to production, and D51 has not been deployed.

| | |
|---|---|
| Candidate | `88dab5ed053ad99b9e96386aaf14f4d1ab097139`, draft PR #20, on D50 `e40859c` |
| Production now | D50, `9e1150e1`; ledger 20 applied, 1 pending (0022); `RAZORPAY_ALLOW_LIVE` "false" |
| Migration | `0022_homepage_hero_text.sql`, digest `98272025fdb4`; rollback digest `41c490c7cdac` |
| Rollback | Pages `9e1150e1`, then `db/rollback/0022_homepage_hero_text.down.sql` if the column must go. That discards any saved owner hero text |

## Blocking

| # | Condition | Owner |
|---|---|---|
| 1 | Client approves the hero and the premium look | Client |
| 2 | Separate authorization to apply 0022 | Owner |
| 3 | Separate authorization to deploy D51 | Owner |
| 4 | Fresh backup and rehearsal within 6 hours before applying (today's manifest expires; `neon_prod.py` refuses a stale one) | Run at release |

## Evidence

| Check | Result |
|---|---|
| Rebase onto exact D50 | PASS; D50 is an ancestor, only `DECISIONS.md` and `site.css` needed conflict resolution |
| Independent review of PR #15 and #18 work | 1 blocker and 8 lower findings. F1 to F5 and F9 fixed. F6 (dark mode only) partly fixed, rest recorded as a precondition for enabling dark. F7 open for the client. F8 partly fixed |
| Real production backup | PASS: 47 tables, read-only session, AES-256 encrypted outside the repo, wrong passphrase refused |
| Restore rehearsal | PASS: all 47 tables match production by row count and content digest |
| 0022 up, down, up on the restored copy | PASS: up changes only `cms.homepage_slots`; down returns every table digest and the public homepage output to the restored state; re-apply works; second rollback refused |
| Manifest | PASS, accepted by `neon_prod.py`'s own check |
| Gitleaks, exit code checked | PASS, exit 0 on staged files and on `e40859c..HEAD` |
| CI `serverless-ci` | PASS, runs 41225737028 and 41225704623 |
| Vitest / SQL / tooling | PASS, 1059 / 427 / 71 |
| Production dependency audit | PASS, 0. Dev dependencies 8, unchanged from D48 |
| Hosted hero on `cms-dev` | PASS, 16: owner edit reaches the public page, markup stays text, student and anonymous writes refused, restore works, one `h1`, axe 0 |
| Hosted regression | PASS, 54 |
| Hosted reader on real R2 documents | PASS, 7 |
| Hosted signed-in pages, student and owner, 375 and 768 px touch | PASS, 24 |
| Hosted auth and security suite | PASS 36, MANUAL 3 |
| Hosted sign-in limiter | PASS |
| Hero geometry, 13 widths, 3 text cases | PASS, 39 |
| Mock regression, 17 pages at 4 widths | PASS, 53 |
| Guarded dry run | PASS with 0022 PENDING; `--deploy` refuses until 0022 is applied; wrong commit refused |

## Design check

Reference: the approved banner artwork, measured. No separate client palette document was available, so "client-approved colours" is unverified beyond that artwork.

- **Navy, blue and surface:** match the artwork (RGB distance 4 to 11).
- **Heading gold:** darker than the artwork's lettering, deliberately, for text contrast. The button and accent gold `#f2b01e` is brighter than the banner lettering (distance 65) and was already the site's accent.
- **Composition:** same logo block, two-line heading, tag line, four highlights, book photograph and waves. On phones the photograph sits below the buttons.
- **Differences the client should judge:** Poppins instead of the artwork's lettering, waves redrawn by hand, photograph cropped from the banner.

## Also open

- **Not tested:** D50 code running against 0022 on a hosted stack, the state production is in between the migration and the deploy. Reviewed by reading the code only.
- **R2 not covered:** this backup is the database only. PDF bytes in R2 are not in it, and neither 0022 nor D51 touches them.
- **Owner text timing (F7):** edited hero text replaces the shipped wording after `/api/home` returns, so visitors briefly see the original and crawlers that run no script see only the original.
- **Key handling:** the backup passphrase is in `~/.psu-backup-keys`, on the same Mac as the backup. Move it to the owner's password manager and keep the dump off this machine.
- **Development database:** 0022 is applied to `phase9-development` only, and `cms-dev` runs this candidate.
- **Carried over:** I1 console error (owner dashboard setting), student entitlement and isolation on production, real email journeys, Google consent, production Content Manager writes.

## Release order once authorized

1. Fresh backup and rehearsal: `tools/d51/backup_rehearse_0022.sh`.
2. `neon_prod.py --production migrate --backup-manifest <manifest.json>`, typed confirmation.
3. `tools/d51-release/02_deploy_d51.sh --deploy`, typed `DEPLOY D51 88dab5e TO PRODUCTION`.
4. Post-deploy acceptance. Rollback as above.
