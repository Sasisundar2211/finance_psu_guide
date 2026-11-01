# D51 + D52 GO/NO-GO, updated 2026-11-01 15:50 IST

**Decision: NO-GO today.** The engineering checks pass, but the client has not approved the design and neither step has been authorized. Migration 0022 has not been applied to production, and D51 has not been deployed.

| | |
|---|---|
| Candidate | `65778156f1c91007cade48f8debe8a8dbc3574d5`, draft PR #20, on D50 `e40859c` |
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

- **D50 code on 0022, now tested:** on `cms-dev` with the separate development database (same 20 migration digests as production, not production data): stages with and without saved hero text pass. Its regression found a tab race live since before D50, fixed in this candidate.
- **R2 not covered:** this backup is the database only. PDF bytes in R2 are not in it, and neither 0022 nor D51 touches them.
- **Owner text timing (F7):** measured with owner text saved: first visit shows the shipped wording 72 ms (desktop) to 304 ms (phone), layout shift at most 0.018; returning visits 0 ms. Crawlers that run no script see only the shipped wording.
- **Key handling:** backup keys are only in the login Keychain, not on disk, but on the same Mac as the dumps. Copy them to the owner's password manager.
- **Development database:** 0022 is applied to `phase9-development` only, and `cms-dev` runs this candidate.
- **Carried over:** I1 console error (owner dashboard setting), student entitlement and isolation on production, real email journeys, Google consent, production Content Manager writes.

## Release order once authorized

1. Fresh backup and rehearsal: `tools/d51/backup_rehearse_0022.sh`.
2. Gate 1: `tools/d51-release/01_migrate_0022.sh --apply`, typed `APPLY 1 TO <project>`.
3. Gate 2: `tools/d51-release/02_deploy_d51.sh --deploy`, typed `DEPLOY D51 6577815 TO PRODUCTION`.
4. Post-deploy acceptance. Rollback as above.

## Final candidate `6577815`

Supersedes the earlier figures above. A review of the previous commit found one regression, now fixed: with site data blocked, a visitor lost every owner homepage change.

Vitest 1067, SQL 427, tooling 71, Gitleaks exit 0. Hosted: hero 19 (including blocked site data), regression 54, reader 7, signed-in mobile 24, auth and security 36 + 3 manual, limiter pass. Mock 54, geometry 39. Fresh backup and rehearsal pass; gate 1 and gate 2 dry runs pass. The `--apply` and `--deploy` paths were not exercised on this candidate.

Hosted limiter and auth failures during this run were reproduced as throttling after sign-in bursts and passed after a cool-down. Hero runs lost twice to this machine's connection (`ERR_INTERNET_DISCONNECTED`) were rerun; the suites now log such retries.
