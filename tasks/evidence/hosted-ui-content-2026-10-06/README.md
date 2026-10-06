# Hosted UI / content acceptance — cms-dev `4b916d32` (commit `638aa69`) — 2026-10-06 ~21:00 IST

Deploy gate (deploy-cms-dev.sh on 638aa69): branch guard OK, clean tree, Preview secrets present, vitest 739/739,
SQL 326/326, branch-guard offline 22/22, PDF preflight, build — all green before deploy.

## UI — PASS
- 360 / 768 / 1024 / 1440 on `/`, `/courses/`, `/privacy-policy/`, `/accounts/login/`: scrollWidth = clientWidth
  (no horizontal overflow), 0 broken images. Homepage uses 6 curated images (banner + 4 cards + package poster),
  not every supplied image; all lazy images load on scroll (`home-1440-scrolled.png`, `home-360.png`).
- All 29 image URLs referenced by `/` (srcset variants) return 200.
- Signed-in header at 1024: one row, collapsed menu (navbar-expand-xl), no wrap (`dash-1024.png`); dashboard
  shows My Courses, My Mock Tests, Your account, Link a mobile number; 0 console errors.

## LEGAL — PASS
- `/privacy-policy/`, `/terms-and-conditions/`, `/refund-policy/` → 200; hosted bytes identical (sha256) to the
  build whose word-for-word tests passed; footer Policies links on every page checked (/, courses, mock-tests,
  blog, login, privacy).

## PHONE (D35) on cms-dev
- Login page has "Sign in with phone"; dashboard has "Link a mobile number".
- One send-otp to a dummy +91 number: the per-number limiter counted it (1 `sms` row, reconcile 0), then Neon
  Auth answered 404 (phone plugin not enabled on dev) → no SMS, no success. Fails closed.
- **EXTERNAL BLOCKER:** MSG91 account + DLT template/sender + credentials, then enable the Neon phone plugin and
  the signed `send.otp` webhook; then real hosted OTP send + verify.

## CONTENT — OWNER ACTION PENDING
- Public catalog on cms-dev: 2 courses, 7 catalog items, 0 published mock tests, 0 AAI items.
- AAI 1–30 import (verified locally: 30 chapters, 1/2/10 "Not specified", Topic 4 both papers, idempotent) needs
  the OWNER signed in on cms-dev and the owner's rights attestation before publishing.
- CSV mock import (21 unit + 9 browser checks locally) hosted check needs the OWNER signed in.

Throwaway accounts: all `psu9b-k6-*` deleted (1 + 5).

## AAI import — PASS (dev), 2026-10-06 ~22:15 IST
Owner-run import (masked owner session; Claude never saw it) after fix `e559379` (link POST 415). First attempt
had created only the course + subject (read-only inspection: no link, 0 chapters, 0 resources, no duplicates →
no cleanup); the rerun reused both. `verify_aai_dev.py` (read-only) **18/18 PASS** — see `aai-verify.txt`.
Course status: draft. Resources: unpublished drafts, access "entitled"; publishing is the owner's decision.

## CSV mock import — hosted owner acceptance PASS (dev), 2026-10-06 ~22:55 IST
Owner, in the owner CMS on cms-dev, on an isolated unpublished mock "QA CSV Import Acceptance" (owner report):
malformed CSV rejected with a row-level reason; valid CSV passed Check file; imported; identical re-import skipped
duplicates; the mock stayed unpublished. Read-only DB check (`csv-verify.txt`): exactly one QA mock, status draft,
published_at NULL, 2 questions, 0 duplicate questions/stems, options within 2–6, every answer index points at an
existing option, explanations 2/2, 0 attempts, 0 course links. The 2–6 option range and A–F answer validation
across all widths are covered by the 21 unit + 9 browser checks (`3c6369e`); the hosted file used 2-option rows.
The client supplies all questions (D34); the importer never generates or autocorrects content. The QA mock is NOT
published and is not linked to any course.

### CSV — owner-observed details (owner report, 2026-10-06 ~23:20 IST) + re-check
- invalid CSV rejected at line 2: "The correct answer must be A–F (or 1–6)."
- valid CSV Check file: 0 errors; imported exactly 2 temporary QA questions
- identical re-upload: 2 already present, 0 ready to import; Import button suppressed; count stayed 2
Read-only re-check after the gate: QA mock status draft, published_at NULL, 2 questions; public
`/api/mock-tests` on cms-dev lists 0 items, QA mock absent. The QA mock stays unpublished.
