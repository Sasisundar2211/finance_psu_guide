# Incident response, rollback and recovery objectives (draft for approval), 2026-09-29

Directive §5 asks for a practical incident-response and rollback procedure, and for recovery-time (RTO) and data-loss (RPO) objectives for the client to approve.
- **Everything here is a proposal.** The numbers become objectives only after the client approves them. They are written for the D30 reality: no routine server administration, and the client owns every account.
- No system is crash-proof. This document describes what is detected, who acts, and how fast recovery can be. It does not promise zero failures.

## 1. Proposed objectives

| Failure | Proposed RTO (service back) | Proposed RPO (data that may be lost) | Basis |
|---|---|---|---|
| Bad application deploy (Pages / Worker code) | **15 min** | 0 (code only; the database is untouched) | Redeploying a previous deployment takes about 1 minute (cms-dev deploys to the alias in about 30–60 s). The rest is noticing and deciding. |
| Bad database migration | **60 min** | 0 when the rollback script is used; otherwise up to the last verified backup | Every migration since 0004 ships a tested rollback script, rehearsed on a restored copy (`rehearse_restore.sh` steps 6–7). |
| Database corruption or accidental deletion | **4 h** | **24 h** with the nightly job (D26), or less with Neon point-in-time restore (§4) | Nightly encrypted dump in R2; restore rehearsed (21 tables digest-identical). Neon's own restore window depends on the plan (verify at 9I). |
| Neon or Neon Auth outage (provider side) | Provider's RTO; the site **fails closed** (errors, never open access) | 0 | The new 10 s timeouts turn a stall into a clear error instead of a hung page. |
| Cloudflare outage | Provider's RTO | 0 | No alternative host (D18). |
| Quota exhaustion (Workers Free 100k/day, Error 1027) | Until 05:30 IST reset, or minutes after upgrading to Workers Paid | 0 | Capacity plan: 5,000 concurrent readers exhaust Free in about 1–2 h. |
| Leaked secret | **1 h** to rotate | — | §3.4 |

## 1A. Proposed objective vs demonstrated capability

The §1 numbers are **targets**. This table records what has actually been shown, where, and what is still missing before a target can be called demonstrated. A target is "demonstrated" only when it is met **in the production environment or a production-equivalent staging**, by a timed rehearsal with recorded evidence.

| Failure | Proposed RTO / RPO | Demonstrated so far (evidence) | Environment | Missing before it counts |
|---|---|---|---|---|
| Bad deploy | 15 min / 0 | Redeploying a known commit to the cms-dev alias takes about 30–60 s. Deployments are kept; earlier S1 rollback on cms-dev (`tasks/evidence/cms-dev-2026-09-28-jpx/`) | Dev preview only | A timed **production** rollback via the dashboard "Rollback": detect → decide → roll back → verify, with timestamps. That needs a production Pages project, and at least one alert (below) so "detect" is not manual |
| Bad migration | 60 min / 0 | 0004 and 0005 down → up rehearsed on restored copies of dev (`rehearse_restore.sh` steps 6–7; `tasks/evidence/r2-2026-09-29/`). 0007 rollback tested on throwaway PG 18 (SQL suite 94/94) | Dev copies, throwaway DBs | Each production migration's rollback rehearsed on a **restored copy of production data** before it is applied, with timings. Record that migration and rollback per release |
| Database restore | 4 h / 24 h | Dump → encrypt → restore → digest-verify: 21 tables identical (`rehearse_restore.sh`). The backup-job pipeline was rehearsed with a stub upload (`tasks/evidence/backup-job-2026-09-29/`) | Dev branch to local PG 18 | (a) The real nightly job running in the client's GitHub with real R2 upload. (b) A **timed restore of a production backup** into a new Neon branch or project, with the app repointed and smoke-tested. (c) The Neon point-in-time restore window confirmed on the production plan (it may shrink the RPO) |
| Provider stall (Neon / Neon Auth) | Fail closed within 10 s | 10 s timeouts with fail-closed tests (`2ec3edd`, vitest 234/234; hosted E1–E9 36/0 on cms-dev `77ce7d6c`) | Unit + dev preview | Behaviour under real provider slowness is **not** observed. A staging fault injection (point the staging Worker at a non-responding endpoint) is needed to confirm the student-visible error and recovery |
| Quota exhaustion | Reset 05:30 IST or upgrade | Model only (`capacity-plan-5000.md` §2) | None | An alert at about 80 % of the daily quota, and the upgrade path confirmed in the client's account |
| Leaked secret | 1 h rotation | Not rehearsed | None | One timed rotation of each production secret class in staging (worker DB password, R2 token, device and key secrets) |

