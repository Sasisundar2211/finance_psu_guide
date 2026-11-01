# Final handover report: NOT FINAL, 2026-10-31

**Handover is not complete and cannot be claimed.** Target: zero FAIL, PARTIAL and NOT VERIFIED on contractual requirements. Current invoice deliverables C01–C35: 3 PASS, 11 PARTIAL, 17 NOT VERIFIED, 2 CLIENT APPROVAL, 2 N/A.

## 1. Contractual requirements

See [the master matrix](1-requirement-acceptance-report.md). All rows: 15 PASS, 38 PARTIAL, 43 NOT VERIFIED, 26 CLIENT APPROVAL, 2 FAIL, 4 N/A. The invoice, transcript and gate specification are on the Windows drive and were not re-read.

## 2. Production deployment identifiers

| Item | Value |
|---|---|
| Production | `08d33704-1be4-4362-b702-22d12e295463`, commit `a13a1d0` (D48), created 2026-10-31 09:44 UTC |
| Aliases | `financepsuguide.com`, `www.financepsuguide.com` |
| Rollback target | `1d9091b5` (`2d9c6c9`, D47) |
| Database | Neon `tiny-mode-61261264`, 20 migrations applied, 0 pending |
| `RAZORPAY_ALLOW_LIVE` | Bound `"false"` |
| D48 | **Deployed.** 40 of 40 automated, 14 of 14 owner browser checks, layout walk 0 FAIL. Owner save on production and student isolation not tested |
| Production | D51 `6577815`, deployment `e8fb7cc1`, ledger 21/0, technically accepted with exceptions, see [D51 acceptance](d51-post-deploy-acceptance.md). Client design approval not recorded |
| Hero | PR #15, **not merged, 0022 not applied** |

## 3. Owner and student UAT

**Owner access: passed on D47 and D48 on 2026-10-31**, 0 FAIL, 0 UNKNOWN (`evidence/d48-post/owner-browser-check.txt`). Full owner UAT is not done. **Student UAT not run:** it needs an approved production test student and inbox. Results to date are development-only (cms-dev, UI mock) and don't count.

## 4. Security

**PARTIAL**: [report 5](5-security-acceptance-report.md). D47 verifier 22 of 22, gitleaks 0, npm audit 0. Open: `main` unprotected, key mode unknown, HSTS Stage A, beacon, no signed-in production tests.

## 5. Payment verification

**NOT VERIFIED.** LIVE is refused. Checkout answers 503 with key names present, so the stored key is not a TEST key, or is empty. Production has 0 price plans and 0 orders. Razorpay TEST checkout and signed webhook have never run on a hosted environment: fresh TEST keys are needed. LIVE stays off until separate commercial approval.

## 6. Backup and restore

**NOT VERIFIED**: [report 6](6-backup-restore-evidence.md). No credentials, no scheduled run. Latest verified restore is 2026-10-25.

## 7. Client-supplied content

| Content | Status |
|---|---|
| Model Question Sets | 26 published, 2 unpublished; Topic 28 discrepancy open |
| Previous papers (130+) | Not uploaded |
| Study material | AAI bundle only; other subjects not supplied |
| Mock tests | None |
| Blog and announcements | None published |
| Refund policy Section 2 | Missing wording |
| Prices | None |

## 8. Outstanding decisions

See [outstanding inputs](3-outstanding-client-inputs.md), plus: public search (not found in any source available here), and D51 approval.

## 9. Client acceptance record

**None signed.** See the [signoff checklist](8-client-signoff-checklist.md).

## Hero and migration 0022

An independent review found the migration additive and safe to apply, and raised issues that are now fixed in PR #15: a false "saved" message without 0022, a rollback that left its ledger row, an unguarded 0021 rollback, and weak tests. **Still required before release:** a real backup, a rehearsal on a restored copy, client approval, and a check that the hero slot has no owner image (0 overrides today).

Tests on the fixed branch: Vitest 1026, SQL 427, tooling 71.
