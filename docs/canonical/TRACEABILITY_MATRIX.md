# Traceability Matrix

- **Coverage:** every REQ ID found in `docs/REQUIREMENTS.md` on `main` (51), the two branch-only REQ IDs (2), and NFR-01…07.
- **Statuses:** per [BUILD_CONTRACT_INDEX.md](BUILD_CONTRACT_INDEX.md) §4.

**Column abbreviations**

| Prefix | Document |
|---|---|
| PRD | [PRD.md](PRD.md) |
| AF | [APPLICATION_FLOW.md](APPLICATION_FLOW.md) |
| TR | [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) |
| DS | [BACKEND_DATA_SCHEMA.md](BACKEND_DATA_SCHEMA.md) |

**Test locations**
- `vitest` file names are under `serverless/test/`.
- `test_*.py` files are under `serverless/db/tests/`.
- `*.browse.sh` scripts are under `serverless/test/ui-mock/` or `test/hosted/`.

## 1. Requirements on `main`

| Requirement ID | PRD section | Application flow | Technical requirement | Data entities | Security controls | Tests | Implementation status | Decision IDs |
|---|---|---|---|---|---|---|---|---|
| REQ-WEB-01 | §4.1 | AF §1 Home | TR §2.2, §5 | courses, announcements, blog_posts | T-3 public cache only | `shell.test.js`, `site-content.test.js`, `home.browse.sh` | IMPLEMENTED | D36, D42-2 (planned) |
| REQ-WEB-02 | §4.18 | AF §1 Support/help | TR §2.2 | — | External link, new tab | `whatsapp-support.test.js` | IMPLEMENTED | — |
| REQ-WEB-03 | §4.1 | AF §1 Courses | TR §5 | courses, price_plans, assets (counts) | Published-only functions | `cms-owner-api.test.js` (public catalogue), `test_0016_catalog_category_counts.py`, `courses.browse.sh` | IMPLEMENTED | D10.10, D22.1, D36-3, D36-7 |
| REQ-WEB-04 | §4.1 | AF §1 Course detail | TR §5 | courses, price_plans | Price from server only | `courses.browse.sh`, `checkout.browse.sh` | IMPLEMENTED | D22.1, D36-2 |
| REQ-WEB-05 | §4.1 | AF §1 Blog | TR §5 | blog_posts | Slug CK | `cms-learn-api.test.js`, `blog.browse.sh` | IMPLEMENTED | D36 |
| REQ-WEB-06 | §4.1 | AF §8 | TR §7 | — | — | `shell.test.js`; RC7 375 px check | IMPLEMENTED | — |
| REQ-WEB-07 | §4.2 | AF §1 Login/Signup | TR §6.2 | neon_auth.* | Origin check, first-party cookies | `auth-proxy.test.js`, `pages.test.js` | IMPLEMENTED | D14, D19, D36-6 |
| REQ-DASH-01 | §4.3 | AF §2 Dashboard | TR §2.4 | **none (no progress table)** | — | none valid | OPEN_DECISION (CR-23) | D9.1, D10.4, D11.5, D44-2 |
| REQ-DASH-02 | §4.3 | AF §2 Library | TR §4 T-5 | entitlements, courses | `require_current_session`, `cms_can_read` | `test_0007_my_courses.py`, `student.browse.sh` | IMPLEMENTED | — |
| REQ-DASH-03 | §4.3 | AF §2 Mock access | TR §4 T-5 | mock_entitlements, course_mocks | `cms_can_take_mock` | `test_0009_practice_mocks_blog.py`, `mocks.browse.sh` | IMPLEMENTED | D33-9 |
| REQ-DASH-04 | §4.3 | AF §2 Dashboard | TR §2.9 | profiles, neon_auth.user | Own-row RPC | `pages.test.js`, `test_profiles_session.py`, `phone-auth.test.js` | IMPLEMENTED_DISABLED (phone part) | D19, D35, D37-4 |
| REQ-COURSE-01 | §4.4 | AF §2 Course access | TR §2.4 | courses, subjects, chapters, course_subjects | Owner-only writes | `test_0008_cms_content.py`, `test_owner_cms.py` | IMPLEMENTED | D10.11, D25.1 |
| REQ-COURSE-02 | §4.5 | AF §2 PDF access | TR §2.3, §6.6 | assets, asset_objects | Worker stream, `no-store` | `reader.test.js`, `resources.browse.sh` | IMPLEMENTED | D11.4, D22, D24 (CR-04) |
| REQ-COURSE-03 | §4.5 | AF §2 PDF access | TR §6.6 | assets | No download, copy unbound; print per D15 | `reader.test.js`, `site-content.test.js` | IMPLEMENTED (D43 change PLANNED, CR-20) | D9.3, D11.6, D15, D43 |
| REQ-COURSE-04 | §4.4 | AF §3 Entitlement expiry | TR §4 T-4/T-5 | entitlements | Active-entitlement rule | `test_cms_reader_access.py`, `cms-worker.test.js` | IMPLEMENTED | D22, D24 |
| REQ-COURSE-05 | §4.8 | AF §2 Practice | TR §4 T-5 | practice_questions | Entitled-only keys | `test_0009_practice_mocks_blog.py`, `practice.browse.sh` | IMPLEMENTED | D23 |
| REQ-ACC-01 | §4.2 | AF §1 Signup, Verification, Reset | TR §2.4, §2.6 | neon_auth.*, auth_email_budget | D32 limiter, verified-only claim | `auth-proxy.test.js`, `d32-worker.test.js`, `test_d32_limiter.py`; production delivery test outstanding | PENDING_EXTERNAL_ACCEPTANCE (CR-50) | D11.6, D19, D31, D32 |
| REQ-ACC-02 | §4.2 | AF §2 Displaced session | TR §6.4 | profiles, superseded_nonces | Nonce check | `test_profiles_session.py`, `test_0005_superseded_index.py`, `session-handling.test.js` | IMPLEMENTED | D3, D20, D31.2 |
| REQ-ACC-03 | §4.2 | AF §2 Displaced session | TR §6.4 | superseded_nonces | PSU01 → login | `session-handling.test.js`, `cms-browser.test.js` | IMPLEMENTED | D17, D20 |
| REQ-ACC-04 | §4.2 | AF §1 Google login | TR §2.10 | neon_auth.* | PKCE, verified-email only | `auth-proxy.test.js` (Google-only); production config 6/6; CL-12 E7 manual | IMPLEMENTED | D14, D19, D31, D36-6 |
| REQ-MOCK-01 | §4.9 | AF §3 Mock start/Submit/Result | TR §4 T-11/T-12 | mock_tests, mock_questions, mock_attempts | Lock-first, server deadline | `test_0009_practice_mocks_blog.py`, `mocks.browse.sh`, hosted P2 | IMPLEMENTED | D10.5, D21, D34 |
| REQ-MOCK-02 | §4.9 | AF §1 Mock list/detail, AF §5 | TR §2.5 | mock_tests, mock_price_plans, orders | — | `checkout.test.js`, hosted P3 | IMPLEMENTED_DISABLED (purchase) | D33-9 |
| REQ-MOCK-03 | §4.11 | AF §4 Mocks/questions | TR §4 T-9 | mock_tests, mock_questions | Owner proof | `cms-learn-api.test.js`, `question-import.test.js` | IMPLEMENTED | D25, D25.1, D34-3 (CR-25) |
| REQ-MOCK-04 | §4.9 | AF §3 Autosave/Submit | TR §4 T-11 | mock_attempts | `FOR UPDATE` before clock | `test_0009_practice_mocks_blog.py` (deadline/concurrency), `mock-requirement` coverage | IMPLEMENTED | D4, D10.5, D11.2, D21 |
| REQ-MOCK-05 | §4.9 | AF §2 Mock access | TR §4 T-5 | course_mocks, entitlements, mock_entitlements | `cms_can_take_mock` | `test_0013_mock_access_metadata.py` | IMPLEMENTED | D10.3, D33-9 |
| REQ-PAY-01 | §4.12 | AF §5 Checkout initiation | TR §2.5 | — | Razorpay-hosted | none (no evidence row) | PENDING_EXTERNAL_ACCEPTANCE (CR-41) | — |
| REQ-PAY-02 | §4.12 | AF §5 Webhook, Duplicate | TR §6.5 | orders, payment_anomalies, entitlements, mock_entitlements, audit | HMAC + event AND status + row lock + uniques | `razorpay-webhook.test.js`, `checkout.test.js`, `test_0010_orders_payments.py`, `test_0011_renewal.py` | IMPLEMENTED_DISABLED | D10.1, D11.1, D18.4, D33, D37-3 |
| REQ-PAY-03 | §4.12 | AF §5 Entitlement grant | TR §6.5 | entitlements, mock_entitlements | Webhook-only grant | `test_0010_orders_payments.py`, hosted P3 (test mode) | IMPLEMENTED_DISABLED | D33 |
| REQ-OPS-01 | §5 | — | TR §9 | psu_meta.applied_migrations | Operator procedure | RC6.2/RC7 production evidence | IMPLEMENTED (mechanism CR-06) | D18, D18.3, D31 |
| REQ-OPS-02 | — | — | TR §10 | all (dump) | Encrypted, read-only role | `rehearse_backup_job.sh`, `rehearse_restore.sh` | IMPLEMENTED_DISABLED (CR-05) | D26, D31 |
| REQ-OPS-03 | — | — | TR §4, §6 | — | Security baseline | gitleaks gate; security review 2026-09-29; RC7 smoke | IMPLEMENTED | — |
| REQ-OPS-04 | — | — | TR §8 | — | Production host refused by harness | `loadtest-options.test.js`; perf baseline L0/L1 only | PENDING_CLIENT_APPROVAL (CR-07) | D7, D27 |
| REQ-OPS-05 | — | — | TR §2 (ownership), §11 | — | Client-owned accounts | Handover checklist (WS-9) | PLANNED | D30 |
| REQ-PAPERS-01 | §4.7 | — | — | — | — | — | SUPERSEDED | D29, D37-2 |
| REQ-PAPERS-02 | §4.7 | AF §2 PDF access | TR §2.3 | assets (`PAPER_PDF`), paper_metadata | No binary column; private R2 | `test_0008_cms_content.py`, `test_0016_catalog_category_counts.py` | IMPLEMENTED (key prefix CR-24) | D22, D29 |
| REQ-PAPERS-03 | §4.7 | — | — | — | — | — | SUPERSEDED | D29, D37-2 |
| REQ-PAPERS-04 | §4.7 | — | — | — | — | — | SUPERSEDED | D29, D37-2 |
| REQ-PAPERS-05 | §4.7 | — | — | — | — | — | SUPERSEDED | D29, D37-2 |
| REQ-PAPERS-06 | §4.7 | AF §1 Previous papers | — | — | No listing (D36-5) | — | OPEN_DECISION (CR-24) | D29, D36-5, D42-1/D43-5 (planned) |
| REQ-PAPERS-07 | §4.7 | AF §2 PDF access | TR §2.3 | assets, paper_metadata | Access policy per resource | `cms-owner-api.test.js`, `papers.browse.sh` | IMPLEMENTED | D24, D25.2(3), D37-2 |
| REQ-CMS-01 | §4.11 | AF §4 Course/content upload | TR §4 T-9 | courses, images | Owner proof | `cms-owner-api.test.js`, `courses.browse.sh` | IMPLEMENTED | D25.1 |
| REQ-CMS-02 | §4.11 | AF §4 CMS | TR §4 T-9 | subjects, chapters, course_subjects | Version CAS | `test_0008_cms_content.py` | IMPLEMENTED | D25.1 |
| REQ-CMS-03 | §4.11 | AF §4 Course/content upload | TR §2.3 | assets, asset_objects | Signature/size checks, new key on replace | `cms-owner-api.test.js`, `resources.browse.sh`, `pdf_preflight` test | IMPLEMENTED | D11.4, D22, D25.2(1) |
| REQ-CMS-04 | §4.7 | AF §4 Course/content upload | TR §2.3 | assets, paper_metadata | Default Unpublished + Entitled | `papers.browse.sh` | IMPLEMENTED | D25.2(3), D37-2 |
| REQ-CMS-05 | §4.8 | AF §4 Mocks/questions | TR §4 T-9 | practice_questions | Owner proof | `cms-learn-api.test.js`, `practice.browse.sh`, `question-import.test.js` | IMPLEMENTED (CSV import approval CR-25) | D34-3 |
| REQ-CMS-06 | §4.9 | AF §4 Mocks/questions | TR §4 T-12 | mock_tests, mock_questions, mock_price_plans, course_mocks | Keys owner-only | `test_0009_practice_mocks_blog.py`, `mocks.browse.sh` | IMPLEMENTED | D23, D25.2(4), D34 |
| REQ-CMS-07 | §4.12 | AF §5 Checkout initiation | TR §6.5 | price_plans, mock_price_plans, orders | Immutable snapshot | `test_0010_orders_payments.py`, `admin-model.test.js` | IMPLEMENTED | D25.2(2), D33-5, D36-2 |
| REQ-CMS-08 | §4.11 | AF §4 Orders/entitlements, Announcements | TR §4 T-9 | entitlements, mock_entitlements, audit, blog_posts, announcements | Audit, reason required | `cms-owner-api.test.js`, `students.browse.sh`, `test_0015_announcements_public_metadata.py` | IMPLEMENTED (D44 extension PLANNED) | D25.1, D36-1, D44 |
| REQ-CMS-09 | §4.11 | AF §4 CMS | TR §6.2, §6.3 | owners, all cms | Owner + nonce on every request; Origin; upload rules | `cms-worker.test.js`, `owner-routing.test.js`, `admin-modules.test.js` | IMPLEMENTED | D20, D31.2 |
| REQ-CMS-10 | §4.11 | AF §4 (full journey) | TR §9 | all cms | — | hosted cms-dev journey (CL-07/CL-09/CL-12); production journey outstanding | PENDING_EXTERNAL_ACCEPTANCE (CR-49) | D25.1 |
| REQ-ANALYTICS-01 | §4.14–4.17 | AF §4 Analytics, Reviews, Feedback; AF §7 | TR §2.2, §6.7 | analytics_*, reviews, feedback, profiles (demographics) | 3-layer gate; aggregates; suppression <5 | `analytics-api.test.js`, `test_0017_owner_analytics.py`, `test_0018_d38_collection_gate.py`, `analytics.browse.sh` | IMPLEMENTED_DISABLED | D38 (D38-1…13) |

