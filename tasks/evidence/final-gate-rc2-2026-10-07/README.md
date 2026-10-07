# RC2 final release gate — 2026-10-07 — PASS

**Gated commit: `b4d169dc5fb9c2faa6d167441a4619cb5e89418f`** (`release/finance-psu-production-rc2`), based exactly on
RC1 `b8c175928b31c7769c69f2d330d6585fbb1ce193`. Run from the clean worktree `D:/financepsuguide-rc2` (tree clean
before and after). Logs: `logs/` (`summary.txt` = per-step exit codes). Same steps as the RC1 gate
(`final-gate-2026-10-06`) plus two hosted checks.

RC2 diff vs RC1 (4 files): `serverless/wrangler.toml` production vars/binding (`CMS_BUCKET` → `finance-psu-content`,
`CMS_R2_PREFIX=prod`, `ALLOWED_ORIGINS=https://financepsuguide.com`, `RAZORPAY_ALLOW_LIVE=true`; preview unchanged;
no backup bucket; no SMS); phone OTP UI hidden on `/accounts/login/` and `/dashboard/` (client exception row 8a,
option b); `serverless/test/release-config.test.js` (5 tests).

| Step | Result |
|---|---|
| vitest | 748/748 (28 files; RC1 743 + 5 new) |
| script tests (9I production migration tool, AAI importer, branch guard, PDF preflight) | 42/42 |
| live branch guard (`neon_dev.py verify`) | OK phase9-development |
| migration dry run | nothing pending (0001–0014 applied on dev) |
| build + pages check + build leaves the tree clean | OK |
| browser suites (local UI mock) | blog 9, checkout 37, courses 12, import 9, mocks 16, papers 8, practice 10, resources 18, student 37, students 12 = **168 ok, 0 fail** |
| SQL suite (throwaway PG 18, incl. D32/SMS) | 326/326 |
| guarded cms-dev **preview** deploy | `b4d169d` → deployment **`d246cd80`**, alias cms-dev |
| hosted D32 smoke | PASS |
| hosted public routes (/, courses, mock-tests, blog, library, 3 legal, login, signup, dashboard, admin) | all 200 |
| hosted anonymous `/api/auth/token`, `/api/admin/catalog` | 401, 401 |
| hosted WhatsApp / poster | 2 links → `https://wa.me/919010397696`; poster absent on `/`; file 404 on deployment `d246cd80` |
| hosted phone OTP UI hidden (new) | login `<details class="phone-login" hidden>` 1; dashboard `#phone-link-form hidden` 1 |

No production resource was touched. Logs scanned for secret values: none (deploy log lists Preview secret names only).
