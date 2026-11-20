# Client requirement traceability matrix (C01–C92) → G01–G34 — 2026-10-25

**Sources (private, not in this repository).** Client handover package received 2026-10-25, stored outside every Git repository
(`E:/DevData/financepsu-client-private/2026-10-25/`, SHA-256 per file in its `SHA256SUMS`):

| Key | Document | Precedence (gate spec) |
|---|---|---|
| INV | Invoice #2026-001 (11 Sep 2026) with deliverables and fee breakdown | 1 — contracted |
| WF | "Finance PSU Guide workflow" (client workflow; its second half is marked by the client as additional info drafted with ChatGPT) | 1 — agreed workflow |
| TR | Client meeting transcript (Telugu/English, 917 lines; speaker labels are unreliable, so statements are attributed by content) | 3 — requests vs suggestions |
| GATE | `FINANCE_PSU_HANDOVER_GATE.md` (34 gates, 2026-10-22) | acceptance spec |
| D-n | Later explicit client/owner approvals in `docs/DECISIONS.md` | 1 — supersede earlier wording |

**Numbering.** None of the four documents numbers requirements. C01–C92 were assigned by engineering on 2026-10-25 by reading
all four sources in full; the client must confirm the list (G02). Rows paraphrase the source; the source reference allows
checking against the original. Fees and personal contact details are deliberately not reproduced.

**Classes.** `CONTRACT` = invoice deliverable. `WORKFLOW` = agreed workflow (rows from the ChatGPT-drafted half that use
"can"/"example" wording are `WF-EXAMPLE`: implementation choices, not mandates). `REQUEST` = client asked for it in the
meeting. `OFFER` = engineering proposed it in the meeting; becomes scope only through a later decision. `DECISION` = scope
added or changed by a later approval. `COMMERCIAL` = commercial or process term, not software behaviour.

**Statuses** (gate spec): PASS = tested against the named production deployment with evidence; FAIL = reproducible defect;
NOT VERIFIED = missing production proof (development evidence is listed but never counts as PASS); NOT IMPLEMENTED;
NOT APPLICABLE. Production baseline today: Pages `137d252e` = `37146d6`, Neon ledger 18 applied, 0020 pending
(read-only plan 2026-10-25 09:02 UTC). Development (cms-dev) evidence = `tasks/evidence/cms-crud-e2e-2026-10-24/README.md`.

## A. Invoice deliverables (contracted)

