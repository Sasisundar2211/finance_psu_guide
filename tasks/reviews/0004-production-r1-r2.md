# F1/F3 (migration 0004) — production recommendations R1 and R2, for review (S7)

Client directive 2026-09-28 item 7. **Nothing here is applied to production or to `phase9-development`.**
Background and the original findings S7/S8: `0004-cms-reader-access-review.md`. Requirement trace: D20 /
CL-12 (F1 wording), CL-13 UX (F3), guardrail "every protected endpoint authorizes server-side" (unchanged).

## Summary

| | What | Where | Applied? |
|---|---|---|---|
| **R1a** | Worker: run the superseded-nonce lookup only when the request carries a Neon Auth session cookie | `tasks/reviews/R1-worker-nonce-lookup.patch` (code + test) | **No** (patch only) |
| **R1b** | Cloudflare rate-limiting rule on `/api/admin/*` and `/api/assets/*` | production zone WAF (dashboard) | **No** (needs the production domain, 9I) |
| **R2** | Index on `app_private.superseded_nonces (superseded_at)` as a new migration **0005** | `serverless/db/proposed/0005_superseded_nonces_index.sql` (+ `.down.sql`) | **No** (not in `migrations/`) |

Recommended production order at 9I (each step separately approved): 0001 → 0002 → 0003 → **0004 unchanged** →
**0005** (R2) → deploy Worker code including **R1a** → enable **R1b** on the production zone.

Why 0005 instead of editing 0004: applied migrations are immutable (`neon_dev.py` refuses a changed file whose
digest is in the ledger) and dev already has 0004. A separate 0005 keeps dev and production on the same
migration history; production simply applies both.

## R1a — Worker patch (exact diff)

File: `serverless/lib/cms/neon-adapters.js`, inside `verify()` (the no-live-login branch):

```diff
-        let superseded = false;
-        try { superseded = (await call("cms_nonce_superseded", [nonce], { proof: false })) === true; } catch { /* 401 */ }
+        // R1: only a browser that still sends a Neon Auth session cookie (a displaced one keeps
+        // its revoked cookie) can be "displaced"; a cookie-less caller gets 401 with no DB call,
+        // so random-nonce requests cannot wake the database.
+        let superseded = false;
+        if (/(?:^|;\s*)__Secure-neon-auth\.session_token=/.test(request.headers.get("cookie") || "")) {
+          try { superseded = (await call("cms_nonce_superseded", [nonce], { proof: false })) === true; } catch { /* 401 */ }
+        }
```

Test added by the same patch (`test/cms-worker.test.js`): no cookie / unrelated cookie / look-alike cookie name
→ 401 and **zero** SQL calls; the existing tests now send a session cookie by default, so the F1 cases
(409 SESSION_CONFLICT for a displaced browser, 401 when the lookup fails) still pass.

Verification: new test fails without the code change (1 failed / 193 passed), passes with it (**194/194**);
patch reverted afterwards (worktree back to 193/193); `git apply --check` clean.

Security implications:
- **Access: unchanged.** Both outcomes of the lookup were already refusals (401 vs 409); R1a only removes a
  database round trip for requests that cannot be a displaced browser.
- **Cost/DoS: improved.** An anonymous script sending random `x-psu-session` UUIDs no longer causes a Neon query
  (which can wake the compute and burn Free-tier CU-hours). It still costs one Neon Auth `get-session` and one
  Worker invocation — R1b addresses volume.
- **Wording edge case:** a displaced browser whose cookie has already expired (Neon Auth `Max-Age` 7 days) or
  was cleared sees "Your session has ended" instead of "signed in on another device". Security-neutral.
- A forged cookie *name* only re-enables the old behaviour (one boolean lookup about a nonce the caller holds);
  it grants nothing.

Rollback: redeploy the previous commit to the same alias/branch (≈1 minute, rehearsed 2026-09-28,
`tasks/evidence/rehearsal-2026-09-28/`); no data involved.

## R1b — rate-limiting rule (production zone; exact settings)

Cloudflare dashboard → the production domain's zone → **Security → WAF → Rate limiting rules → Create rule**:

