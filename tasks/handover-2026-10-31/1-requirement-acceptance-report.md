# Requirement acceptance report, 2026-10-31

**Verdict: not accepted.** This is an engineering status record, not a certification. Source rows: `tasks/client-traceability-matrix-2026-10-25.md` and `tasks/handover-gate-matrix-2026-10-24.md`. The client's private documents were not available on this computer, so wording comes from those matrices and was not re-checked against the originals.

**How to read a status.** PASS means observed against production today, anonymously. Development runs, mocks and unit tests never make a PASS. CLIENT APPROVAL means the next step is a client decision or client content. N/A marks commercial or descoped rows, which the requested statuses don't cover. Rows that need a signed-in production student stay NOT VERIFIED because no production test student exists (owner decision 2026-10-26).

**Deployment identity.** Production content matches D47 `1d9091b5`, but that identity is not confirmed through Cloudflare.

| Status | C01–C92 | G01–G34 |
|---|---|---|
| PASS | 8 | 1 |
| PARTIAL | 21 | 16 |
| NOT VERIFIED | 39 | 10 |
| CLIENT APPROVAL | 19 | 6 |
| FAIL | 1 | 1 |
| N/A | 4 | 0 |
| **Total** | **92** | **34** |

## Client requirements C01–C92

| ID | Requirement | Current implementation | Test evidence | Production status | Owner action | Status |
|---|---|---|---|---|---|---|
| C01 | Responsive Home page | Static homepage with four modules | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 200, no overflow, axe 0 | Live (D47) | None | **PASS** |
| C02 | Courses page | Public page, AAI bundle card | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 200, no overflow, axe 0 | Live; shows one bundle, no price | Set prices when decided | **PASS** |
| C03 | Mock Tests page | Page and engine built | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: page says tests are being prepared | Live, no published tests | Supply mock content | **PARTIAL** |
| C04 | Blog listing and detail | Page and CMS built | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 'Articles are coming soon'. cms-dev hosted run 2026-10-24, not production | Live, no articles | Publish articles | **PARTIAL** |
| C05 | Support page | Header and footer open a WhatsApp link | Link present on every page; destination not opened | Live | Confirm the destination is correct | **NOT VERIFIED** |
| C06 | Login and Signup pages | Email/password and Google on both | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: both render with Google; real sign-up not run | Live | Provide a test inbox and approve a test student | **PARTIAL** |
| C07 | Student Dashboard | Implemented | Anonymous redirect to login confirmed. No entitled production student session has ever been run | Live, unproven with a student | Approve a test student | **NOT VERIFIED** |
| C08 | My Courses | my_courses() | Anonymous redirect confirmed; 0020 rehearsal on a production copy. No entitled production student session has ever been run | Live, unproven | Approve a test student | **NOT VERIFIED** |
| C09 | My Mock Tests | Implemented | Anonymous redirect confirmed; no published mocks | Live, unproven | Supply mock content | **NOT VERIFIED** |
| C10 | Profile / account | Implemented | Not walked with a session | Live, unproven | Approve a test student | **NOT VERIFIED** |
| C11 | Mobile-friendly with Bootstrap and light JS | Self-hosted layout on Bootstrap 5.3 | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 16 pages, 0 overflow at 375 px. No real phone, no signed-in pages | Live | Check on a real phone during UAT | **PARTIAL** |
| C12 | Course, book, chapter, topic structure | Reshaped by D42 into Subject then Chapter | cms-dev hosted run 2026-10-24, not production | Live; owner check pending | Walk through in UAT | **PARTIAL** |
| C13 | Private PDF reader: pages, zoom, fullscreen | PDF.js reader | Anonymous PDF 401 today. Paid-student reader passed on cms-dev 2026-10-26 | Live, unproven in production | Approve a test student | **NOT VERIFIED** |
| C14 | No normal download button | No Download or Print control | cms-dev browser 2026-10-26. No entitled production student session has ever been run | Live, unproven | Approve a test student | **NOT VERIFIED** |
| C15 | One active login session per account | Nonce claim and RLS (D20) | SQL suites; stale nonce refused on a production copy | Live, unproven in browser | Sign in on two devices in UAT | **NOT VERIFIED** |
| C16 | MCQ practice | Practice engine | SQL and unit suites; no production content | No content | Supply practice content | **NOT VERIFIED** |
| C17 | Mock tests: timing, autosave, scoring, results | Engine with row locks (D21) | SQL concurrency suites, 418/418 on a13a1d0. No hosted attempt | No content | Supply mock content; then run one attempt | **NOT VERIFIED** |
| C18 | Admin controls for questions, tests, content, access | CMS | cms-dev hosted run 2026-10-24, not production, 30/30 operations | Production owner check pending | Walk through in UAT | **PARTIAL** |
| C19 | Razorpay checkout | Standard Checkout | Unit and SQL only. TEST run blocked: cms-dev TEST keys rejected | 503 on checkout today; 0 plans | Install fresh TEST keys | **NOT VERIFIED** |
| C20 | Server verification before access | Signed payment.captured and status captured only | SQL and Vitest only | Not exercised | Install fresh TEST keys | **NOT VERIFIED** |
| C21 | Automatic access after verified payment | Webhook grants in one transaction | SQL and Vitest only | Not exercised | Install fresh TEST keys | **NOT VERIFIED** |
| C22 | 10,000 concurrent users, load-tested before launch at that scale | Static pages and Workers; loadtest tooling | Not run. D27 amended the figure to 4k-5k on the free tier | Unproven | Choose the target; approve the test and any Workers Paid cost | **CLIENT APPROVAL** |
| C23 | Scalable private document storage | Private R2 | Anonymous PDF 401 today; catalog has no storage key or signed URL. R2 hash manifest not re-run | Live | None until hash re-run | **PARTIAL** |
| C24 | Requirements mapping, architecture, secure data model | docs/ and this report | Documents exist; client has not signed the mapping | n/a | Confirm the C and G lists | **CLIENT APPROVAL** |
| C25 | Account recovery | Reset page and flow | Reset page 200 today. Real inbox not run; dev mail key broken | Live, unproven | Fix dev Brevo key or provide a test inbox | **NOT VERIFIED** |
| C26 | Owner vs student permissions, server-side | Worker gate and SQL roles | Anonymous admin 401 today; cross-origin write 403; student refused in SQL and mock. No production student session | Live | Approve a test student | **PARTIAL** |
| C27 | Production deployment | Cloudflare Pages | Content matches D47 1d9091b5 (13 pages, 10 assets, normalized). Deployment identity needs Cloudflare login | Live | Run wrangler login | **PARTIAL** |
| C28 | Security checks | Headers, CSP, audits, scans | See security report. HSTS Stage A and branch protection open | Live | Apply HSTS Stage A; protect main | **PARTIAL** |
| C29 | Backups | Integrity tooling; schedules disabled | Operator backup and verified restore 2026-10-25; dev rehearsal 7/7. 0/13 owner credentials; no scheduled run | Not automated | Create backup credentials | **NOT VERIFIED** |
| C30 | Load testing | loadtest tooling | Not run | Unproven | Same decision as C22 | **NOT VERIFIED** |
| C31 | Source code handover | Private GitHub repo | Repo current; PR #15 draft; ownership not transferred | Not transferred | Name the receiving account | **NOT VERIFIED** |
| C32 | Administrator access handover | Owner is the only cms.owners member (2026-10-25) | Inventory not acknowledged | Not acknowledged | Acknowledge the inventory | **NOT VERIFIED** |
| C33 | Deployment setup handed over | DEPLOYMENT.md runbooks; D47/D48 scripts assume Windows paths | Client-owned accounts not acknowledged | Not acknowledged | Acknowledge accounts | **NOT VERIFIED** |
| C34 | Provider charges billed by providers | Commercial term | Not software behaviour | n/a | None | **N/A** |
| C35 | Scope changes approved first | Decision log | D51 still needs client confirmation | n/a | Confirm D51 | **N/A** |
| C36 | Logo links to Home | Header brand link | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: present on every page | Live | None | **PASS** |
| C37 | Header: Courses, Mock Tests, Blog, Support, Login/Signup | Header, plus Home and Study Materials | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: all items present | Live | None | **PASS** |
| C38 | Support goes to the official WhatsApp group | wa.me link to a number | Link opens a number, not a group invite. Number differs from the one on the unused artwork | Live | Supply the verified number or group link | **CLIENT APPROVAL** |
| C39 | Purchase path to dashboard | Built | Cannot complete: 0 plans (read-only 2026-10-26); TEST blocked | Blocked | Set prices; install TEST keys | **NOT VERIFIED** |
| C40 | Enroll when signed out returns to payment | Implemented | Not run hosted | Unproven | Same as C39 | **NOT VERIFIED** |
| C41 | UPI, card, net banking, wallet | Razorpay Standard Checkout | Depends on the client's Razorpay account; LIVE off in D47 source | Not active | Complete Razorpay activation separately | **CLIENT APPROVAL** |
| C42 | Course card content | Real values only | Public card has no price; plan values not exercised in production | Live | Set prices | **PARTIAL** |
| C43 | Course detail validity options | Owner-defined plans | None in production | No plans | Set durations and prices | **CLIENT APPROVAL** |
| C44 | Dashboard overview of purchases | Implemented | No entitled production student session has ever been run | Unproven | Approve a test student | **NOT VERIFIED** |
| C45 | Progress percentage on dashboard | Out of scope by D36-4 | Approved decision | n/a | None | **N/A** |
| C46 | Students reach only what they bought | SQL predicates | cms-dev API and browser 2026-10-26: paid 200, unpaid/expired/revoked 404. No entitled production student session has ever been run | Live, unproven | Approve a test student | **NOT VERIFIED** |
| C47 | Purchased course opens as digital book | Subject, Chapter, items | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **NOT VERIFIED** |
| C48 | Mock listing, details, purchase | Built | No published mocks or plans | No content | Supply content and prices | **NOT VERIFIED** |
| C49 | Hero: animated coded vs replaceable image, client to choose | D48 image control, plus PR #15 HTML hero | D48 passed on cms-dev. PR #15 local tests and screenshots. Neither is live | Not live | Compare screenshots; authorize releases | **CLIENT APPROVAL** |
| C50 | Owner changes homepage imagery without code | D48 Homepage tab; 0021 recorded as applied | cms-dev hosted run 2026-10-24, not production; UI mock today, a13a1d0 | Not live | Authorize D48 | **PARTIAL** |
| C51 | Show password control | In D48, not in D47 | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: absent. UI mock on a13a1d0: present at 3 widths | Not live | Authorize D48 | **PARTIAL** |
| C52 | Email sign-up needs verified link | Implemented | Real inbox not run | Unproven | Provide a test inbox | **NOT VERIFIED** |
| C53 | Continue with Google | Neon Auth provider | Button renders in production. Owner Google login on dev only | Live, unproven | Sign in with Google in UAT | **PARTIAL** |
| C54 | Owner sees registered students | Students tab | cms-dev hosted run 2026-10-24, not production. Anonymous 401 in production today | Owner check pending | UAT | **PARTIAL** |
| C55 | Search students | Students tab | cms-dev hosted run 2026-10-24, not production | Owner check pending | UAT | **PARTIAL** |
| C56 | 'New registrations today' lists them | Tile and directory | Count matches SQL on dev; click-through not run | Unproven | UAT | **NOT VERIFIED** |
| C57 | 'Total verified students' lists them | Tile and directory | Count matches SQL on dev; click-through not run | Unproven | UAT | **NOT VERIFIED** |
| C58 | Exclude owner from student counts | Directory 'all' includes the owner | Decision outstanding | Open | Decide | **CLIENT APPROVAL** |
| C59 | Visitors and audience analytics | Opt-in, aggregate (D38); collection off | Off in release config; privacy wording not approved | Off | Approve privacy wording | **CLIENT APPROVAL** |
| C60 | Capture mobile numbers to reach users | Built, hidden, fail-closed | No consent wording or provider | Hidden | Decide; approve consent wording | **CLIENT APPROVAL** |
| C61 | Phone OTP sign-in | Built, hidden | MSG91 and DLT not active | Hidden | Activate MSG91 and DLT, with separate consent | **CLIENT APPROVAL** |
| C62 | Receptionist chatbot | Branch only, not in release | Optional; privacy sign-off pending | Not in release | Say in or out of scope | **CLIENT APPROVAL** |
| C63 | Owner edits course text, images, prices, blogs, mocks | CMS | cms-dev hosted run 2026-10-24, not production | Owner check pending | UAT | **PARTIAL** |
| C64 | Four independent modules, no generic course | D42/D43 homepage | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 4 modules in order | Live | None | **PASS** |
| C65 | Remove Popular courses | Removed | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: text absent | Live | None | **PASS** |
| C66 | 130+ Previous Papers as folder-style named PDFs | Upload and list built | Passed on dev. Module shows Coming Soon; papers not uploaded | No content | Upload the 130+ papers | **CLIENT APPROVAL** |
| C67 | Papers named by exam | Name-only upload with optional details | Dev only | No content | Rename, then upload | **NOT VERIFIED** |
| C68 | Papers locked until paid | Per-paper purchase does not exist; conflicts with D29 | Client transcript vs D29 | Not implemented | Choose Open, per-paper purchase or a plan | **CLIENT APPROVAL** |
| C69 | Price per paper Rs 10 (Rs 9 also mentioned) | No per-paper price | Not implemented | Not implemented | Decide the price | **CLIENT APPROVAL** |
| C70 | Papers viewable only | Reader has no Print or Download | No papers in production | Unproven | Check after upload | **NOT VERIFIED** |
| C71 | Module 2 heading 'Subject-wise study material' | 'Subject-wise' wording on the library | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 'Subject-wise MCQs, summaries and mind maps'; not the exact phrase | Live | Confirm the wording | **PARTIAL** |
| C72 | Study material: Subject then Chapter | CMS | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **NOT VERIFIED** |
| C73 | Each chapter: Summary notes, MCQs, Mind map | Same upload path | No client content; summary and mind-map types not uploaded individually | No content | Supply content | **CLIENT APPROVAL** |
| C74 | Chapter expands to the three item types | Chapter page lists by type | Not walked with content | Unproven | Check after upload | **NOT VERIFIED** |
| C75 | Module 3: AAI Model Question Sets, 30 topic sets | Published AAI sets | Catalog lists 26 today; page loads. Topic 28 AAI Manager vs Junior Executive discrepancy open | Live, 26 published | Publish Topics 29/30; resolve Topic 28 | **PARTIAL** |
| C76 | Upload the client's AAI files | 28 supplied, 26 published | Hash match 28/28 on 2026-10-14; not re-run | Live | Owner re-hash when R2 access exists | **NOT VERIFIED** |
| C77 | Owner adds exam folders | Helper in D48 | cms-dev hosted run 2026-10-24, not production; not released | Not live | Authorize D48 | **PARTIAL** |
| C78 | Module 4: exam, subject, Mock 1..N | Engine built | No content | No content | Supply content | **CLIENT APPROVAL** |
| C79 | New mock exams over time | Mock CRUD | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **NOT VERIFIED** |
| C80 | Owner-updatable notification bar | Announcements | cms-dev hosted run 2026-10-24, not production. None published in production | Live, empty | Publish one in UAT | **PARTIAL** |
| C81 | Bar scrolls continuously | Static; scrolling needs a pause control | Not implemented | Not implemented | Confirm motion is wanted | **CLIENT APPROVAL** |
| C82 | Bar text; Join opens WhatsApp group | Owner enters text and link | Awaiting wording and link | Open | Supply text and link | **CLIENT APPROVAL** |
| C83 | No intrusive pop-ups | Small non-blocking banner only | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: no modal on 10 public pages | Live | None | **PASS** |
| C84 | Short FP mark; client supplies final design | FP mark and favicon live | Favicon 200 today; final mark not supplied | Interim | Supply the final mark or accept FP | **CLIENT APPROVAL** |
| C85 | Email forwarding support@ and info@ | Provider forwarding MX and SPF in DNS | MX and SPF present today; delivery not tested | Unproven | Send a test mail to both | **NOT VERIFIED** |
| C86 | Razorpay account and keys working | Secret names present | Key mode unverified; LIVE off in source | Unproven | Run rzp_key_check.py; install TEST keys | **NOT VERIFIED** |
| C87 | Stays fast as content grows | Static pages, edge cache | No production performance run | Unproven | Same decision as C22 | **NOT VERIFIED** |
| C88 | GitHub handover; later changes by any developer | Private repo | Not transferred | Not transferred | Name the receiving account | **NOT VERIFIED** |
| C89 | Remaining fee at final handover | Commercial term | Engineering does not track payments | n/a | Owner's own process | **N/A** |
| C90 | Owner free access to all published content | 0020 (D46) | Recorded applied and accepted 2026-10-25; not re-run today | Recorded live | Check 26 PDFs open in UAT | **NOT VERIFIED** |
| C91 | SEO: sitemap, canonical, descriptions, favicon, Pages hosts noindex | D47 | Today: sitemap 200, favicon 200, one canonical on public pages, pages.dev x-robots noindex | Live | None | **PASS** |
| C92 | Refund policy complete (Section 2) | Page live; wording incomplete | Today: Section 2 still ends at 'Please include:' | FAIL in production | Supply the missing list | **FAIL** |

