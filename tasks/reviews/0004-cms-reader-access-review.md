# Review — migration 0004 `cms_reader_access` (findings F1, F3)

- Branch `build/owner-cms-dev`; migration `serverless/db/migrations/0004_cms_reader_access.sql`
  (introduced in `e4fc36a`); rollback `serverless/db/rollback/0004_cms_reader_access.down.sql`.
- Applied to Neon **`phase9-development` only** (2026-09-28 01:42 IST, ledger digest `de5e7f8927fc…`).
  Not applied to `production`; not part of any release.
- Requirement trace: F1 → D20 / CL-12 ("a displaced session lands on `?error=session_conflict`");
  F3 → CL-13 UX (library must not offer an action that can only fail). Neither changes who may read what.
- Reviewed 2026-09-28 by the implementer (self-review); an independent review is still advisable before
  this is carried into a production migration.

## 1. What 0004 adds

| Object | Kind | Access | Purpose |
|---|---|---|---|
| `app_private.superseded_nonces(nonce uuid PK, superseded_at timestamptz)` | table, RLS on, no policies | no grants to `PUBLIC`, `anonymous`, `authenticated`, `psu_worker` | nonces replaced by a newer login (F1) |
| `app_private.record_superseded_nonce()` | trigger fn, SECURITY DEFINER, `search_path` pinned | EXECUTE revoked from all API/Worker roles | inserts the old nonce, prunes rows > 30 days |
| trigger `profiles_record_superseded_nonce` | AFTER UPDATE OF `active_session_nonce` ON `public.profiles`, `WHEN old nonce IS NOT NULL AND changed` | — | fires only on a real displacement (same-session re-claim keeps its nonce) |
| `app_private.cms_nonce_superseded(uuid) → boolean` | SQL fn, SECURITY DEFINER, STABLE, pinned | EXECUTE **`psu_worker` only** | Worker asks "was this nonce superseded?" |
| `app_private.cms_student_readable(user, session, nonce) → jsonb` | plpgsql, SECURITY DEFINER, STABLE, pinned | EXECUTE **`psu_worker` only** | ids the CURRENT session may open (F3) |

Frozen 9B objects (0001/0002 `claim_session`, `request_uid`, profile policies) are **not replaced**;
0004 only observes `profiles` through a trigger.

Worker changes that depend on it (`lib/cms/neon-adapters.js`, `lib/cms/http.mjs`, `lib/cms/service.mjs`):
`GET /api/assets/readable`, and — only when Neon Auth reports **no live login** and the request carries a
UUID-shaped `x-psu-session` — one `cms_nonce_superseded` lookup that turns 401 into 409 `SESSION_CONFLICT`.

## 2. Security analysis