| Field | Value |
|---|---|
| Name | `psu-api-cms-rate-limit` |
| Expression | `(starts_with(http.request.uri.path, "/api/admin/") or starts_with(http.request.uri.path, "/api/assets/"))` |
| Characteristics | IP (Free plan) |
| Period | 10 seconds |
| Requests | **60** per period per IP |
| Action | Block, duration 10 seconds (Free plan) |

Notes for the decision: applies only to a zone (custom domain), **not** to `*.pages.dev` previews; students behind
one shared IP (campus Wi-Fi, carrier NAT) share the counter — 60/10 s leaves ample room for normal use (a library
view + one PDF open ≈ 3 requests) but should be checked against expected classroom use before launch; the Free
plan allows one such rule. The Free-plan limits above (one rule, 10 s period, 10 s block, IP only) are from
Cloudflare's plan documentation as understood at writing and were **not** checked in the dashboard — confirm them
when configuring. Rollback: disable or delete the rule (immediate). Not configured now (production
domain / DNS out of scope).

## R2 — migration 0005 (exact SQL)

`serverless/db/proposed/0005_superseded_nonces_index.sql`:

```sql
BEGIN;
DO $$
BEGIN
    IF to_regclass('app_private.superseded_nonces') IS NULL THEN
        RAISE EXCEPTION 'migration 0004 not found; apply it first';
    END IF;
END $$;
CREATE INDEX superseded_nonces_superseded_at_idx
    ON app_private.superseded_nonces (superseded_at);
COMMIT;
```

Measured on a throwaway PG 18.6 (`db/tests/test_proposed_0005.py`, 4 tests), steady state of 200 003 rows with 3
expired since the previous displacement (the trigger prunes on every displacement, inside the login's claim
transaction): the prune **touches 7 shared buffers instead of 1 277** (Seq Scan → index scan). Behaviour
unchanged (30-day retention, `cms_nonce_superseded` answers, `psu_worker` still cannot read the table);
refuses to run without 0004; a second run fails (index exists).

Lock note: `CREATE INDEX` holds a SHARE lock on the table for its duration, blocking only displacing logins'
trigger INSERT. The table is empty in production before launch and tiny in dev → milliseconds. If ever run
on a large live table, use `CREATE INDEX CONCURRENTLY` outside a transaction.

Security implications: none on access (no function, grant or policy changes; the index inherits the table's
privileges — none for API/Worker roles; RLS still on). Availability improves (bounded work inside the claim
transaction).

### Rollback procedure (R2)

`serverless/db/proposed/0005_superseded_nonces_index.down.sql` — one transaction; refuses when 0005 is absent;
drops only the index and 0005's ledger row. Effect: the prune goes back to a full scan; nothing else changes.
Rolling back 0004 itself also removes the index (`DROP TABLE`), and still works with 0005 applied (tested).

Procedure (same for dev and, later, production):
1. `neon_dev.py verify` (or the production equivalent at 9I) — confirm the branch name.
2. Take a backup/branch snapshot first (D26 procedure, `serverless/scripts/rehearse_restore.sh`).
3. Apply `0005_superseded_nonces_index.down.sql` as the migration owner over the direct (non-pooler) URL.
4. Verify: `SELECT to_regclass('app_private.superseded_nonces_superseded_at_idx')` → NULL; a displacing login still
   records its nonce.

## Tests at this review

- SQL (throwaway PG 18.6): **79/79** = 75 existing (0001–0004 + rollback) + 4 new for 0005.
- vitest: 193/193 on the committed tree; 194/194 with the R1a patch applied.

## Decisions requested

1. Approve R1a for the next Worker deploy (dev first, then production at 9I).
2. Approve R2 (move `proposed/0005…` into `migrations/`, apply to `phase9-development`, later production).
3. Approve R1b settings (threshold 60 / 10 s) for the production zone at 9I.
4. Record a DECISIONS.md entry (e.g. "D20 addendum: superseded-nonce record for wording only; 30-day retention;
   R1/R2") before any production application.
