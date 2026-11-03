# Issue #27 release gate, 2026-11-02

**D55 is deployed and accepted (2026-11-03).** Production is Pages `54da502e-b736-48ef-8181-f66215fe1110`, source `69b49f7f8d4410966628282b5cab3620522419cb`, ledger 21/0, `RAZORPAY_ALLOW_LIVE="false"`, 0 price plans. D54, D56 and D57 are not deployed. Each release needs the owner's own typed confirmation, which the scripts ask for.

## D55 acceptance, corrected

The first run reported 49 PASS, 1 FAIL. That failure was in the verifier, not the release:

| Defect | Fix | Negative control after the fix |
|---|---|---|
| wrangler lists only the first 7 characters of the source commit, and the check compared them with the full 40 | Compare the 7-character form; the Cloudflare API's full `commit_hash` must equal the full SHA exactly | A wrong full SHA fails |
| Rollback target was still D51 `e8fb7cc1`, so "a new deployment is current" only proved production was not D51 | Each release names its own rollback target (D55: D53 `7ff2ac44`) and expected deployment ID | Current deployment named as the rollback target fails; wrong expected ID fails; an unlisted rollback fails |
| The rollback comparison used `!=` on a full ID against an 8-character prefix | Prefix comparison in both directions | Found by the control above, then fixed |
| D55 acceptance carried free-AAI expectations | D55 now asserts the absence of D56: no free call to action, no `freeForRegistered` field | |

**Provenance, independent of Cloudflare's label:** site.css, ux.js, reader.js, learn.js, home-content.js, favicon.svg, favicon.ico, and the `/` and `/courses/` pages are byte-identical to git at `69b49f7`. HTML is compared only after reversing Cloudflare's zone **Email Address Obfuscation**, which rewrites the footer `mailto:` link and adds `/cdn-cgi/.../email-decode.min.js`. A page with any other change still fails. This zone setting predates D55.

**Result:** base verifier 51 PASS, 0 FAIL; release checks 19 PASS, 0 FAIL. Evidence: `evidence/d55/`.

Not covered: axe and the interaction checks were not repeated on production. They ran locally and on cms-dev against the same files.

## PR #28, interactive hero: not ready to integrate

| Check | Result |
|---|---|
| Unit | 1088 pass |
| Routes x widths, both themes | 266/266 light, 266/266 dark |
| Interactions, 8 width and theme combinations | 56 PASS, 8 FAIL: axe `landmark-unique` on `#hero-feature-preview` whenever a preview is open |
| Hero geometry with owner text | 33 PASS, 6 FAIL: at 1366 px and wider the shipped words break mid-word ("Comprehensiv-e", "Exam-Focused"). Tiles are 108 px wide against D55's 119 px. Screenshots in `evidence/d55/` |
| Keyboard, Escape, focus restore, answers announced, reduced motion | Pass |
| Merge onto D56 `c89aa40` and D57 `c333c73` | Clean, no conflicts |
| **Policy** | The Practice panel contains a sample MCQ written by the platform. D34-1 says the platform never invents exam content. It is labelled "not an official exam question", but it still needs the client's decision, or client-supplied text |

It needs a fix for both FAILs and the client's decision on the sample question, then a rerun of these checks. After that it ships as its own release after D57, so no approved SHA changes. Nothing in D54, D56 or D57 implements hero previews, so there is no duplicate.

## Next production step: D54

Dry run on 2026-11-03 against production D55: every gate passes with no order warning. Ledger 21/0, LIVE off, 0 plans, 1098 unit tests. Rollback target: D55 `54da502e`. D54 changes authentication, so it needs the owner's decision as well as the typed confirmation.

```
cd ~/Desktop/finance-psu-handover/tools/d55-release
P=$HOME/Desktop/finance-psu-handover; PY=$P/tools/venv/bin/python
RELEASE=D54 WT=$P/rel-d54 PY=$PY bash deploy.sh --deploy        # type: DEPLOY D54 ecf935f TO PRODUCTION
RELEASE=D54 SHA=ecf935f7b95df1e16615c7d107768b4e0d088005 EXPECT_ID=<id wrangler prints> ROLLBACK=54da502e-b736-48ef-8181-f66215fe1110 WT=$P/rel-d54 PY=$PY bash post_acceptance.sh
```

Then the owner steps: sign in on two devices, confirm the first is displaced and shows the session-conflict page; sign out, confirm the old tab loses access.

## Releases, in order

The order is enforced: each script refuses unless production is exactly the release before it.

| # | Release | Full SHA | CI run | Changes | Database |
|---|---|---|---|---|---|
| 1 | D55 palette and hero | `69b49f7f8d4410966628282b5cab3620522419cb` | 41492100122 | Static files only | None |
| 2 | D54 session mapping | `ecf935f7b95df1e16615c7d107768b4e0d088005` | 41495727007 | Worker session code | None |
| 3 | D56 free AAI | `c89aa40f92a2869df42e4c9b65d1aa4b6db6854e` | 41495478240 | Entitlement, UI | 0023 |
| 4 | D57 phone directory | `c333c73bc31345150672a79d1a2900c3a5510f62` | 41496969198 | Owner directory | 0024 |