| C | Requirement | Source | Class | Engineering ref | Implementation / evidence | Status | Gate |
|---|---|---|---|---|---|---|---|
| C01 | Responsive Home page | INV Website | CONTRACT | REQ-WEB-01, D42, D43 | PROD 2026-10-24 browser 1280×800 and 375×812: four modules in D43 order, no horizontal overflow | PASS (layout only; axe/keyboard under C28) | G06, G28 |
| C02 | Courses page | INV Website | CONTRACT | REQ-WEB-03, REQ-COURSE-01 | Pages exist; D42/D43 replaced the generic course list with the four modules; PROD course pages not walked | NOT VERIFIED | G06 |
| C03 | Mock Tests page | INV Website | CONTRACT | REQ-MOCK-01 | Module shows "Coming Soon" in PROD (0 published mocks, D34 client content) | NOT VERIFIED | G06, G11 |
| C04 | Blog page (listing + detail) | INV Website; WF structure | CONTRACT | REQ-WEB-05 | DEV CRUD + public sync passed (G23); PROD not walked | NOT VERIFIED | G23 |
| C05 | Support page | INV Website | CONTRACT | REQ-WEB-02 | WhatsApp link; not re-run | NOT VERIFIED | G24 |
| C06 | Login and Signup pages | INV Website | CONTRACT | REQ-ACC-01..03, D19 | Email/password + Google on both pages (D36-6); real-inbox verify/reset not run | NOT VERIFIED | G20 |
| C07 | Student Dashboard | INV Website; WF §6 | CONTRACT | REQ-DASH-01 | Implemented; no PROD student session run | NOT VERIFIED | G05 |
| C08 | My Courses | INV Website; WF §6.2 | CONTRACT | REQ-DASH-02, D33 | `my_courses()`; 0020 rehearsal on a restored PROD copy: 2 non-owner users see exactly their grants | NOT VERIFIED | G05 |
| C09 | My Mock Tests | INV Website; WF §6.3 | CONTRACT | REQ-DASH-03 | Implemented; no published mocks in PROD | NOT VERIFIED | G05, G11 |
| C10 | Profile / account | INV Website; WF structure | CONTRACT | REQ-DASH-04 | Implemented; not walked in PROD | NOT VERIFIED | G20 |
| C11 | Mobile-friendly, Bootstrap + lightweight JS | INV Website | CONTRACT | NFR-02, D18 | Self-hosted Bootstrap; homepage at 375 px PROD only | NOT VERIFIED (homepage only) | G28 |
| C12 | Course → book → chapter → topic structure | INV Courses | CONTRACT | REQ-COURSE-01, D42 | Reshaped by D42 into Subject → Chapter (C66); DEV CRUD passed (G09) | NOT VERIFIED | G09 |
| C13 | Private in-site PDF reader: page navigation, zoom, fullscreen | INV Courses; WF §8 | CONTRACT | REQ-COURSE-02, D43-1 | PDF.js reader `/library/read/`; PROD anonymous PDF request 401 (2026-10-24); no entitled PROD session yet | NOT VERIFIED | G05 |
| C14 | No normal download button | INV Courses; WF §8 | CONTRACT | D11.4, D43 | No Download/Print control; deterrence limits stated (D43-4) | NOT VERIFIED (needs entitled PROD session) | G05 |
| C15 | One active login session per account | INV Courses; INV fee line "Accounts & security" | CONTRACT | D20, D31.2 | Nonce claim + RLS; DEV owner session checked; stale nonce refused PSU01 on PROD copy (0020 rehearsal) | NOT VERIFIED | G03, G20 |
| C16 | MCQ practice | INV Mock tests | CONTRACT | REQ-MOCK-*, D23 | Practice engine; no PROD practice content | NOT VERIFIED | G11 |
| C17 | Mock tests with timing, autosave, scoring, results | INV Mock tests | CONTRACT | REQ-MOCK-01..05, D21 | SQL concurrency suites (418/418 on `f84bf29`); no hosted student attempt | NOT VERIFIED | G11 |
| C18 | Admin controls: questions, tests, course content, student access | INV Mock tests | CONTRACT | REQ-CMS-01..10, D25, D44 | DEV hosted CRUD 30/30 ops + entitlement grant/adjust/revoke (G09/G11/G19) | NOT VERIFIED | G08–G11, G17, G19 |
| C19 | Razorpay checkout for supported methods | INV Payments | CONTRACT | REQ-PAY-01, D37-3 | Built; TEST E2E blocked (Preview TEST keys rejected; owner to install fresh keys) | NOT VERIFIED | G13 |
| C20 | Server-side payment verification before access | INV Payments | CONTRACT | REQ-PAY-02, D11.1 | Only signed `payment.captured` + `status=="captured"` grants; SQL/vitest only | NOT VERIFIED | G13 |
| C21 | Automatic access after verified payment | INV Payments; WF §2, §5 | CONTRACT | REQ-PAY-03, D33 | Webhook → entitlement in one transaction; no hosted TEST run | NOT VERIFIED | G13 |
| C22 | Capacity target 10,000 concurrent users, verified by load test before launch at that scale | INV Project | CONTRACT | NFR-01, D27 (amended 4k–5k on the free tier) | Load test not run; D27 amendment needs client confirmation against the invoice figure | NOT VERIFIED | G30 |
| C23 | Scalable private cloud document storage | INV Project | CONTRACT | D22, D24 | Private R2; anonymous PDF 401 in PROD; no public bucket URL in JSON (2026-10-24) | NOT VERIFIED (R2 hash manifest not re-run) | G07, G26 |
| C24 | Requirements mapping, architecture, secure data model | INV fee line 1 | CONTRACT | `docs/*` (frozen D9–D12, amended) | Documents exist; this matrix completes the mapping; client signature pending | NOT VERIFIED | G02 |
| C25 | Account recovery (password reset) | INV fee line 3 | CONTRACT | REQ-ACC-03 | Built; DEV reset mail broken (dev SMTP key); PROD real inbox not run | NOT VERIFIED | G20 |
| C26 | Permissions: owner vs student, server-side | INV fee line 3 | CONTRACT | REQ-CMS-09, D31.3 | PROD anonymous admin API 401; SQL role suites; owner/student browser matrix not run in PROD | NOT VERIFIED | G05, G26 |
| C27 | Production deployment | INV fee line 7 | CONTRACT | D18, DEPLOYMENT.md | financepsuguide.com serves Pages `137d252e` (`37146d6`), byte-compared 2026-10-24 | PASS | G01 |
| C28 | Security checks | INV fee line 7 | CONTRACT | NFR-06, SECURITY.md | PROD headers (CSP, HSTS, X-Frame DENY, nosniff); gitleaks on PR diff 2026-10-25 clean; CF Web Analytics beacon blocked by CSP | NOT VERIFIED | G26 |
| C29 | Backups | INV fee line 7 | CONTRACT | D26, REQ-OPS-02 | Operator backups work (fresh encrypted backup + verified restore 2026-10-25); the scheduled Neon/R2 backup jobs have **never run** — `production-backup` environment and credentials absent | FAIL (automation) | G30 |
| C30 | Load testing | INV fee line 7 | CONTRACT | NFR-01, D27 | Not run | NOT VERIFIED | G30 |
| C31 | Source code handover | INV fee line 7; INV handover | CONTRACT | D30 | Private GitHub repo; `main` = reviewed `f84bf29` (2026-10-25); ownership transfer not done | NOT VERIFIED | G31, G34 |
| C32 | Administrator access handover | INV fee line 7; INV handover | CONTRACT | D30 | Owner account is the only `cms.owners` member (verified, read-only 2026-10-25); account inventory not acknowledged | NOT VERIFIED | G34 |
| C33 | Deployment setup handed over; standard, portable technologies | INV handover | CONTRACT | D18, D30 | DEPLOYMENT.md runbooks; client-owned accounts not yet transferred/acknowledged | NOT VERIFIED | G34 |
| C34 | Provider charges (domain, storage, gateway, email) billed by providers | INV commercial notes | COMMERCIAL | D27, D30 | Free-tier design; client owns provider accounts | NOT APPLICABLE (commercial) | G34 |
| C35 | New features or major scope changes discussed and approved before work | INV commercial notes | COMMERCIAL | DECISIONS.md change log | Every post-freeze change carries a D-number with client/owner approval | NOT APPLICABLE (process) | G02 |