| # | Question | Assessment |
|---|---|---|
| S1 | Can it grant access? | **No.** Both answers of the nonce lookup are refusals (401 vs 409). `cms_student_readable` only feeds labels; every PDF byte is still served only after `cms_student_asset_key` (0003) authorizes the CURRENT session. SQL test `test_list_agrees_with_the_pdf_route_rule` proves the two rules agree for every asset, with and without a grant. |
| S2 | What does the nonce lookup reveal? | One bit about a value the caller already holds. Nonces are `gen_random_uuid()` (122 random bits) and never shown to other users; guessing one is infeasible. No user id, session id, email or account existence is stored or returned (`test_table_stores_no_user_or_session`). |
| S3 | Who can call the new functions? | `psu_worker` only (Pages Functions role). Data API roles get 42501 (`test_data_api_roles_cannot_call_it`); `psu_worker` cannot read the table directly (`test_worker_role_cannot_read_the_table`). |
| S4 | SECURITY DEFINER hygiene | All three functions pin `search_path = pg_catalog, pg_temp` and use schema-qualified names; `EXECUTE` revoked from `PUBLIC` and every API role before the explicit grant. Matches the 0001–0003 pattern and the CLAUDE.md guardrail. |
| S5 | Identity binding of the readable list | `cms_student_readable` starts with `cms_actor(user, session, nonce, false)` — the same gate as every 0003 function: expired, foreign or displaced session → 28000/PSU01 (`test_displaced_or_forged_session_is_refused`). |
| S6 | Data retention / privacy | Only (nonce, time); 30-day rolling prune inside the trigger (`test_retention_is_bounded_to_30_days`). No personal data. |
| **S7** | **Cost amplification (finding)** | An anonymous caller can send requests with no cookie and a random UUID nonce; each now costs one Neon Auth `get-session` (already true before 0004) **plus one database query** that can wake the Neon compute and burn Free-tier CU-hours. Not a confidentiality issue. **Recommendation R1:** only run the lookup when the request carries a Neon Auth session cookie (a displaced browser still sends its revoked cookie; a scripted caller without one gets 401 with no DB call), and add a Cloudflare rate-limiting rule on `/api/admin/*` and `/api/assets/*` before production. |
| **S8** | **Prune cost at scale (finding)** | The trigger's `DELETE … WHERE superseded_at < now() - 30 days` has no index, so every displacement scans the table. At dev volume this is negligible; at an assumed 10 000 displacements/day the table holds ~300 000 rows and each login that displaces another would pay a sequential scan inside the claim transaction. **Recommendation R2:** in the production version of this migration add `CREATE INDEX ON app_private.superseded_nonces (superseded_at)` (or prune from a scheduled job instead of the trigger). Not changed in the applied dev migration (applied migrations are immutable; `neon_dev.py` refuses edited files). |
| S9 | Availability coupling | The trigger runs **inside the login (claim) transaction**: if the table were dropped while the trigger remained, every displacing login would fail. The rollback drops the trigger **first**, in the same transaction, so no half-state can be committed. `ON CONFLICT DO NOTHING` prevents duplicate-key failures. |
| S10 | Concurrency | Concurrent claims already serialize on the `profiles` row lock (0001). Concurrent prunes delete disjoint-or-same old rows; neither blocks a claim beyond normal row locks. |

## 3. Failure modes of the Worker when the database side is missing

| Situation | Behaviour | Test |
|---|---|---|
| Nonce lookup errors (0004 rolled back, DB down) | 401 (old "session ended" wording), never 500 | vitest `superseded-nonce lookup failing → still 401` |
| `/api/assets/readable` errors | 500 from the route; the library falls back to "Open PDF" for every item; the reader still asks the server, which refuses what it must | vitest `readable list failing (e.g. 0004 rolled back) → safe fallback` |

So the database change can be rolled back **without** a code rollback; only the F1/F3 wording and labels revert.

## 4. Rollback

Script: `serverless/db/rollback/0004_cms_reader_access.down.sql` — one transaction; refuses if 0004 is
not present; drops trigger → trigger function → both functions → table; removes only the
`0004_cms_reader_access.sql` ledger row so `neon_dev.py migrate` can re-apply the same file later.

Procedure (development; run as the migration owner, never against `production`):
1. `python serverless/scripts/neon_dev.py verify` — must print `branch=phase9-development`.
2. Apply the down script with the same connection `neon_dev.py` uses (direct, non-pooler
   `NEON_MIGRATION_DATABASE_URL`).
3. Optional code rollback: redeploy commit `b4c9a29` to the same preview alias (not required, see §3).
4. Re-apply later: `neon_dev.py migrate --dry-run` then `migrate` (0004 shows as pending again).

Verified on a throwaway PG 18 (`RollbackTests.test_down_removes_only_0004_and_everything_else_keeps_working`):
objects gone, only 0004's ledger row removed, 0001–0003 still work (login, displacement → PSU01, owner
write, student read of pre-existing data), second run refuses, re-applying 0004 restores all five objects,
superseded-nonce history is not restored (wording only). The rehearsal on a copy of the real dev database
is Task 2 (`tasks/evidence/rehearsal-2026-09-28/`).

## 5. Verification at this review

- SQL: 75/75 (0001–0004 + rollback) on local PG 18; earlier mutation probes on 0004 (trigger insert removed;
  entitlement user check removed) were each caught.
- vitest: 175/175 (adds the rollback-fallback test).
- Hosted (2026-09-28 regression, deployment `94334018`): F1 `R08`, F3 `R06` PASS.

## 6. Decisions needed

- **Carry into production?** These are development fixes. Before production, the client should approve an
  engineering decision entry (e.g. "D20 addendum: superseded-nonce record for wording only; 30-day
  retention") in `DECISIONS.md`, with R1 and R2 applied in the production migration.
