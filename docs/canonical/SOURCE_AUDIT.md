# Source Audit

**Audit dates:** 2026-10-13, re-checked 2026-10-15.

**Baseline:** `main` = `b13e91d` (production RC7). Branch material is listed separately and is **not current**.

**Columns:**
- **Current?** — yes / partial / no.
- **Action** — what the canonical set does with the source. No historical document is deleted or rewritten by this task.

## 1. Engineering documents (`docs/`)

| Source | Current? | Contains superseded sections? | Important authoritative sections | Known conflicts | Action |
|---|---|---|---|---|---|
| `docs/REQUIREMENTS.md` | partial | Yes. The §0 banner and REQ text use Supabase terms (D31); the §2 10,000-user target (D27); allauth/username login (D19); Django Admin (D25); print blocking (D15); SSH/Compose deploy and backup (§7 item 1, D18.3/D26); importer requirements REQ-PAPERS-01/03/04/05 (D37-2) | REQ IDs and acceptance criteria for §3.1–§3.9 and the D38 analytics section; NFR-01…07; §5 out-of-scope list | CR-01, CR-03, CR-07, CR-23, CR-24, CR-25, CR-34, CR-67 | Remains the source of REQ IDs and acceptance text. Status and current mechanism are taken from [PRD.md](PRD.md) and [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md). |
| `docs/DECISIONS.md` | yes (ledger) | Yes, by its own markers: D5, D6, D9.4/9.5/9.7, D10.6, D13 superseded; D18–D30 Supabase wording superseded by D31; D29 importer superseded by D37-2; D35 blocker status superseded by D37-4 | D1 (rejected drafts), D11.1, D11.2, D14/D19 (auth rules), D17, D18/D18.1–5, D21–D23, D22.1, D25.1/25.2, D26 (intent), D27, D28, D30, D31/31.1–31.3, D32, D33, D34, D36, D37, D38 | CR-04, CR-17, CR-24, CR-25, CR-42, CR-43; the cross-reference table is not updated for D31–D38 | Authoritative ledger. Never rewritten; new decisions are appended. |
| `docs/ARCHITECTURE.md` | partial | §1–§5 (OCI/Django, marked superseded); §6 is written in Supabase terms with a D31 banner | §3.3–§3.5 behaviour guarantees (payment sequence, one-GET PDF, lock-first attempts); §6 structure | CR-02, CR-03, CR-04, CR-06, CR-07, CR-08 | Superseded for implementation by [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md). |
| `docs/DATA_MODEL.md` | partial | §1–§3 Django entities (reference); §4 Supabase-worded; §4.1 `previous_papers` (never built) | §4 invariants (exactly one pricing target, unique Razorpay ids, lock-first attempt, paise money) | CR-01, CR-03, CR-23, CR-24 | Superseded for implementation by [BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md). |
| `docs/API.md` | partial | §1, §3, §5–§7 Django; §10 Supabase-worded; §10.6 Previous Papers RPCs and importer (not built); §10.7 Django Admin | §2 canonical webhook sequence; §4 access rule; §5 lock/deadline order; §10.2 guarantees; §10.4 mock semantics | CR-04, CR-11, CR-12, CR-13 | Endpoint inventory superseded by [APPLICATION_FLOW.md](APPLICATION_FLOW.md) §9. |
| `docs/SECURITY.md` | partial | §1–§3, §8, §10 Docker/allauth/SSH; §11 Supabase-worded | §4 payment integrity (10 steps); §5 content-protection limits; §7 receipts; §9 cache-boundary principle | CR-04, CR-10, CR-11 | Controls restated in [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) §6. |
| `docs/DEPLOYMENT.md` | partial (§10 mostly current) | §1–§9 OCI/Docker/SSH, domain `financepsu.guide`; §10.4 Drive importer | §10.1 provisioning; §10.2 `neon_prod.py` migrations; §10.3 backup design; §10.5 handover; §10.6 load gate | CR-05, CR-06, CR-15, CR-18 | Procedure restated in [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) §9–§10. |
| `docs/TESTING.md` | partial | §2–§4 Django reference suite; §3 10,000-user test; §6 "local Supabase stack"; §6.2 presign-expiry and importer tests | §1 tier priorities; §6.2 required Phase 9 tests (session, auth, mock, content, backups, retention); §6.4 load-test method (no invented thresholds) | CR-04, CR-07, CR-24, CR-51, CR-64 | Test obligations mapped in [TRACEABILITY_MATRIX.md](TRACEABILITY_MATRIX.md). |

## 2. Repository guidance and operations documents

