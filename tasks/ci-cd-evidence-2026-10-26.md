# CI/CD evidence — security remediation, 2026-10-26

## What CI covers (and what it does not)

`serverless-ci` (required check `test` on `main`; every PR; pushes touching `serverless/**`): `npm ci` + vitest, SQL
tests on a throwaway PostgreSQL 18, tooling/branch-guard offline tests. **No deploy job, no environment, no secrets.**
It does **not** run: the Django suite (`tests/`, incl. the backup tests), `npm audit`, `pip-audit`, gitleaks, or
`wrangler pages functions build`. Those are run locally on the exact SHA and recorded below.

No workflow deploys production. Cloudflare Pages projects `finance-psu-guide` and `finance-psu-help` are Direct
Upload (Git provider "No"): merging cannot deploy. Production deploys only through the guarded operator scripts
(`02_deploy_d47.sh`, `02_deploy_d48.sh`) with a typed confirmation.

## Runs

| Change | SHA | Remote CI | Local checks on the same SHA | State |
|---|---|---|---|---|
| PR #6 dependency fixes + secret triage | head `71daeea` → `main` `7e20cb4` | 40331337094, 40331326915 (head); 40348325434 (`main`) success | npm audit 0; pip-audit 0; vitest 1008/1008; Django 559/559; functions build OK | merged |
| PR #7 operator pins + report | head `021aabc` → `main` `2782d9a` | 40350488713 (head); 40358833049 (`main`) success | pip-audit 0 (operator + reference); images 25/25; legal `.txt` byte-identical | merged |
| PR #8 `RAZORPAY_ALLOW_LIVE="false"` | `e183522` | 40359543925 (PR), 40359530687 (push) success | vitest 1015/1015; mutation: flag→"true" 1 failure, gate removed 7 failures | **open — merge blocked pending owner review** (auto-mode merge was refused) |
| PR #9 backup integrity | `7f73586` | 40364272697 (PR), 40364221605 (push) success (vitest/SQL/tooling only) | Django 575/575 (16 new); `rehearse_backup_job.sh` 7/7 on phase9-development | open |
| PR #10 legal template | `35c74a2` | running at the time of writing | regenerate + stamp: 3 pages + 3 fixtures byte-identical; vitest 1008/1008 | open |
| D47 live-off release | `2d9c6c9` (= `cebba2a` + PR #8 patch, patch-id `fc880b84`) | 40365147910 on `ci/d47-live-off-check` `b6074d2` (= `2d9c6c9` + the CI workflow file only; the D47 tree predates `serverless-ci.yml`) success | vitest 956/956; guard dry run all OK | prepared, **not deployed** |
| D48 live-off release | `a13a1d0` (= `b7b3862` + PR #8 patch) | 40364724795 success | vitest 1015/1015; guard dry run all OK, 1d PENDING (D47 first) | prepared, **not deployed** |

`main` is `2782d9a` and still carries `RAZORPAY_ALLOW_LIVE = "true"` until PR #8 is merged. The D47/D48 release
commits carry `"false"` independently of `main`; any other deploy from `main` before PR #8 would bind `"true"`.

## 2. Merges of 2026-10-26 22:55 IST (owner-approved, conditional)

| PR | Head | Exact-head CI | gitleaks `main..head` | Merge commit |
|---|---|---|---|---|
| #8 | `e183522` | 40359543925 (PR), 40359530687 (push) success | no leaks | `ebdee8f` |
| #9 | `7f73586` | 40364272697, 40364221605 success | no leaks | `7014588` |
| #10 | `35c74a2` | 40366330146, 40366320226 success | no leaks | `625e6d2` |
| #11 | `f278eb1` | 40366733422 success | no leaks | `9eceb40` |

`main` push runs: `ebdee8f` and `7014588` were cancelled by the workflow's `cancel-in-progress` concurrency when the next
merge landed (not failures); `625e6d2` (the last `serverless/` change) is the run of record — run 40368178950 **success**; `9eceb40` is docs-only
(path filter, no push run). **Finding:** `main` has no branch protection and no rulesets, so the required `test` check
is a convention, not enforced. Recommendation (owner): add a ruleset requiring `test` on `main`.
