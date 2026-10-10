# Safe-mode production release (D38-13) — 2026-10-10 — PASS

| | |
|---|---|
| Production SHA | `b13e91d810272da38f068e43e1812c44ac8cbd36` (gate PASS 30/30: `../final-gate-safe-mode-2026-10-10/`) |
| Deployment | `eea5caa1` (https://eea5caa1.finance-psu-guide.pages.dev → financepsuguide.com), 2026-10-10 21:23:13 IST |
| Rollback target | `e53f4249` (RC6.2 `a4fa24d`) — `logs/02-production-deployments-before.txt` |
| Tag | `finance-psu-production-rc7` |

| Step | Log | Result |
|---|---|---|
| 00 release worktree | `00-setup.txt` | `D:/financepsuguide-safe-mode-deploy` at `b13e91d`, clean |
| 01 encrypted backup + restore + copy rehearsal | `01-backup-rehearsal.txt` | PASS — `…20261010T211851-pre-0017-0018.dump.enc` (sha256 `ef9571780832…`), wrong passphrase refused, 40 tables identical after restore, 0017+0018 rehearsed on the copy |
| snapshot | `02-before-counts.txt` | 40 tables |
| plan | `03-plan.txt` | applied 15, pending 2 (0017, 0018) |
| migrate | `04-migrate.txt` | 0017 + 0018 applied, ledger 17/17, Data API cache refreshed |
| verify | `05-post-migration-verification.txt` | PASS — schema/functions/policies/grants = reference; 3 collection RPCs not executable by `authenticated`; 40 pre-existing tables unchanged, 6 new empty |
| deploy (dry run, then typed confirmation) | `06-deploy-dry-run.txt`, `07-deploy.txt` | `eea5caa1`; collection off; Razorpay/SMS secrets absent; 859/859 vitest in the release build |
| public smoke | `09-public-smoke.txt` | 43/43 PASS |
| browser (375 px) | — | `/`, `/courses/`, `/admin/`, `/dashboard/` no horizontal scroll; only console errors = Cloudflare Web Analytics beacon blocked by CSP (pre-existing, owner action) |
| signed-in (operator) | `10-signed-in-operator.md` | PASS (student + owner, D38-13 database refusal end to end) |
| final row diff | `08-…`, `11-…`, `12-counts-diff.txt` | PASS — analytics/review/feedback tables 0 → 0; only sign-in housekeeping rows changed |
| cache/freshness | `13-cache-freshness.txt` | PASS — admin APIs `private, no-store`; no code change |

Operator commands used: see git history of this file (procedure) and `tooling/`.

## Not part of this release (must not be presented as complete)
Visitor analytics collection, demographics/reviews/feedback collection (privacy approval pending), Release B insights
(D39), Razorpay hosted/live acceptance, 4k–5k workload proof.