D54 goes before D56 because free access adds signed-in traffic to the limit D54 reduces. **D54 touches authentication, so the owner decides whether it ships.** D56 cannot skip it without rebuilding the chain.

## Free AAI scope

The course "AAI Finance Course Bundle": 28 chapters, 28 `MCQ_PDF` files, of which 26 are published and readable and 2 stay unreadable as drafts. 0 mocks and 0 practice questions exist. It is the only course in production, so the "other courses stay paid" behaviour was tested only on development.

## Commands

From `~/Desktop/finance-psu-handover/tools/d55-release`, with `P=$HOME/Desktop/finance-psu-handover` and `PY=$P/tools/venv/bin/python`:

```
RELEASE=D55 WT=$P/d55 PY=$PY bash deploy.sh --deploy
RELEASE=D54 WT=$P/rel-d54 PY=$PY bash deploy.sh --deploy

# D56: backup under 6 hours old, then migrate, then deploy
WT=$P/rel-d56 PY=$PY PGBIN=$P/tools/pgserver/bin bash backup_rehearse_0023.sh     # prints the backup dir
SHA=c89aa40f92a2869df42e4c9b65d1aa4b6db6854e WT=$P/rel-d56 PY=$PY MANIFEST=<backup dir>/manifest.json bash 01_migrate_0023.sh --apply
RELEASE=D56 WT=$P/rel-d56 PY=$PY bash deploy.sh --deploy

# D57: the same pattern. Its rehearsal can only run once 0023 is live.
WT=$P/d56 PY=$PY PGBIN=$P/tools/pgserver/bin bash backup_rehearse_0024.sh
SHA=c333c73bc31345150672a79d1a2900c3a5510f62 WT=$P/d56 PY=$PY MANIFEST=<backup dir>/manifest.json bash 01_migrate_0024.sh --apply
RELEASE=D57 WT=$P/d56 PY=$PY bash deploy.sh --deploy
```

After each: `RELEASE=<release> SHA=<full 40> EXPECT_ID=<new deployment id> ROLLBACK=<previous deployment id> WT=<worktree> PY=$PY bash post_acceptance.sh`, then the owner steps it prints.

## Migrating before deploying

0023 goes first. The old app ignores the new catalogue field, while the reverse order would advertise free access that does not exist yet. Between the two steps, students already have access, which is safe.

## Rollback

| Release | Application | Database |
|---|---|---|
| D55 | Promote `7ff2ac44` | None |
| D54 | Promote the D55 deployment | None |
| D56 | Promote the D54 deployment | `db/rollback/0023_free_course_access.down.sql`, then remove its ledger row. Tested on the restored copy |
| D57 | Promote the D56 deployment | `db/rollback/0024_owner_phone_directory.down.sql`, then remove its ledger row |

deploy.sh prints the exact rollback deployment ID before it deploys. Roll the application back first, then the database. Rolling back D56 ends free access and removes the `free-registered` rows.

## Evidence

| Check | Result | Limit |
|---|---|---|
| Unit | 1099 on D57 | |
| SQL, tooling | 447, 71 | Run locally on the D57 code before its last deploy to cms-dev |
| Gates dry run | D55 clean; D54, D56, D57 pass except the order and ledger checks, which correctly refuse until their turn | `01_migrate_*` not dry-run to the end, for the same reason |
| Accessibility | 266/266 in each theme | Local mock, D55 build. D56 and D57 pages rechecked by hosted flow only |
| Free AAI hosted | 22/22 | cms-dev. Revocation set directly in the database, not through the owner page |
| Browser flow | Sign-in, My Courses, reader, anonymous 401, 19 checks | cms-dev |
| Session revocation | 7/7 | On D56 code |
| Directory hosted | Owner 200, no full number, anonymous 401 | The hosted student request had no session header, so its 401 is not owner-check proof; the SQL test is |
| Restore rehearsal 0023 | 47 tables identical, 5 of 5 granted | Manifest expires after 6 hours: take a fresh one |
| Load | 930 requests, 5/10/20 readers, 2 auth 429s, reader p95 532-769 ms | One Mac, development. **Not capacity evidence** |

## Known limits

- **Phone OTP does not work and is not in these releases.** Needed: MSG91 account, DLT entity, sender and template, Neon Auth's phone plugin turned on, consent wording, and real phones.
- **Neon Auth limits are reduced, not solved.** D54 covers `get-session`. `token`, sign-in and sign-up still return 429; sign-up tripped at about 4-9 in a burst, which matters for a launch-day rush. D54's cache also means rotating Neon Auth's signing secret can take up to 10 minutes per isolate to reach a remembered cookie.
- **Scale launch stays blocked** until a distributed test meets approved targets ([load test](d53-load-test.md)).
- **Owner analytics:** "With course access" will count every registered account once D56 is live.
- **Review, accepted Low items:** rolling back 0023 and re-applying it undoes a revocation made in between; an order created before the flag and paid later relabels the row as `payment`.
- **Hero:** the photograph keeps its original gold curve. Button labels are not owner-editable; the nine text places are.
- **Open from D53:** zone cache check in the Cloudflare dashboard; anonymous traffic can exhaust the Neon Auth limit until D54 ships.