## B. Agreed workflow

| C | Requirement | Source | Class | Engineering ref | Implementation / evidence | Status | Gate |
|---|---|---|---|---|---|---|---|
| C36 | Header: logo links to Home | WF §1 | WORKFLOW | REQ-WEB-01 | Implemented; not re-run | NOT VERIFIED | G06 |
| C37 | Header items: Courses, Mock Tests, Blog, Support/Chat, Login/Signup | WF §1 | WORKFLOW | REQ-WEB-01, D42/D43 | Navigation reshaped around the four modules (D42/D43); PROD header not audited item by item | NOT VERIFIED | G06 |
| C38 | Support/Chat redirects to the official WhatsApp group | WF §1; TR L590–593 | WORKFLOW | REQ-WEB-02 | Link present; destination not verified | NOT VERIFIED | G24 |
| C39 | Purchase path: listing → details → plan/duration → Enroll Now → login/signup → payment → dashboard | WF §2, §5 | WORKFLOW | REQ-COURSE-03, REQ-PAY-01..03 | PROD has 0 active price plans, so the path cannot complete; DEV plan CRUD passed, TEST checkout blocked | NOT VERIFIED | G12, G13 |
| C40 | Enroll Now when signed out goes to login/signup, then back to payment | WF §5 | WORKFLOW | REQ-PAY-01 | Implemented; not run hosted | NOT VERIFIED | G13 |
| C41 | Payment methods UPI, credit/debit card, net banking, wallet | WF §5 | WORKFLOW | REQ-PAY-01 | Provided by Razorpay Standard Checkout; depends on the client's Razorpay account activation | NOT VERIFIED | G13, G14 |
| C42 | Course card content (thumbnail, name, short description, price, duration, counts, View Details, Enroll Now) | WF §3 ("can contain") | WF-EXAMPLE | D36-2/3 | Real values only; no plan → "Pricing to be announced" | NOT VERIFIED | G06, G12 |
| C43 | Course detail content incl. validity options (example 3/6/12 months) | WF §4 (example) | WF-EXAMPLE | REQ-COURSE-03 | Durations are owner-defined plans; none in PROD | NOT VERIFIED | G12 |
| C44 | Dashboard overview of purchases | WF §6.1 | WORKFLOW | REQ-DASH-01 | Implemented | NOT VERIFIED | G05 |
| C45 | Dashboard progress %, completed topics, recently accessed | WF §6.1 ("can show") | WF-EXAMPLE | D36-4 | Out of scope by approved decision D36-4 (no progress tracking) | NOT APPLICABLE (D36-4) | — |
| C46 | Only purchased courses and mock tests are accessible to that student | WF §6.2–6.3 | WORKFLOW | D24, REQ-COURSE-02 | SQL predicates; PROD copy: non-owner access unchanged by 0020, 0 users with readable assets | NOT VERIFIED (no entitled PROD session) | G05 |
| C47 | Purchased course opens as a digital book: subject/book → chapter → PDF | WF §7 | WORKFLOW | D42 | Reshaped into Study Material Subject → Chapter → items (C66–C68) | NOT VERIFIED | G09 |
| C48 | Mock test listing, details, purchase | WF structure | WORKFLOW | REQ-MOCK-01, REQ-PAY-01 | Mock plans + checkout built; no published mocks/plans in PROD | NOT VERIFIED | G11, G12 |

