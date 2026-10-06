# Release requirement audit — 2026-10-05 (final sprint, Phase 8)

Rule: every confirmed requirement is **PASS + evidence** or **BLOCKER**. Any BLOCKER ⇒ no production claim.
"PASS (dev)" = proven on the cms-dev preview and/or local automated gates; production smoke is a separate
gate (Phase 9). Branch `build/owner-cms-dev`.

| # | Requirement | Status | Evidence | What clears it |
|---|---|---|---|---|
| 1 | **Phone signup + phone login** (client-confirmed) | **BLOCKER** | Not implemented. Neon Auth phone plugin is **sign-in only** (no phone-first sign-up) and needs **our own SMS provider** via a signed `send.otp` webhook (Neon docs, checked 2026-10-05); India requires **DLT** registration for OTP SMS | Client: choose SMS provider (new stack → approval) + start DLT; accept "sign up with e-mail/Google, then verify + link phone"; then tests-first build + hosted acceptance |
| 2 | Email/password + Google auth, single active session | PASS (dev) | E1–E9 36/0 hosted (ACCEPTANCE_MATRIX CL-12); P3-C account switching | Production smoke |
| 3 | **D32 per-account auth limiter** | PASS (dev) | 0012 applied after fresh encrypted backup + rehearsal; verifier 58/58; current-HEAD gate green; cms-dev `5888e3ca`; hosted smoke 12/12 + trusted device, claim handoff, verified reset epoch upsert and old-device invalidation all PASS (`tasks/evidence/local-2026-10-06-p4-gate/p4-hosted-d32.md`) | Production rollout (separate gate) |
| 4 | Razorpay course + standalone mock purchase (verified webhook only) | PASS (dev, TEST mode) | P3-A hosted (`tasks/evidence/…p3…`), SQL 0010 suite | Live keys + webhook secret in Production; no live transaction without owner approval |
| 5 | Renewals (course + standalone mock) | PASS (dev) | P3-B hosted 8/8; 0011 + 0013 SQL suites | Production smoke |
| 6 | Future-content inheritance | PASS (dev) | P3-C hosted (owner 9, unpaid 20, revoked 20, active 19, expired 20, anon 10) | Production smoke |
| 7 | Mock-test engine (client supplies content, D34) | PASS (dev) | SQL `test_0009`; hosted P2 owner 22/22 + student 42/42; coverage `tasks/evidence/mock-requirement-2026-10-05/coverage.md` | Hosted re-run with client-supplied content (none supplied yet) |
| 8 | Owner CSV bulk import | PASS (local) | 21 unit + 9 browser checks (`3c6369e`) | cms-dev deploy + owner check on hosted |
| 9 | Protected PDFs (no public URL, entitlement-gated reader) | PASS (dev) | CL-15 hosted reader evidence; guard test "no PDF in public/" | Production smoke |
| 10 | Owner CMS (REQ-CMS-01…10, no SQL/Git for the client) | PASS (dev) | CL-07/CL-09 hosted; owner tabs browser suites | Production owner journey with the client's own account (DEPLOYMENT §10.5) |
| 11 | Legal pages (exact supplied wording) | PASS (local) | Word-for-word test against the PDFs (`071f1a8`); footer links on every page | cms-dev deploy + hosted check; client to fix the Refund §2 "Please include:" (source PDF has no list) |
| 12 | AAI modules 1–30 from supplied PDFs only | PARTIAL | Importer verified on the UI mock: 30 chapters, 28 entitled drafts, 1/2/10 "Not specified", Topic 4 both papers, idempotent (`435aa3b`) | Owner signs in → import on cms-dev; owner's rights attestation before publish |
| 13 | UI / responsiveness (client artwork, intentional imagery) | PASS (local) | 360/768/1024/1440 no overflow, no broken images, signed-in header one row (`bb8724b`); browser suites | cms-dev visual acceptance |
| 14 | Backup / restore | PASS (dev) | `D:/financepsu-backups/2026-10-05-pre-0012` (encrypted + SHA256SUMS), rehearsal PASS (13 steps) | Production: first manual `neon-backup.yml` run + restore rehearsal, then enable the schedule |
| 15 | Production configuration | **BLOCKER** | Runbook rewritten for Neon/Pages (`34d86ac`); nothing provisioned yet | Client-owned production Neon project/Auth, R2 buckets, Pages Production secrets/vars, Google callback, Brevo sender, Razorpay live + webhook, DNS, alerts; production migration tool (9I) |
| 16 | Performance baseline (P5 release-critical) | PASS (dev) | Host guards 8/8 + cms-dev guards; L0 + L1 (5 VUs, 3 min): cookies persist, claim OK, reader flow OK, 401 = 0 (`tasks/evidence/perf-baseline-2026-10-06/`) | 4k–5k scale test post-handover |

**Verdict (2026-10-05 ~20:00 IST): NO production claim.** Blockers: #1 phone auth (client decisions + DLT),
#3 D32 hosted close-out (network), #15 production provisioning (client-owned accounts).