**How the missing evidence is produced** (all at 9I or later, in client-owned accounts, after approval):
1. **Alerts first:** Cloudflare Notifications (Workers usage, 5xx error rate if the plan offers it, Pages deploy failure), Neon usage and billing e-mails, and GitHub workflow-failure e-mails. Each alert is proven with a test trigger, and the time it takes to arrive is recorded. "Detect" in the RTO is measured from these, not assumed.
2. **Migration rollback verification per release:**
   1. Take a verified backup of production.
   2. Restore it into a disposable Neon branch.
   3. Apply the migration there, run its rollback, and re-apply it.
   4. Run the SQL and E-suites.
   5. Only then apply the migration to production.
   Timings and outputs go into `tasks/evidence/<release>/`.
3. **Production restore rehearsal** before launch, then monthly (D26):
   1. Take the latest real encrypted backup.
   2. Restore it into a new Neon branch.
   3. Verify row counts and a sample entitlement or attempt query.
   4. Repoint a **staging** deployment at it, and smoke-test.
   5. Record start and end times.

   The measured duration becomes the demonstrated RTO. The backup age at the time becomes the demonstrated RPO.
4. **Deploy-rollback rehearsal** on the production Pages project, before public launch: deploy the release, then roll back to the previous deployment and forward again, with timings.

Until a row's "Missing" column is empty, the status of that objective is **proposed, not demonstrated**. The release checklist records it that way.

## 2. Detection

**Today:** only manual checks (`usage_day.py`, `e2e_live.py`, Cloudflare and Neon dashboards). **No alerts are configured.** That is a release-gate item that needs the client's accounts.

To set up at 9I, in client-owned accounts, all free:
1. Cloudflare Notifications:
   - Workers usage approaching the daily limit;
   - Pages deployment failed;
   - HTTP 5xx error-rate alert, if the zone's plan offers it (verify at 9I).
2. Neon: consumption and usage e-mails; billing alerts once on Launch.
3. GitHub: failure e-mails for the D26 backup workflows (GitHub's default for the workflow owner).
4. An external uptime check on `/` and `/api/catalog`. **This needs client approval: it is a new service.**

## 3. Procedures

### 3.1 Bad deploy
1. Confirm: `/`, the login page, `/api/catalog`, and a login with a test account.
2. Roll back: Cloudflare dashboard → Workers & Pages → project → Deployments → the previous good production deployment → **Rollback**. With the CLI: redeploy the previous release commit.
3. Verify with the same checks, plus the E-list.
4. Record the times, the cause and the follow-up fix.

### 3.2 Bad migration
1. Stop deploys.
2. Take a verified backup **first** (the `rehearse_restore.sh` pattern).
3. Run `db/rollback/NNNN_*.down.sql` as the migration owner. Each rollback refuses to run twice and removes only its own ledger row.
4. Redeploy the matching app version (§3.1). Verify.

### 3.3 Restore from backup
1. Choose the latest good `backups/postgres/…dump.enc`.
2. Restore into a **new** Neon branch or project, never over live data. `entrypoint.sh restore` refuses a non-empty target.
3. Verify row counts and a sample entitlement or attempt query (D26).
4. Repoint the Worker secrets and the Data API URL, then redeploy.
5. Anything written after the dump is lost (the RPO). Tell affected students.

### 3.4 Leaked secret
Rotate in the owning account, update the Pages or GitHub secret, and redeploy. Order:
1. database worker role password;
2. R2 tokens;
3. Razorpay webhook secret (when built);
4. backup AES passphrase: keep the old one while old backups exist;
5. `D32_KEY_SECRET` (when built): rotating it resets all throttle counters.

Then check the logs for use of the old secret.

### 3.5 Provider outage
- No failover: a single provider each (D18/D31). The site fails closed.
- Notify students through the client's usual channel, and follow the provider's status page.
- Mock attempts: answers the server acknowledged are kept, and D21 keeps unacknowledged ones in the browser. **The mock engine is not built yet**, so this must be re-verified when it is.

### 3.6 Quota exhaustion (Error 1027)
- On Free: wait for the 05:30 IST reset, or the client upgrades to Workers Paid (D27 cost decision).
- Check `usage_day.py` for abnormal sources and consider the P-1 zone rule.

## 4. Open before approval
1. The production Neon plan's **point-in-time restore window**. The RPO improves from 24 h to minutes if it is included.
2. Alerts (§2) configured in the client's accounts.
3. A production rollback rehearsal once production exists. So far it has been rehearsed on cms-dev only.
4. Mock engine and payments added to §3.3 and §3.5 when built: webhook replays after a restore are safe because processing is idempotent (REQ-PAY-02); attempt data follows D28.