## 2. Branch-only requirements

| Requirement ID | PRD section | Application flow | Technical requirement | Data entities | Security controls | Tests | Implementation status | Decision IDs |
|---|---|---|---|---|---|---|---|---|
| REQ-ANALYTICS-02 | §4.14 | AF §4 Analytics (extended) | TR §2.2 | planned (WS-5) | Same D38 gates | none yet | PENDING_CLIENT_APPROVAL (CR-32) | D39 |
| REQ-SUPPORT-01 | §4.18 | AF §1 Help chat; AF §6 | TR §2.8, §4 T-7 | none | Isolated origin, sandboxed iframe, CSP | `help-chat.test.js`, `help.browse.sh` (branch) | PENDING_CLIENT_APPROVAL (CR-26) | D40 |

## 3. Non-functional requirements

| Requirement ID | PRD section | Application flow | Technical requirement | Data entities | Security controls | Tests | Implementation status | Decision IDs |
|---|---|---|---|---|---|---|---|---|
| NFR-01 | §5 | — | TR §8 | — | — | WS-8 | PENDING_CLIENT_APPROVAL (CR-07) | D27 |
| NFR-02 | §4.1 | — | TR §12 | — | — | `shell.test.js` | IMPLEMENTED | — |
| NFR-03 | — | — | TR §2, §12 | — | — | — | IMPLEMENTED | D30 |
| NFR-04 | — | — | TR §8 | — | — | — | OPEN_DECISION (CR-07) | D27 |
| NFR-05 | — | — | — | — | — | — | OUT_OF_SCOPE (historical 14-day delivery window; not a build requirement) | D8 |
| NFR-06 | — | — | TR §6.1, §6.3 | — | HSTS (zone), CSRF Origin, no-store | `build-config.test.js`; live header check 2026-10-15 | IMPLEMENTED | — |
| NFR-07 | — | — | TR §9, §12 | — | — | Full test gate | IMPLEMENTED | D16, D18, D30 |