## Acceptance gates G01–G34

| ID | Requirement | Current implementation | Test evidence | Production status | Owner action | Status |
|---|---|---|---|---|---|---|
| G01 | Named production deployment and ledger | Pages and Neon | Content matches 1d9091b5. Cloudflare and Neon read-only checks need login | Live | wrangler login; read-only plan | **PARTIAL** |
| G02 | Requirements signed against client sources | This report | Client has not signed | Open | Review and sign | **CLIENT APPROVAL** |
| G03 | Owner auth, session, renewal | Neon Auth, nonce | Dev only; logout and renewal not exercised; one unexplained 401 on 2026-10-24 | Unproven | Owner signs in during UAT | **NOT VERIFIED** |
| G04 | Owner full access (D46) | 0020 | Recorded accepted 2026-10-25 | Recorded live | Check in UAT | **NOT VERIFIED** |
| G05 | Paid and unpaid PDF access | cms_can_read, studentPdf | cms-dev API and browser 2026-10-26 pass; anonymous 401 in production | Unproven with students | Approve a test student | **PARTIAL** |
| G06 | Public modules correct | index.html, pages.js | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 4 modules, 3 Coming Soon, MQS linked | Live; owner control needs D48 | Authorize D48 | **PARTIAL** |
| G07 | Model Question Sets content | AAI subject | Catalog 26 today; hashes not re-run; Topics 29/30 draft | Live | Publish 29/30; resolve Topic 28 | **PARTIAL** |
| G08 | Previous Papers CRUD and access | CMS | cms-dev hosted run 2026-10-24, not production; no production papers; access tier undecided | No content | Decide access; upload | **CLIENT APPROVAL** |
| G09 | Study material CRUD | CMS | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **PARTIAL** |
| G10 | Exam folders | D48 helper | cms-dev hosted run 2026-10-24, not production; not released | Not live | Authorize D48 | **PARTIAL** |
| G11 | Mock owner CRUD and student attempt | CMS, SQL | cms-dev hosted run 2026-10-24, not production; student attempt SQL only | No content | Supply content; run one attempt | **PARTIAL** |
| G12 | Price plans | CMS | cms-dev hosted run 2026-10-24, not production; 0 production plans; pricing undecided | No plans | Decide pricing | **CLIENT APPROVAL** |
| G13 | TEST checkout to signed webhook to entitlement | Checkout, webhook | Not run; TEST keys rejected | Blocked | Install fresh TEST keys | **NOT VERIFIED** |
| G14 | Key mode and LIVE off | RAZORPAY_ALLOW_LIVE | Source of D47 and D48 says false; effective binding and key mode unverified. A 503 alone proves nothing | Unverified | wrangler login; rzp_key_check.py | **NOT VERIFIED** |
| G15 | Refund policy Section 2 | Page | Still incomplete today | FAIL in production | Supply the list | **FAIL** |
| G16 | Refund operating process | Manual Razorpay refund and CMS revoke | Runbook not approved | Open | Approve the runbook | **CLIENT APPROVAL** |
| G17 | Student directory | 0019 | cms-dev hosted run 2026-10-24, not production; owner-in-list undecided | Unproven | Decide C58; UAT | **PARTIAL** |
| G18 | Analytics tiles | 0017 | Counts match on dev; click-through not run | Unproven | UAT | **PARTIAL** |
| G19 | Entitlement grant, adjust, revoke with audit | SQL | cms-dev hosted run 2026-10-24, not production | Unproven | UAT with a test student | **PARTIAL** |
| G20 | Email and Google account journeys | Neon Auth | Pages render; journeys not run in production | Unproven | Provide a test inbox | **NOT VERIFIED** |
| G21 | Phone OTP | Hidden, fail-closed | Provider and consent absent | Hidden | Decide; MSG91 and DLT | **CLIENT APPROVAL** |
| G22 | Owner homepage control | 0021, D48; PR #15 | Dev pass; a13a1d0 UI mock 23/24 (phone preview overflow, fixed in PR #15) | Not live | Authorize D48 | **PARTIAL** |
| G23 | Blog, announcements, course CRUD | CMS | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **PARTIAL** |
| G24 | Support channels | WhatsApp, email | Link present; destination and mail delivery untested | Unproven | Verify number; test mail | **NOT VERIFIED** |
| G25 | SEO basics | D47 | Passes anonymous checks today | Live | None | **PASS** |
| G26 | Security headers and access | _headers, gates | See security report. HSTS 30 days, beacon blocked by CSP | Live | HSTS Stage A; disable beacon | **PARTIAL** |
| G27 | Privacy wording for analytics, chat, phone | Collection off | Not approved | Open | Approve wording | **CLIENT APPROVAL** |
| G28 | Mobile and accessibility | site.css | Anonymous Chrome walk 2026-10-31, 1366 and 375 px. axe 0 on 10 public pages at 1366. No real phone, no signed-in pages | Live | Real-phone check in UAT | **PARTIAL** |
| G29 | Version locks and cache timing | http.mjs, SQL | Dev: stale writes 409, change visible within 90 s; two-tab race not run | Unproven | None | **PARTIAL** |
| G30 | Backups, restore, capacity | Tooling | No scheduled run, 0/13 credentials, no load test | Not ready | Credentials; capacity decision | **NOT VERIFIED** |
| G31 | Clean process: PRs, CI, scans | GitHub | PR #15 CI pass; gitleaks 0; main has no enforced protection | Open finding | Protect main | **PARTIAL** |
| G32 | Separately authorized guarded releases | Guard scripts | D47 reported; D48 and later pending | In progress | Authorize each release | **NOT VERIFIED** |
| G33 | Supervised owner walkthrough | CMS | Not done; demo script ready | Not done | Attend UAT | **NOT VERIFIED** |
| G34 | Account inventory acknowledged | D30 | Not done | Not done | Acknowledge inventory | **NOT VERIFIED** |