## C. Meeting transcript

| C | Requirement | Source | Class | Engineering ref | Implementation / evidence | Status | Gate |
|---|---|---|---|---|---|---|---|
| C49 | Hero section: engineering offered two options (animated coded hero vs owner-replaceable image); client to see both previews before choosing | TR L40–59, L266–312, L578–582 | REQUEST → DECISION | D48 (approved 2026-10-22) | Owner-managed hero image + module cards, migration 0021; DEV hosted edit → public without redeploy | NOT VERIFIED (not released) | G22 |
| C50 | Owner can change homepage imagery over time without code changes | TR L233–246, L257–269 | REQUEST → DECISION | D48 | Same as C49 | NOT VERIFIED (not released) | G22 |
| C51 | "Show password" control on password fields | TR L78–80 (agreed as a minor-checklist item) | REQUEST | — (no REQ/D) | Absent in PROD (code check 2026-10-25). Built 2026-10-25 on `feat/show-password` `ef07600`, PR #2: vitest 1008/1008, real-browser check at 375/1280 px; not released | NOT VERIFIED (not released) | G20, G28 |
| C52 | Email sign-up requires verifying the emailed link, then signing in | TR L88–108 | REQUEST (accepted standard flow) | REQ-ACC-02, D19 | Implemented | NOT VERIFIED | G20 |
| C53 | Continue with Google | TR L83–100, L841–862 | REQUEST | D14, D19, D36-6 | DEV owner Google login twice | NOT VERIFIED (PROD) | G20 |
| C54 | Owner sees registered students in admin | TR L112–121 | REQUEST | D44, REQ-CMS-08 | Students tab; DEV directory reconciles with SQL | NOT VERIFIED (PROD) | G17 |
| C55 | Search students | TR L175–176 | REQUEST | D44 | DEV search passed | NOT VERIFIED (PROD) | G17 |
| C56 | Clicking "New registrations today" lists today's registrations | TR L151–167 | REQUEST | D44, REQ-ANALYTICS-01 | DEV counts 0 = SQL 0; tile click-through not run | NOT VERIFIED | G18 |
| C57 | Clicking "Total verified students" lists all verified students | TR L168–178 | REQUEST | D44, REQ-ANALYTICS-01 | DEV 5 = SQL 5 (owner excluded); click-through not run; same payload also reports 6 incl. owner | NOT VERIFIED | G18 |
| C58 | Exclude the owner from student counts | GATE G17/G18 (client question) | DECISION NEEDED | D44 | Directory "all" includes the owner today | NOT VERIFIED (client to decide) | G17 |
| C59 | Analytics: daily visitors and audience profile (engineering described "demographics/age groups") | TR L115 | OFFER → DECISION | D38 (opt-in, aggregate, self-reported only) | Collection OFF in PROD until privacy wording is approved | NOT VERIFIED | G18, G27 |
| C60 | Capture students' mobile numbers so the owner can reach registered users | TR L179–198 | REQUEST | D35 (link + verify) | Built, hidden and fail-closed (D37-4); using numbers for outreach needs consent wording | NOT VERIFIED (provider + privacy) | G21, G27 |
| C61 | Sign-in by phone OTP | TR L188–190 | REQUEST | D35, D37-4 | Built, hidden; MSG91 + DLT not activated by the client | NOT VERIFIED (client dependency) | G21 |
| C62 | Website receptionist / chatbot answering from site knowledge | TR L199–204, L589–602, L823 | OFFER (complimentary) | D40 (branch only) | Built on `feature/help-chat`; not in the release candidate; client said features later ("first what we need", L596–597); privacy sign-off pending | NOT IMPLEMENTED (in release) | G24, G27 |
| C63 | Owner edits course text and images, prices, blogs and mock tests | TR L229–235 | REQUEST | REQ-CMS-01..08 | DEV hosted CRUD passed | NOT VERIFIED (PROD) | G09–G12, G23 |
| C64 | Site organised as four independent main modules, no generic "course" | TR L369–376, L755 | REQUEST | D42, D43-5 | PROD homepage shows the four modules in order (2026-10-24) | PASS (structure) | G06 |
| C65 | Remove "Popular courses" from the homepage | TR L355–396 | REQUEST | D42 | Removed (code comment D42, `learn.js`); PROD homepage shows modules only | NOT VERIFIED (not re-audited today) | G06 |
| C66 | Module 1 — 130+ Previous Papers as a folder-style list of named PDFs | TR L377–490, L556–586 | REQUEST | D29, D37-2, REQ-CMS-04 | DEV upload/publish/list/archive passed; PROD "Coming Soon", no papers uploaded (client content) | NOT VERIFIED (client content) | G08 |
| C67 | Previous Papers named by exam (owner renames before upload) | TR L411–413, L558–559 | REQUEST | REQ-CMS-04 | Name-only upload with optional organisation/exam/year | NOT VERIFIED | G08 |
| C68 | Papers locked (name + lock symbol) until paid; open after payment | TR L482–486 | REQUEST | D29 (access tier Open), REQ-PAPERS-07, D25.2 | Per-paper policy Public/Signed-in/Entitled exists; per-paper purchase does not | NOT IMPLEMENTED (conflicts with D29 — client decision required) | G08, G12 |
| C69 | Price per paper ₹10 (₹9 also mentioned) | TR L483–485 | REQUEST | — | No per-paper price; open reconciliation named in GATE | NOT IMPLEMENTED (client decision required) | G12 |
| C70 | Papers viewable only — no download, no print | TR L486 | REQUEST | D43 | Reader has no Print/Download (D43 supersedes D15 print) | NOT VERIFIED (entitled PROD session) | G05 |
| C71 | Module 2 heading "Subject-wise study material" (knowledge portal) | TR L437–446, L492–497 | REQUEST | D42 | "Subject-wise material" wording present in code | NOT VERIFIED (PROD wording) | G06 |
| C72 | Study material: Subject → Chapter | TR L460–551 | REQUEST | REQ-CMS-02, D42 | DEV subject/chapter CRUD passed | NOT VERIFIED (PROD) | G09 |
| C73 | Each chapter has Summary notes (2–3 pages), MCQs, Mind map | TR L510–555, L605–620 | REQUEST | REQ-CMS-03 | Same upload path; summary/mind-map types not uploaded individually in DEV; no client content yet | NOT VERIFIED (client content) | G09 |
| C74 | Chapter shown as a folder that expands to the three item types | TR L607 | REQUEST | D42 | Chapter page lists items by type | NOT VERIFIED | G09 |
| C75 | Module 3 — Model Question Sets per exam ("for AAI Junior Executive"), 30 topic sets | TR L634–699 | REQUEST | D41, D45 | PROD: 26 published + 2 draft, placeholders for missing topics; Topics 29/30 to be published by the owner | NOT VERIFIED (G07 hashes not re-run today) | G07, G10 |
| C76 | Upload the client's AAI files into Module 3 immediately | TR L787–794 | REQUEST | D36-7, D41 | 28 of the supplied files in PROD (26 published); hash match 28/28 on 2026-10-14 | NOT VERIFIED (re-hash pending) | G07 |
| C77 | Owner adds new exam folders over time (BHEL, NMDC, …) with 30–40 sets each | TR L700–724 | REQUEST | D48-6 | Exam-folder helper; DEV hosted create/publish/archive passed | NOT VERIFIED (not released) | G10 |
| C78 | Module 4 — Mock Tests per running exam → subjects → Mock 1…N | TR L748–786 | REQUEST | REQ-MOCK-*, D34 | Engine built; client supplies content; none published | NOT VERIFIED (client content) | G11 |
| C79 | New mock exams added as exams are announced | TR L778–782 | REQUEST | REQ-CMS-06 | DEV mock CRUD passed | NOT VERIFIED | G11 |
| C80 | Owner-updatable exam notification bar at the top | TR L567–577, L890–896 | REQUEST → DECISION | D36-1 announcements | `announce-strip`; DEV create/publish/unpublish passed | NOT VERIFIED (PROD) | G23 |
| C81 | The notification bar scrolls continuously (like government exam sites) | TR L574–577 | REQUEST | D36-1 (strip; motion not specified) | Strip is static and wraps; a scrolling bar needs a pause control (WCAG 2.2.2) | NOT IMPLEMENTED (client to confirm) | G22, G28 |
| C82 | Bar text such as "Start your finance career with us"; "Join" opens the WhatsApp group | TR L897–899 | REQUEST (text to be decided) | D36-1 (link field) | Owner enters text/link in CMS | NOT VERIFIED (client text) | G23 |
| C83 | No intrusive pop-ups | TR L569–573 | REQUEST | D38-2 (small non-blocking banner) | Analytics consent is a small banner; no modal pop-ups | NOT VERIFIED | G28 |
| C84 | Short "FP" brand mark; client supplies the final design | TR L742–746 | REQUEST | D47 favicon | Favicon built (D47, not released); final mark from the client | NOT VERIFIED (client asset) | G25 |
| C85 | Email forwarding support@ and info@ the domain | TR L817–818 | REQUEST | — | Not configured/verified | NOT VERIFIED | G24 |
| C86 | Razorpay account and API keys working | TR L805–874 | REQUEST | REQ-PAY-*, D47 secret gate | Key generation failed in the meeting; PROD secret names present, mode/values unverified | NOT VERIFIED (client account) | G13, G14 |
| C87 | Website stays fast as content grows | TR L843–847 | REQUEST | NFR-01 | Static pages + Workers; no PROD performance run | NOT VERIFIED | G30 |
| C88 | Handover of the GitHub code; later changes by any developer or under a maintenance arrangement | TR L237–261 | COMMERCIAL | D30 | Repository private; transfer not done | NOT VERIFIED | G34 |
| C89 | Remaining fee settled at final handover | TR L803–887 | COMMERCIAL | — | Engineering does not track payments | NOT APPLICABLE (commercial) | — |

