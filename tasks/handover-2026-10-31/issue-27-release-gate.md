# Issue #27 release gate, 2026-11-02

**Nothing here is deployed.** Production is D53: Pages `7ff2ac44`, source `1799308`, ledger 21/0, `RAZORPAY_ALLOW_LIVE="false"`, 0 price plans. Each release needs the owner's own typed confirmation, which the scripts ask for.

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

After each: `RELEASE=<release> SHA=<first 7> WT=<worktree> PY=$PY bash post_acceptance.sh`, then the owner steps it prints.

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
| Session revocation | 6/6 | On D56 code |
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
