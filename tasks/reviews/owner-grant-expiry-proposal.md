# Temporary development owner grants: automatic expiry + independent cleanup (N6 proposal)

Why: on 2026-09-28 a session interruption left a temporary owner grant live ~3.5 h longer than intended
(`tasks/evidence/cms-dev-2026-09-28-jpx/`). Revocation depended on the operator finishing the run. **Proposal
only — not applied anywhere.**

## Design: three layers, each independent of the others

| Layer | What | Depends on a person or a job? |
|---|---|---|
| **1. Expiry inside authorization** | `cms.owners.expires_at`; `app_private.cms_actor()` — the one owner check behind every CMS owner function — ignores expired rows | **No.** At the expiry instant every owner call returns 403, even if nobody does anything |
| **2. Hygiene sweep** | `app_private.cms_prune_expired_owners()` deletes expired rows and writes an audit row (`owner_grant_expired`, who granted it, when, expiry) | Runs automatically at the start of every `neon_dev.py` command (proposal below); layer 1 already made the row harmless |
| **3. Operator tooling** | `grant-owner` requires `--hours` (1–24, default refused), prints the exact expiry; `verify` lists every live grant with time left; standing (no-expiry) grants only with `--standing` **and** a recorded client decision | Makes the safe path the default |

Standing owner (the client after handover, D30): `expires_at = NULL`, created only by an explicit, recorded
decision — unchanged behaviour.

## Exact database change (proposed migration 0006)

Files: `serverless/db/proposed/0006_owner_grant_expiry.sql`, `…/0006_owner_grant_expiry.down.sql` (not in
`migrations/`, so `neon_dev.py migrate` cannot apply them).

- `ALTER TABLE cms.owners ADD COLUMN expires_at timestamptz` + CHECK `expires_at IS NULL OR expires_at > granted_at`.
- `cms.audit` target CHECK widened with `'owner'` (for the expiry audit row).
- `cms_actor`: 0003 body with one added condition
  `AND (o.expires_at IS NULL OR o.expires_at > now())`; `CREATE OR REPLACE` keeps its grants (`psu_worker`).
- `cms_prune_expired_owners()`: SECURITY DEFINER, pinned `search_path`, **no** grant to any API/Worker role.
- Rollback: restores the 0003 `cms_actor` body and schema; **refuses while temporary grants exist** (they would
  silently become permanent); keeps audit rows (and the widened CHECK if such rows exist).

## neon_dev.py changes (to implement together with 0006, after approval)

```text
grant-owner --email E --by "<approver, date, reason>" --hours N     # N in 1..24, required
  INSERT … (user_id, granted_by, expires_at) VALUES (…, now() + N * interval '1 hour')
  prints: owner granted … expires 2026-…T…+05:30 (in N h)
grant-owner … --standing --decision "<DECISIONS.md id>"             # only for the client's own account
every command: SELECT app_private.cms_prune_expired_owners()        # after the branch guard, before the work
verify: lists live owner grants: email, granted_by, expires_at (or "standing")
```

## Security implications

- Access can only **shrink**: the added condition makes `cms_actor` refuse more, never allow more; the student
  path (`p_owner = false`) is untouched (tested).
- Clock: `now()` is the database server's clock (Neon), not the browser's; no client-supplied time is trusted.
- An expired grant keeps its row until the next sweep; it grants nothing in that time (tested without any sweep).
- The prune function is not callable through the Data API or by the Worker role (tested: 42501).
- Audit trail kept: grant (`granted_by`) and expiry both recorded; audit rows outlive the account (no FK).

## Tests (throwaway PostgreSQL 18.6, `serverless/db/tests/test_proposed_0006.py`)

8/8: unexpired grant works · **expired grant refused with no cleanup run** (owner write + admin catalog → 42501) ·
standing grant works · expiry before grant rejected · prune removes only expired rows and audits them · prune
not callable by `psu_worker` · student path unchanged · rollback refuses while temporary grants exist, then
restores 0003 behaviour with grants intact and refuses a second run.
Mutation probe: removing the expiry condition from `cms_actor` → the "expired grant refused" test fails.
Full SQL suite with it: **87/87**.

## Rollout (after approval)

1. Move 0006 to `migrations/` + `rollback/`; implement the `neon_dev.py` changes with unit tests.
2. Verified backup (`rehearse_restore.sh` with `KEEP_DUMP_DIR`), rehearsal on the copy, `migrate --dry-run`,
   `migrate` on `phase9-development` only.
3. Next temporary grant uses `--hours`; confirm 403 after expiry on the hosted preview.
4. Production: only at 9I with the rest of the migration history, after separate approval.