## 4. Features without a REQ ID (traceability gaps)

These items have no REQ ID, so they cannot satisfy the Build Contract Gate ([BUILD_CONTRACT_INDEX.md](BUILD_CONTRACT_INDEX.md) §9) for new work until an ID is assigned through a decision.

| Feature | Status | Governing decisions | Gap |
|---|---|---|---|
| Announcements | IMPLEMENTED | D36-1 | Traced under REQ-WEB-01 / REQ-CMS-08; no own REQ ID |
| Automatic renewal | IMPLEMENTED_DISABLED | D33 | Traced under REQ-PAY-02 / REQ-CMS-07 |
| D32 auth limiter | IMPLEMENTED | D32 | Traced under REQ-ACC-01 |
| Phone OTP sign-in | IMPLEMENTED_DISABLED | D35, D37-4 | No REQ ID |
| Legal / privacy pages | IMPLEMENTED | D38-12 | No REQ ID (CR-29) |
| E-mail forwarding | OPEN_DECISION | — | No REQ ID, no decision (CR-27) |
| Model Question Sets module, homepage modules | PLANNED | D41, D42, D43-5/6 | No REQ ID (decision-scoped) |
| Reader no-print policy | PLANNED | D43-1…4 | Changes REQ-COURSE-03 acceptance; REQUIREMENTS.md amendment pending |
| Owner student directory | PLANNED | D44 | Extends REQ-CMS-08 |
| Realtime notifications | OUT_OF_SCOPE | D18.1 | — |

## 5. Orphan check

- **Every requirement has a status.** All 51 REQ IDs on `main` plus the 2 branch-only IDs appear above, as do NFR-01…07.
- **Every IMPLEMENTED or IMPLEMENTED_DISABLED requirement maps to at least one data entity or flow and one test**, except REQ-OPS-03, REQ-OPS-01 and NFR-03, whose evidence is operational, not unit tests.
- **Requirements with no valid test** are REQ-DASH-01 (OPEN_DECISION) and REQ-PAY-01 (PENDING_EXTERNAL_ACCEPTANCE). Each is tracked by a CR entry.