## D. Later approved decisions not named in the sources

| C | Requirement | Source | Class | Engineering ref | Implementation / evidence | Status | Gate |
|---|---|---|---|---|---|---|---|
| C90 | Owner has free access to all published content (no payment) | D46 (2026-10-17) | DECISION | migration 0020 | 2026-10-25: fresh backup, verified restore, forward + rollback rehearsal on the PROD copy (owner 0/26 → 26/26, non-owners unchanged); production APPLY not authorized yet | NOT VERIFIED (not applied) | G04 |
| C91 | Technical SEO: sitemap, canonical host, descriptions, favicon, Pages hosts noindex | D47 (2026-10-20) | DECISION | `e77cbc2` on `main` | PROD 2026-10-24: sitemap 404, favicon 404, no canonical | FAIL (PROD; fix built, not deployed) | G25 |
| C92 | Refund policy complete and accurate (Section 2) | GATE G15 | DECISION NEEDED | `public/refund-policy/` | PROD §2 ends "Please include:" with no list | FAIL (client wording required) | G15, G16 |

## E. Totals and reconciliations

| Status | Count | Rows |
|---|---|---|
| PASS | 3 | C01, C27, C64 |
| FAIL | 3 | C29, C91, C92 |
| NOT VERIFIED | 78 | all others not listed here |
| NOT IMPLEMENTED | 4 | C62, C68, C69, C81 |
| NOT APPLICABLE | 4 | C34, C35, C45, C89 |
| **Total** | **92** | |

