# REQ-DASH-02 "My Courses": dev apply + hosted verification, 2026-09-29 19:11–19:25 IST

Commit `d64a74d`. Deployment `23328dc1`, alias `cms-dev.finance-psu-guide.pages.dev`. Dev only: Neon `phase9-development`; no production, DNS or payments.

| Step | Result |
|---|---|
| Pre-migration backup + restore rehearsal (`rehearse_restore.sh`, `KEEP_DUMP_DIR`) | PASSED: 21 tables digest-identical; 0004/0005 rollbacks re-rehearsed. Kept at `D:\financepsu-backups\2026-09-29-pre-0007\…191145.dump`, sha256 `2bf6934f1ce4cd12…` |
| `neon_dev.py migrate --dry-run`, then `migrate` | only `0007_my_courses.sql` pending (sha256 `c68c921fea17…`), then applied; Data API schema cache refreshed |
| Served bytes | `pages.js` and `/dashboard/` SHA-256 identical to the commit |
| Throwaway student `psu9b-e2e-191547-dash@example.com` | sign-up **through the real form** (password generated inside the page, never in a command or log); verification **SIMULATED** (`emailVerified=true` on that account only); login **through the real form** → `/dashboard/` |
| Dashboard | "My Courses" panel shows "You have no courses yet. Courses you purchase will appear here." Profile shown. `rpc/my_courses` → 200. No console errors. Screenshot `dash-my-courses.png` |
| Library `?course=<a course the student does not hold>` | all materials + note "That course is not in your courses…"; `rpc/my_courses` 200 |
| Library `?course=../../x` | no note, no lookup |
| Data API negative | no JWT → 400 "missing authentication credentials"; forged unsigned JWT → 400 "missing key id" (identical to existing `my_profile`) |
| Cleanup | signed out; account deleted (1); remaining `psu9b-e2e-*` accounts 0; orphan profiles 0 |
| E1–E9 regression on the new deployment | **36 PASS / 0 FAIL**, 3 MANUAL (inbox and Google consent), its own 3 test accounts deleted |

**Not verified on the hosted stack:** the *populated* list (a course with materials, the "Continue Learning" filter narrowing real items).
- Dev has **no courses**.
- Creating one needs an owner grant, which is kept behind separate approval, or hand-inserted rows that bypass the CMS audit. Neither was done.
- The populated behaviour is covered by the SQL tests (94/94, including entitlement/revocation/visibility and agreement with the PDF route) and the unit tests (vitest 229/229).
