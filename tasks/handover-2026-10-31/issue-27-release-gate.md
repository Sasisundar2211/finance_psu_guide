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

## PR #28, interactive hero (D58 candidate): fixed and tested, not released

Fix commit `ce04a6e9bdd428a8e640f3d46225ed863e6f2130` on the PR branch, CI run 41675922417 success.

| Finding (2026-11-03) | Cause | Fix |
|---|---|---|
| 8 axe `landmark-unique` | The preview container was a region labelled by the open panel's heading, which already labelled that panel's region | The container is no longer a landmark; focus moves to the open, uniquely named panel |
| 6 geometry word breaks at 1366 px and wider | The new tile buttons' side padding and border removed 11.6 px from the text width | Side padding removed; the border is an inset shadow; words keep D55's width |
| Sample MCQ written by the platform (D34-1) | | Removed. Practice links to the client's published AAI model question sets |

| Check after the fix | Local mock | Hosted, cms-dev |
|---|---|---|
| Unit | 1088 | 1104 on the trial merge onto D57 |
| Routes x 7 widths, axe | 266/266 light, 266/266 dark | Not rerun hosted |
| Interactions: 4 previews x 8 width and theme combinations, axe with each open, keyboard, Escape, focus return, reduced motion, D34-1 content | 96/96 | 97/97, including a CSP-enforced check with no violation |
| Geometry with owner text | 39/39 | 39/39 |
| Owner CMS round trip: edit Highlight 1 in the real Homepage tab, see it in the tile, tile still opens, restore | | 5/5. Public reads are cached about 90 s in the Worker; the change appeared after 5 s and the restore after 10 s |

Hosted runs used a **trial** merge onto D57 (`trial/hero-on-d57`), which is not a release SHA. cms-dev was restored to D57 `c333c73` afterwards. axe is injected into the hosted page with Playwright's CSP bypass, because the real CSP refuses inline scripts.

**Integration base:** D57 once it is live in production. The release commit is made then, by merging PR #28 onto the production D57 commit; it merges without conflicts. It gets its own CI, preflight and acceptance. Not tested: real phones, screen readers by a person.

## Next production step: D54

Preflight on 2026-11-03 against production D55 `54da502e`: every gate passes with no order warning (`evidence/d55/d54-preflight.txt`). CI run 41495727007; scope is Worker session code only; ledger 21/0; LIVE off; 0 plans; 1098 unit tests; rollback target D55 `54da502e`. The auth diff is as reviewed: only a SHA-256 of the cookie is mapped to user and session for 10 minutes; session existence, expiry, the active-session rule and the nonce are still checked in the database on every request; upstream errors are never cached; cookie-less requests no longer spend the rate-limited call. DECISIONS.md still labels D54 "PROPOSED": deploying it is the owner's approval, to be recorded afterwards.

The deploy needs the owner's typed confirmation, which only the owner can give, in the owner's own terminal:

```
cd ~/Desktop/finance-psu-handover/tools/d55-release
P=$HOME/Desktop/finance-psu-handover; PY=$P/tools/venv/bin/python
RELEASE=D54 WT=$P/rel-d54 PY=$PY bash deploy.sh --deploy        # type: DEPLOY D54 ecf935f TO PRODUCTION
RELEASE=D54 SHA=ecf935f7b95df1e16615c7d107768b4e0d088005 EXPECT_ID=<id wrangler prints> ROLLBACK=54da502e-b736-48ef-8181-f66215fe1110 WT=$P/rel-d54 PY=$PY bash post_acceptance.sh
$PY prod_d54_sessions.py <test-student.json>   # two devices: displacement, sign-out revocation, forged cookie, wrong nonce
```

`prod_d54_sessions.py` uses only sign-in, claim, protected reads and sign-out over HTTP; it writes nothing to the database. It needs one ordinary verified **student** account the owner creates for testing, never the owner account, with its email and password in a JSON file kept outside every repository. A 429 at sign-in is reported as inconclusive, not as a pass or fail.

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