Most NOT VERIFIED rows have development evidence; they become PASS only through the production steps in the gate
(release approvals, an entitled test-student session, TEST checkout, client content).

**Client decisions required before code changes (gate "open reconciliation" plus items found here):**
1. Previous Papers access and price (C68, C69): TR asks lock-until-paid at ₹10/₹9 per paper; D29 says access tier Open and
   no per-paper purchase exists. Choose: keep Open, per-paper purchase (new feature), or a paid Previous Papers plan.
2. Print policy — **resolved**: TR L486 (no download/print) matches D43 (2026-10-15), which superseded D15.
3. Scrolling notification bar (C81): confirm motion is wanted; if so it ships with a pause control.
4. Owner in student counts (C58).
5. Capacity figure (C22): invoice 10,000 vs D27's free-tier 4k–5k amendment — confirm which is the acceptance target.
6. Phone numbers for outreach (C60): consent and privacy wording before any marketing use.
7. Chatbot/receptionist (C62): optional; in or out of handover scope.

**Engineering gap that needed no client decision:** C51 show-password control (agreed in the meeting) — built and
reviewed in PR #2 (2026-10-25), awaiting a release.

## Update — 2026-10-26 22:45 IST (security remediation)

These rows supersede the 2026-10-25 status for the listed items only. Evidence: `tasks/security-audit-2026-10-26.md`
§8–9, `tasks/ci-cd-evidence-2026-10-26.md`, `tasks/hsts-hardening-plan-2026-10-26.md`. Nothing was deployed.

