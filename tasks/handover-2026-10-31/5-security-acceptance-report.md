# Security acceptance report, 2026-10-31

**Status: PARTIAL. This is not a security sign-off.** Results are tooling and anonymous production checks.

| Control | Result | Evidence |
|---|---|---|
| Secret scan, all history (gitleaks) | 0 leaks | `evidence/security-regression.txt` |
| npm audit, all and production-only | 0 vulnerabilities | same |
| pip-audit | Not re-run today; 0 on 2026-10-26 | `tasks/security-audit-2026-10-26.md` |
| Headers: CSP, HSTS, X-Frame DENY, nosniff, Referrer-Policy, Permissions-Policy | Present on `/` | `evidence/production-public-smoke.txt` |
| Anonymous admin API | 401 on routes present in D47 | `evidence/production-api-anonymous.txt` |
| Anonymous protected PDF | 401 | same |
| Cross-origin admin write, no auth | 403 | same |
| Catalog leak check | No storage keys or signed URLs | same |
| Student refused on owner functions | SQL suites pass, including new 0022 tests | Suites at `a13a1d0` and PR #15 |
| New hero input | Fixed places only, 40-character limit, set as text not markup; re-checked in SQL | Vitest and `test_0022` |
| LIVE payments | Bound `"false"` on production; D47 verifier 22 of 22 | `evidence/05-post-deploy-verifier.txt` |

## Open

| Severity | Item | Owner action |
|---|---|---|
| High | Key mode unverified; stored key is not a usable TEST key | `rzp_key_check.py` |
| Medium | `main` has no branch protection, so the required check isn't enforced | Enable protection |
| Medium | Backups unproven | Report 6 |
| Low | Wrangler login on this Mac has wide write scopes | `wrangler logout` when verification ends |
| Low | HSTS 30 days without includeSubDomains; Stage A approved, not applied | Apply when ready |
| Low | Beacon blocked by CSP | Turn off in dashboard |

**Not tested:** object-level access with real student sessions in production, rate limits under load, revoked-student browser flow in production, and an external penetration test.
