# Handover acceptance report — 2026-10-25

Consolidates today's work on top of `tasks/handover-gate-matrix-2026-10-24.md` (gate rows not mentioned here are
unchanged from that file). Development and rehearsal evidence is never counted as production acceptance.

## 1. Git and CI

| Item | Value |
|---|---|
| Production (unchanged today) | financepsuguide.com → Pages `137d252e` = `37146d6`; Neon ledger 18 applied, 0020 pending (read-only, 09:02 UTC) |
| `main` | `f84bf29` (fast-forward from `b13e91d`, 09:01 UTC) = PR #1 head, the exact tested commit |
| PR #1 "Release candidate: D46 (0020) + D47 SEO + D48 CMS (0021) on production 37146d6" | merged. Pre-merge checks: `37146d6` ancestor of head ✔; migrations 0019→0020→0021 ✔; head SHA = tested SHA ✔; checks green on that SHA (push run 40175419478, PR run 40175763887) ✔; gitleaks on the 105-file diff: no leaks ✔; no client documents or new personal data in the diff ✔; no deploy trigger (only test-only `serverless-ci` runs on push to `main`; Cloudflare Pages "Git Provider: No") ✔ |
| CI on `main` after merge | `serverless-ci` run 40178930209 on `f84bf29`: success |
| PR #2 "Show/Hide control on password fields (C51)" | open for review, branch `feat/show-password` `ef07600`; local vitest 1008/1008 |
| Evidence branch `evidence/production-0020-2026-10-17` | `2dc5c0a` pushed (0020 refresh, §7 of its README) |
| Local release-candidate suites (`f84bf29`) | vitest 1003/1003 · SQL 418/418 (fresh PostgreSQL 18) · tooling 71/71 · Django reference 559/559 — all exit 0 |
| Repository settings gap | `main` has no branch protection or ruleset; recommend requiring the `test` check and PRs before handover (owner setting) |

## 2. Source-document traceability (G02)

The client package (transcript, invoice, workflow, 34-gate spec) was read in full and is kept outside the repository.
`tasks/client-traceability-matrix-2026-10-25.md` maps **C01–C92** (numbered by engineering; the sources carry no numbers)
to REQ/D IDs, implementation, evidence and gates: PASS 3 · FAIL 3 · NOT VERIFIED 78 · NOT IMPLEMENTED 4 · NOT APPLICABLE 4.
G02 stays **NOT VERIFIED** until the client confirms the list and signs it. Seven client decisions are listed there
(Previous Papers access/price, scrolling bar, owner in counts, capacity figure, phone-number consent, chatbot scope; the
print question is already settled by D43).

## 3. Release readiness

| Release | Code | Readiness | Blocker |
|---|---|---|---|
| **D46 / migration 0020** | `23b661c` (release worktree, 0020 only); same bytes on `main` | Prepared 2026-10-25: read-only ledger (pending exactly 0020), 191-function drift none, fresh encrypted backup + verified restore (46/46 tables), forward + rollback rehearsal on the PROD copy (owner 0/26 → 26/26; 8 non-owners + anonymous unchanged; 5 bodies changed only), owner identity = 1 verified member, manifest accepted by `check_backup`, SQL 407/407 on the release commit. Command in the 0020 evidence README §7 | Owner's typed `APPLY 1 TO <project>`; manifest valid until ≈20:34 IST 2026-10-25, then rerun the backup script |
| **0021 (D48 homepage)** | `main` | DEV-evidenced (G22) | Only after 0020 is applied and verified in PROD; separate backup + rehearsal + APPLY |
| **D47 SEO** | `main` (`e77cbc2`) | cms-dev passed; PROD still FAIL (sitemap/favicon 404, no canonical) | Separate deploy approval; D47 secret-name gate |
| **D48 + CMS fixes** (`ba33278` Public resources unlisted — defect in PROD; `01e1823` auth 5xx/429 logout) | `main` | DEV hosted CRUD 30/30 | Deploy approval; needs 0021 first |
| **C51 Show/Hide** | PR #2 | Tested, not merged | Review + merge, then any website deploy |
| **Razorpay LIVE** | — | Not authorized | TEST keys, TEST E2E, prices, refund §2 wording, LIVE webhook |

The gate forbids combining D46 + D47 + LIVE checkout in one release (G32); the order stays 0020 → verify → 0021/website.

## 4. Backup readiness (G30, C29)

- Operator path works: fresh encrypted backup with verified restore, 2026-10-25.
- Automated path **FAIL**: the D26 Neon (nightly) and R2 (weekly) jobs have never run.
- Done today: GitHub environment `production-backup` created, limited to `main`, no reviewer gate (so the nightly run is not
  blocked), **no secrets**. Owner checklist: `tasks/backup-automation-setup-2026-10-25.md` (read-only `psu_backup` role SQL,
  two scoped R2 tokens, 13 secret names, passphrase escrow).