| Source | Current? | Contains superseded sections? | Important authoritative sections | Known conflicts | Action |
|---|---|---|---|---|---|
| `CLAUDE.md` (repo) | yes | One guardrail is stale: "presigned, time-limited" PDF URLs. Another, "Previous Papers access tier Open, importer idempotent with dry-run", is stale against D25.2(3)/D37-2 | Finance PSU guardrails (stack, payment, lock-first, RLS, session nonce, secrets) | CR-04, CR-24 | Owner-controlled. Amendment proposed via CR-04/CR-24; not edited by this task. |
| `serverless/README.md` | partial | Framed as "Phase 9B slice; production out of scope" | Env-var table; auth proxy and claim description; local run | CR-62 | Refresh later (docs change). |
| `serverless/QUOTA.md` | partial | Payment/PDF rows labelled "modelled; not yet built" | Workers Free 100,000 req/day; 00:00 UTC reset; static requests free via `_routes.json`; capacity formula | CR-04, CR-07 | Quota facts used in [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) §11. |
| `serverless/loadtest/README.md` | partial | "Never executed"; "repository is public" | Scenario table; host safety rails (production refused) | CR-62 | Referenced by WS-8 in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). |
| `tasks/RELEASE_CHECKLIST.md` | no | Entire file (2026-09-30, "NOT READY") | — | CR-60 | Historical. |
| `tasks/FINAL_GREEN_BOARD.md` | partial | RC6.2-era identity of production | CMS acceptance table; owner actions for Razorpay, load test and backup | CR-07, CR-49, CR-60 | Historical status. Owner actions carried into [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). |
| `tasks/ACCEPTANCE_MATRIX.md` | partial | CL-03 access-tier decision; CL-10 "BLOCKED" (stale) | CL-01…CL-15 status history | CR-24 | Historical. |
| `tasks/compliance-matrix-2026-10-06.md` | partial | Superseded by the green board (D37) | Per-REQ evidence pointers | CR-07 (row 26), CR-23 (row 9), CR-50 (row 29) | Evidence pointers only. Its PASS claims are not accepted where the conflict register disputes them. |
| `tasks/release-requirement-audit-2026-10-05.md` | no | Superseded by later boards | — | — | Historical. |
| `tasks/lessons.md` | yes | — | Verification rules (real-browser gate, gated commits, guarded deploy, stub fidelity) | — | Binding process rules, referenced by [BUILD_CONTRACT_INDEX.md](BUILD_CONTRACT_INDEX.md) §8. |
| `tasks/todo.md` | no | Plan log to about 2026-10-04 | — | — | Historical. |
| `tasks/proposals/privacy-policy-analytics-addition.md` | yes (draft) | — | Activation gate text for D38 | CR-29, CR-30 | PENDING_CLIENT_APPROVAL. |
| `tasks/reviews/*` | historical | — | D32 spec rev4 (binding for D32); capacity-plan-5000; incident runbook; security review 2026-09-29 | — | Referenced where binding (D32 spec). |
| `tasks/evidence/*` on main | yes (evidence) | — | RC6.1/RC6.2 production logs; perf baseline 2026-10-06; backup and rehearsal evidence | CR-61 (RC7 evidence absent) | Evidence of record. |

## 3. Workflows and configuration

| Source | Current? | Contains superseded sections? | Important authoritative sections | Known conflicts | Action |
|---|---|---|---|---|---|
| `serverless/wrangler.toml` | yes | — | Production vars `ALLOWED_ORIGINS`, `CMS_R2_PREFIX="prod"`, `ANALYTICS_COLLECTION="off"`, `RAZORPAY_ALLOW_LIVE="true"`; R2 bindings | CR-40 | Runtime evidence. |
| `serverless/scripts/build-config.mjs` | yes | — | Generated CSP, `_headers`, `config.js`, public analytics flag | CR-10 | Runtime evidence. |
| `serverless/db/migrations/0001–0018` (no 0006) | yes | — | Actual schema, RLS, grants, functions | CR-23, CR-44 | Source for [BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md). |
| `serverless/db/activation/d38_collection_{on,off}.sql` | yes | — | D38-13 activation/deactivation grants | — | Activation mechanism. |
| `serverless/db/proposed/0006_*` | no (stale proposal) | — | — | CR-45 | Not a candidate as-is. |
| `.github/workflows/neon-backup.yml`, `r2-content-backup.yml` | partial | — | D26 job design | CR-05 | Schedules disabled. |
| `.github/workflows/nightly-backup.yml` | no | Whole file (OCI) | — | CR-16 | Delete later (ops change). |
| `.github/workflows/dev-migrate-0012.yml` | no | Temporary | — | CR-16 | Delete later. |
| `.github/workflows/serverless-preview.yml` | partial | Stale trigger branch pattern | Preview deploy (never production) | CR-06 | Documented as preview-only. |

## 4. Runtime evidence gathered by this audit (read-only, 2026-10-13/15)

| Check | Result |
|---|---|
| `financepsuguide.com` HSTS | `Strict-Transport-Security: max-age=2592000`; HTTP → 301 |
| Production `config.js` | `analyticsCollection:false`; no `helpOrigin` |
| MX `financepsuguide.com` | `mx1.efwd.spaceship.net`, `mx2.efwd.spaceship.net` |
| SPF | `v=spf1 include:spf.efwd.spaceship.net ~all` |
| DKIM | `brevo1/brevo2._domainkey` → Brevo |
| DMARC | `v=DMARC1; p=none; rua=…@dmarc.brevo.com` |
| `help.financepsuguide.com` | 200; CSP limited to `www.thunderbolt.com` / `api.thunderbolt.com`; `frame-ancestors` site origins |
| NS | Cloudflare (`davina`, `porter`) |

## 5. Unmerged branch material (not current; status PENDING_*)

| Branch | Head | Carries | Canonical treatment |
|---|---|---|---|
| `feature/release-b-owner-insights` | `ec0ec29` | D39, REQ-ANALYTICS-02, privacy draft rev 2 | PENDING_CLIENT_APPROVAL (CR-32) |
| `feature/help-chat` | `21aada8` | D40, REQ-SUPPORT-01, `serverless/help-site/`, `help.js` | PENDING_CLIENT_APPROVAL (CR-26) |
| `release/rc8-client-meeting` | `23a3de8` | help-chat, UI restructure, test-email fix, SEO metadata | Release candidate; not deployed |
| `content/aai-junior-executive-model-sets` | — | D41–D44, migration 0019, AAI restructure script, homepage four modules, reader no-print | PENDING_RELEASE (CR-20, CR-21, CR-36) |
| `feature/ui-premium-restructure` | `3015126`+ | Self-hosted Bootstrap, colour tokens, 44 px targets | PLANNED (UI workstream WS-6) |
| `fix/test-student-email-env` | `6385d58` | Test env var for test account emails | Engineering fix; not current |
