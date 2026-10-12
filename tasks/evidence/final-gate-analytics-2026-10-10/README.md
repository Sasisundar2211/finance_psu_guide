# Owner analytics (REQ-ANALYTICS-01, D38) — release gate — 2026-10-10 — PASS (29/29, attempt 2)

**Candidate: `35f89b1bbdb1cf41953e68517fe0aa10d1c286b8`** (`feature/owner-analytics`, worktree
`D:/financepsuguide-final-production`), 7 commits on `release/final-production` `7505c0b` (= production `a4fa24d` +
evidence/docs commits):

| Commit | Scope |
|---|---|
| `bdbe577` | REQ-ANALYTICS-01, D38, proposed privacy-policy addition (draft, not published) |
| `a94fcca` | migration 0017 + rollback + 21 SQL tests |
| `78a8a15` | Worker: owner analytics + moderation, public reviews, opted-in collect endpoint, collection switch |
| `4d7f340` | UI: Analytics tab, opt-in banner, course reviews, About-you + feedback forms |
| `2b9aa89` | analytics browser suite + 0017 UI fake; phone-width fix found by the suite |
| `35f89b1` | Data API allow-list test includes the five 0017 student RPCs |

| Step | Result |
|---|---|
| vitest | 859/859 |
| script tests | 53/53 |
| live branch guard / migration dry run | OK `phase9-development` / nothing pending (0017 applied to **dev only**) |
| build + pages check + tree clean | OK |
| browser suites (12, incl. new `analytics.browse.sh` 38 checks) | 251 ok, 0 fail |
| SQL suite | 373/373 |
| guarded cms-dev preview deploy | `35f89b1` → deployment `1c85281f` |
| hosted: D32 smoke, public pages 200, anon 401, announcements | PASS |
| hosted analytics: anon `/api/admin/analytics` 401; `/api/reviews` unknown course 404; malformed beacon 400; valid beacon 202 (preview collection on); `config.js` banner flag on | PASS |
| WhatsApp / poster / phone UI hidden | PASS |
| secret scan (candidate tree + 11 commits since `a4fa24d`) | clean |

## Attempt 1 (red) — `../final-gate-analytics-2026-10-10-attempt1-red/`

On `2b9aa89`: `ui-papers`, `ui-resources` failed because the PDF fixture folder (an earlier session's scratchpad) no
longer existed — recreated; `ui-students`, `ui-analytics` failed because engineering ran a browser suite at the same
time on the shared browse daemon (process error, not product) — not repeated; `sql` failed on the Data API
allow-list test that had not yet been updated for the five new student RPCs — fixed in `35f89b1`. Deploy was skipped.

## Production impact of the candidate (not deployed)

- Migration 0017 is additive (new tables/functions, three nullable profile columns, three indexes, two audit target
  values); rollback file tested down/up.
- `ANALYTICS_COLLECTION = "off"` in production and no `PUBLIC_ANALYTICS_COLLECTION` at the production build: no
  banner, no beacons, the collect endpoint answers 404 before any database work → **no added Cloudflare or Neon
  cost** until activation. Existing-data metrics, reviews, feedback and optional demographics work immediately.
- Activation needs (D38-3/12): client approval of the privacy wording → policy page + its test updated → both
  switches on → deploy.

## Pending

- Hosted owner acceptance (`tooling/hosted_analytics_acceptance.py`, operator-run with masked passwords).
- Production: not deployed (privacy/consent readiness first).