- After the owner installs the secrets: manual run → restore + digest comparison → R2 object hash check → enable both
  schedules → confirm one real scheduled run each.

## 5. Gate changes since 2026-10-24

| Gate | 2026-10-24 | 2026-10-25 | Why |
|---|---|---|---|
| G02 | NOT VERIFIED (no sources) | NOT VERIFIED (matrix complete, unsigned) | C01–C92 mapped; client signature pending |
| G04 | NOT VERIFIED | NOT VERIFIED | Rehearsal refreshed; not applied |
| G30 | PARTIAL | NOT VERIFIED (backup automation FAIL; restore rehearsed; load test not run) | §4 |
| G31 | PARTIAL (no PR) | **PASS** for the release candidate | PR #1 checks green on the exact head, merged by fast-forward, clean worktrees, branches pushed |
| G20/G28 | NOT VERIFIED / PARTIAL | unchanged; C51 built (PR #2) | — |

## 6. Production blockers and client approvals still required

1. Typed APPLY for 0020 (then 0021 as its own release).
2. Deploy approvals: D47; D48 + CMS fixes (+ PR #2 if merged).
3. Backup credentials installed by the owner (§4).
4. Razorpay TEST keys → TEST E2E; LIVE only after prices, refund §2 wording and webhook config.
5. Refund policy §2 wording (G15 FAIL).
6. Client decisions in the traceability matrix §E; client signature on C01–C92 (G02).
7. Client content: Previous Papers, study materials, mock tests; owner publishes AAI Topics 29/30.
8. Privacy wording for analytics/phone (G27); MSG91/DLT if phone OTP is wanted (G21).
9. Supervised owner walkthrough (G33); account/credential ownership acknowledgement (G34).
10. Owner settings: Cloudflare Web Analytics auto-injection off (CSP block); `main` branch protection.

**Verdict: not certifiable for handover today.** No production change was made on 2026-10-25.

## 7. Update 2026-10-25 late evening — D46 accepted in production; 0021 prepared (not applied)

**D46 / migration 0020: ACCEPTED in production.** Owner ran the typed APPLY at 23:13 IST from the 0020-only release
worktree (`23b661c`) with a fresh verified backup. Read-only verification: ledger 19 (row = reviewed sha256
`9bd3fc58…`), owner 26/26 published PDFs and 0/2 drafts, 8 non-owner users and anonymous unchanged (0), 401 without a
valid session, no function drift against 0001..0020, row counts unchanged except the ledger. Owner browser acceptance
(owner signed in personally): 9/9 PASS. Evidence: branch `evidence/production-0020-2026-10-17` §7.1–§8 (`22f5a56`).
Gate G04 moves to PASS for D46. Pages deployment unchanged (`137d252e`).

**D48 / migration 0021: prepared, NOT applied.** Separate release worktree (`f84bf29`, pending exactly 0021) and
separate evidence branch `evidence/production-0021-2026-10-25`. APPLY needs its own typed confirmation; the D48
website deploy is a further separate authorization.

### Outstanding issues register (recorded, not acted on; no client content altered)

| # | Issue | Owner of the action | Status |
|---|---|---|---|
| I1 | Cloudflare Web Analytics automatic injection (account-level site for financepsuguide.com) is still on; the site's CSP blocks the beacon, producing console errors on every page (30 in the owner walkthrough) and no analytics | Client/owner — Cloudflare dashboard → Web Analytics → disable automatic setup | Open |
| I2 | Topic 28 PDF cover reads "AAI Manager Finance" while the website describes the AAI Junior Executive (Finance) material. The PDF is client content and is served unchanged | Client — confirm the wording or supply a corrected PDF (then owner republishes via CMS) | Open — client content approval |
| I3 | PR #2 (show/hide password, C51), PR #3 (this traceability + acceptance pack), PR #4 (CI on every PR, prerequisite for a required check) await review/merge decisions; `main` has no branch protection | Owner (repository admin) | Open |
| I4 | Production backup automation never ran: `production-backup` environment exists without secrets; the operator backup path is proven (three verified encrypted backups today) but scheduled backups + restore test are unverified | Owner installs credentials (`tasks/backup-automation-setup-2026-10-25.md`), then manual run + restore + schedule | Open (G30/C29 FAIL) |
| I5 | Commercial pricing (0 price plans in production) and refund policy §2 wording are pending; Razorpay key mode unverified, so no price plan should be created before TEST verification | Client (prices, refund wording); owner (TEST keys) | Open (G15 FAIL; payments not live) |