| ID | Status | Change |
|---|---|---|
| C28 Security checks | NOT VERIFIED (PROD) | Dependency audits 0 (npm, pip reference + operator); gitleaks history/tree 0 after triage; PROD headers/CSP/CORS/CSRF/access control verified read-only; HSTS 30 d open (staged plan, owner); R1 key mode open. Code/tooling results are not a production sign-off |
| C29 Backups | NOT VERIFIED | Checksums, write-once manifests, verify/verified restore implemented (PR #9) and rehearsed on dev 7/7; 0/13 owner credentials; no real backup, restore or schedule |
| C39 Purchase path | NOT VERIFIED (unchanged) | 0 production price plans (read-only 2026-10-26) |
| C41 Payment methods | NOT VERIFIED (unchanged) | LIVE keys refused by the D47/D48 releases (`RAZORPAY_ALLOW_LIVE="false"`) until the LIVE activation release |
| C86 Razorpay keys working | NOT VERIFIED | Key mode UNVERIFIED (owner `rzp_key_check.py`); secret names present |
| C91 Technical SEO | FAIL (PROD) | Release `2d9c6c9` (D47 + live-off) prepared, dry run OK, not deployed |

## Update — 2026-10-26 23:10 IST (release decisions)

| ID | Status | Change |
|---|---|---|
| C28 Security checks | NOT VERIFIED (PROD) | PRs #8–#11 merged after exact-head CI + secret scans; LIVE fail-closed verified at runtime on the D47 tree; HSTS Stage A approved, not applied; `main` lacks an enforced required check |
| C29 Backups | NOT VERIFIED | integrity code on `main`; schedules disabled until secrets + real backup/restore |
| C41 / C86 Razorpay | NOT VERIFIED | LIVE refused in the release configuration; key mode UNVERIFIED; no LIVE payments, no price plans |
| C91 Technical SEO | FAIL (PROD) | D47 `2d9c6c9` NO-GO pending key mode + authorization |
| C88 Handover | NOT VERIFIED | not certified (owner instruction 2026-10-26) |
