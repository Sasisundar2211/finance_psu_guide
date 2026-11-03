# Master acceptance matrix, 2026-10-31, updated 2026-11-02 for issue #27

**Verdict: not accepted.** Engineering status record, not a certification.

## Sources

| Source | Used | Status |
|---|---|---|
| C01–C92 and G01–G34 matrices | Yes | Baseline for every row |
| Client workflow (`Finance PSU Guide workflow.docx`, sha256 `e62c272c8cd5981a`) | Yes | Read in full 2026-10-31; its header, purchase, course, payment, book and PDF rules are covered by C36–C48 and C13–C14 |
| Application code and production site | Yes | Cloudflare, read-only Neon, anonymous browser |
| Invoice, meeting transcript, `FINANCE_PSU_HANDOVER_GATE.md` | **No** | Stored on the Windows drive, not on this Mac. Their rows come from the 2026-10-25 matrix and are not re-read |
| Claude acceptance page | Yes | It is this report in page form; it adds no separate requirements |

**How to read a status.** PASS means observed against production. Development runs, mocks and unit tests never make a PASS. CLIENT APPROVAL means the next step is a client decision or content. N/A marks commercial or descoped rows and needs the client's agreement. Rows that need a signed-in student stay NOT VERIFIED because no production test student exists.

| Status | C01–C92 | G01–G34 | Added |
|---|---|---|---|
| PASS | 11 | 4 | 0 |
| PARTIAL | 22 | 16 | 1 |
| NOT VERIFIED | 36 | 7 | 0 |
| CLIENT APPROVAL | 16 | 5 | 1 |
| CLIENT BLOCKED | 2 | 1 | 0 |
| FAIL | 1 | 1 | 0 |
| N/A | 4 | 0 | 0 |
| **Total** | **92** | **34** | **2** |

Invoice deliverables C01–C35 alone: 3 PASS, 11 PARTIAL, 17 NOT VERIFIED, 2 CLIENT APPROVAL, 0 FAIL, 2 N/A.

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
| C13 | Private PDF reader: pages, zoom, fullscreen | PDF.js reader | Anonymous PDF 401 today. Owner on production 2026-10-31: 26/26 rendered; zoom, fullscreen and page controls present. Paid-student reader passed on cms-dev 2026-10-26, not production | Live for the owner; unproven for a student | Approve a test student | **PARTIAL** |
| C14 | No normal download button | No Download or Print control | Owner on production 2026-10-31: 0 controls across 26 documents. No entitled production student session has ever been run | Live for the owner; unproven for a student | Approve a test student | **PARTIAL** |
| C15 | One active login session per account | Nonce claim and RLS (D20) | SQL suites; stale nonce refused on a production copy | Live, unproven in browser | Sign in on two devices in UAT | **NOT VERIFIED** |
| C16 | MCQ practice | Practice engine | SQL and unit suites; no production content | No content | Supply practice content | **NOT VERIFIED** |
| C17 | Mock tests: timing, autosave, scoring, results | Engine with row locks (D21) | SQL concurrency suites, 418/418 on a13a1d0. No hosted attempt | No content | Supply mock content; then run one attempt | **NOT VERIFIED** |
| C18 | Admin controls for questions, tests, content, access | CMS | cms-dev hosted run 2026-10-24, not production, 30/30 operations | Production owner check pending | Walk through in UAT | **PARTIAL** |
| C19 | Razorpay checkout | Standard Checkout | Unit and SQL only. TEST run blocked: cms-dev TEST keys rejected | 503 on checkout today; 0 plans | Install fresh TEST keys | **NOT VERIFIED** |
| C20 | Server verification before access | Signed payment.captured and status captured only | SQL and Vitest only | Not exercised | Install fresh TEST keys | **NOT VERIFIED** |
| C21 | Automatic access after verified payment | Webhook grants in one transaction | SQL and Vitest only | Not exercised | Install fresh TEST keys | **NOT VERIFIED** |
| C22 | 10,000 concurrent users, load-tested before launch at that scale | Static pages and Workers; loadtest tooling | Not run. D27 amended the figure to 4k-5k on the free tier. **2026-11-02:** Still no capacity test. Largest run: 20 readers, one Mac, cms-dev | Unproven | Choose the target; approve the test and any Workers Paid cost | **CLIENT APPROVAL** |
| C23 | Scalable private document storage | Private R2 | Anonymous PDF 401 today; catalog has no storage key or signed URL. R2 hash manifest not re-run | Live | None until hash re-run | **PARTIAL** |
| C24 | Requirements mapping, architecture, secure data model | docs/ and this report | Documents exist; client has not signed the mapping | n/a | Confirm the C and G lists | **CLIENT APPROVAL** |
| C25 | Account recovery | Reset page and flow | Reset page 200 today. Real inbox not run; dev mail key broken | Live, unproven | Fix dev Brevo key or provide a test inbox | **NOT VERIFIED** |
| C26 | Owner vs student permissions, server-side | Worker gate and SQL roles | Anonymous admin 401 today; cross-origin write 403; student refused in SQL and mock. No production student session | Live | Approve a test student | **PARTIAL** |
| C27 | Production deployment | Cloudflare Pages | Cloudflare: 1d9091b5 from 2d9c6c9 holds financepsuguide.com and www. D47 verifier 22/22 | Live | None | **PASS** |
| C28 | Security checks | Headers, CSP, audits, scans | See security report. HSTS Stage A and branch protection open | Live | Apply HSTS Stage A; protect main | **PARTIAL** |
| C29 | Backups | Integrity tooling; schedules disabled | Operator backup and verified restore 2026-10-25; dev rehearsal 7/7. 0/13 owner credentials; no scheduled run | Not automated | Create backup credentials | **NOT VERIFIED** |
| C30 | Load testing | loadtest tooling | Not run. **2026-11-02:** Reader ladder 5/10/20 on `cms-dev`: 930 requests, 2 auth-route 429s, 0 reader failures. Development only, not capacity evidence | Unproven | Same decision as C22 | **NOT VERIFIED** |
| C31 | Source code handover | Private GitHub repo | Repo current; PR #15 draft; ownership not transferred | Not transferred | Name the receiving account | **NOT VERIFIED** |
| C32 | Administrator access handover | Owner is the only cms.owners member (2026-10-25) | Inventory not acknowledged | Not acknowledged | Acknowledge the inventory | **NOT VERIFIED** |
| C33 | Deployment setup handed over | DEPLOYMENT.md runbooks; D47 and D48 scripts assume Windows paths; a macOS copy released D48 | Client-owned accounts not acknowledged | Not acknowledged | Acknowledge accounts | **NOT VERIFIED** |
| C34 | Provider charges billed by providers | Commercial term | Not software behaviour | n/a | None | **N/A** |
| C35 | Scope changes approved first | Decision log | D51 still needs client confirmation | n/a | Confirm D51 | **N/A** |
| C36 | Logo links to Home | Header brand link | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: present on every page | Live | None | **PASS** |
| C37 | Header: Courses, Mock Tests, Blog, Support, Login/Signup | Header, plus Home and Study Materials | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: all items present | Live | None | **PASS** |
| C38 | Support goes to the official WhatsApp group | wa.me link to a number | Link opens a number, not a group invite. Number differs from the one on the unused artwork | Live | Supply the verified number or group link | **CLIENT APPROVAL** |
| C39 | Purchase path to dashboard | Built | Cannot complete: 0 plans, 0 orders (read-only 2026-10-31); TEST blocked | Blocked | Set prices; install TEST keys | **NOT VERIFIED** |
| C40 | Enroll when signed out returns to payment | Implemented | Not run hosted | Unproven | Same as C39 | **NOT VERIFIED** |
| C41 | UPI, card, net banking, wallet | Razorpay Standard Checkout | Depends on the client's Razorpay account; LIVE off in D47 source | Not active | Complete Razorpay activation separately | **CLIENT APPROVAL** |
| C42 | Course card content | Real values only | Public card has no price; plan values not exercised in production | Live | Set prices | **PARTIAL** |
| C43 | Course detail validity options | Owner-defined plans | None in production | No plans | Set durations and prices | **CLIENT APPROVAL** |
| C44 | Dashboard overview of purchases | Implemented | No entitled production student session has ever been run | Unproven | Approve a test student | **NOT VERIFIED** |
| C45 | Progress percentage on dashboard | Out of scope by D36-4 | Approved decision | n/a | None | **N/A** |
| C46 | Students reach only what they bought | SQL predicates | Read-only Neon: 8 non-owner users, 0 readable pairs, 0 entitlements. cms-dev 2026-10-26: paid 200, unpaid/expired/revoked 404. No entitled production session | Live, unproven with a paying student | Approve a test student | **NOT VERIFIED** |
| C47 | Purchased course opens as digital book | Subject, Chapter, items | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **NOT VERIFIED** |
| C48 | Mock listing, details, purchase | Built | No published mocks or plans | No content | Supply content and prices | **NOT VERIFIED** |
| C49 | Hero: animated coded vs replaceable image, client to choose | D48 image control, plus PR #15 HTML hero | D48 image control live. PR #15 local tests and screenshots, not live. **2026-11-02:** HTML hero live since D51 and on D53 `7ff2ac44`. The animated hero (D55) passed 266/266 routes and widths in each theme locally and 8/8 hosted, but is not in production. **2026-11-03:** D55 animated hero live on `54da502e` | Live | Authorize D55 | **PARTIAL** |
| C50 | Owner changes homepage imagery without code | D48 Homepage tab; 0021 applied | Neon: 5 slots, 0 overridden. cms-dev 2026-10-24. Owner in Chrome on D48 2026-10-31: tab shows 5 slots; no save tested on production | Live | Owner saves and restores one change | **PARTIAL** |
| C51 | Show password control | In D48, not in D47 | Production D48 2026-10-31: Show toggles to Hide at 375, 768 and 1366 px | Live | None | **PASS** |
| C52 | Email sign-up needs verified link | Implemented | Real inbox not run | Unproven | Provide a test inbox | **NOT VERIFIED** |
| C53 | Continue with Google | Neon Auth provider | Button renders in production. Owner Google login on dev only | Live, unproven | Sign in with Google in UAT | **PARTIAL** |
| C54 | Owner sees registered students | Students tab | cms-dev hosted run 2026-10-24, not production. Anonymous 401 in production today | Owner check pending | UAT | **PARTIAL** |
| C55 | Search students | Students tab | cms-dev hosted run 2026-10-24, not production | Owner check pending | UAT | **PARTIAL** |
| C56 | 'New registrations today' lists them | Tile and directory | Count matches SQL on dev; click-through not run | Unproven | UAT | **NOT VERIFIED** |
| C57 | 'Total verified students' lists them | Tile and directory | Count matches SQL on dev; click-through not run | Unproven | UAT | **NOT VERIFIED** |
| C58 | Exclude owner from student counts | Directory 'all' includes the owner | Decision outstanding | Open | Decide | **CLIENT APPROVAL** |
| C59 | Visitors and audience analytics | Opt-in, aggregate (D38); collection off | Off in release config; privacy wording not approved | Off | Approve privacy wording | **CLIENT APPROVAL** |
| C60 | Capture mobile numbers to reach users | Built, hidden, fail-closed | No consent wording or provider. **2026-11-02:** Neon Auth phone plugin is off on development, and production has no phone column; no MSG91 secret on production | Hidden | Supply MSG91 account, DLT sender and template, consent wording; enable the plugin | **CLIENT BLOCKED** |
| C61 | Phone OTP sign-in | Built, hidden | MSG91 and DLT not active. **2026-11-02:** Same blockers. No real SMS has ever been sent; expiry, resend and linking are unverified on real delivery | Hidden | As C60; then test on real authorized phones | **CLIENT BLOCKED** |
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
| C75 | Module 3: AAI Model Question Sets, 30 topic sets | Published AAI sets | Read-only Neon: 26 published, 2 unpublished. Topic 28 AAI Manager vs Junior Executive discrepancy open. **2026-11-02:** Free for registered users in D56 once released. 2 of 28 still unpublished | Live, 26 published | Publish Topics 29/30; resolve Topic 28 | **PARTIAL** |
| C76 | Upload the client's AAI files | 28 supplied, 26 published | Hash match 28/28 on 2026-10-14; not re-run | Live | Owner re-hash when R2 access exists | **NOT VERIFIED** |
| C77 | Owner adds exam folders | Helper in D48 | cms-dev hosted run 2026-10-24; shipped in D48, not exercised on production | Live, untested | Owner creates one folder in UAT | **PARTIAL** |
| C78 | Module 4: exam, subject, Mock 1..N | Engine built | No content | No content | Supply content | **CLIENT APPROVAL** |
| C79 | New mock exams over time | Mock CRUD | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **NOT VERIFIED** |
| C80 | Owner-updatable notification bar | Announcements | cms-dev hosted run 2026-10-24, not production. None published in production | Live, empty | Publish one in UAT | **PARTIAL** |
| C81 | Bar scrolls continuously | Static; scrolling needs a pause control | Not implemented | Not implemented | Confirm motion is wanted | **CLIENT APPROVAL** |
| C82 | Bar text; Join opens WhatsApp group | Owner enters text and link | Awaiting wording and link | Open | Supply text and link | **CLIENT APPROVAL** |
| C83 | No intrusive pop-ups | Small non-blocking banner only | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: no modal on 10 public pages | Live | None | **PASS** |
| C84 | Short FP mark; client supplies final design | FP mark and favicon live | Favicon 200 today; final mark not supplied | Interim | Supply the final mark or accept FP | **CLIENT APPROVAL** |
| C85 | Email forwarding support@ and info@ | Provider forwarding MX and SPF in DNS | MX and SPF present today; delivery not tested | Unproven | Send a test mail to both | **NOT VERIFIED** |
| C86 | Razorpay account and keys working | Secret names present | Flag false bound. Checkout 503, so the stored key is not a usable TEST key | Not working for TEST | Run rzp_key_check.py; install TEST keys | **NOT VERIFIED** |
| C87 | Stays fast as content grows | Static pages, edge cache | No production performance run | Unproven | Same decision as C22 | **NOT VERIFIED** |
| C88 | GitHub handover; later changes by any developer | Private repo | Not transferred | Not transferred | Name the receiving account | **NOT VERIFIED** |
| C89 | Remaining fee at final handover | Commercial term | Engineering does not track payments | n/a | Owner's own process | **N/A** |
| C90 | Owner free access to all published content | 0020 (D46) | Read-only Neon: owner reads 26/26 published, 0/2 unpublished. Owner in Chrome on production 2026-10-31: 26/26 rendered, no-store, logged-out reader shows nothing | Live | None | **PASS** |
| C91 | SEO: sitemap, canonical, descriptions, favicon, Pages hosts noindex | D47 | Today: sitemap 200, favicon 200, one canonical on public pages, pages.dev x-robots noindex | Live | None | **PASS** |
| C92 | Refund policy complete (Section 2) | Page live; wording incomplete | Today: Section 2 still ends at 'Please include:' | FAIL in production | Supply the missing list | **FAIL** |

## Acceptance gates G01–G34

| ID | Requirement | Current implementation | Test evidence | Production status | Owner action | Status |
|---|---|---|---|---|---|---|
| G01 | Named production deployment and ledger | Pages and Neon | 1d9091b5 / 2d9c6c9 via Cloudflare; ledger 20 applied, 0 pending via neon_prod plan | Live | Re-check on each release day | **PASS** |
| G02 | Requirements signed against client sources | This report | Client has not signed | Open | Review and sign | **CLIENT APPROVAL** |
| G03 | Owner auth, session, renewal | Neon Auth, nonce | Dev only; logout and renewal not exercised; one unexplained 401 on 2026-10-24 | Unproven | Owner signs in during UAT | **NOT VERIFIED** |
| G04 | Owner full access (D46) | 0020 | Read-only Neon: owner 26/26. Owner in Chrome on production 2026-10-31: 26/26 rendered, no-store, logged-out reader shows nothing | Live | None | **PASS** |
| G05 | Paid and unpaid PDF access | cms_can_read, studentPdf | cms-dev API and browser 2026-10-26 pass; anonymous 401 in production | Unproven with students | Approve a test student | **PARTIAL** |
| G06 | Public modules correct | index.html, pages.js | Anonymous Chrome walk 2026-10-31, 1366 and 375 px: 4 modules, 3 Coming Soon, MQS linked | Live | Owner saves and restores one change | **PARTIAL** |
| G07 | Model Question Sets content | AAI subject | Catalog 26 today; hashes not re-run; Topics 29/30 draft | Live | Publish 29/30; resolve Topic 28 | **PARTIAL** |
| G08 | Previous Papers CRUD and access | CMS | cms-dev hosted run 2026-10-24, not production; no production papers; access tier undecided | No content | Decide access; upload | **CLIENT APPROVAL** |
| G09 | Study material CRUD | CMS | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **PARTIAL** |
| G10 | Exam folders | D48 helper | cms-dev hosted run 2026-10-24; shipped in D48, not exercised on production | Live, untested | Owner creates one folder in UAT | **PARTIAL** |
| G11 | Mock owner CRUD and student attempt | CMS, SQL | cms-dev hosted run 2026-10-24, not production; student attempt SQL only | No content | Supply content; run one attempt | **PARTIAL** |
| G12 | Price plans | CMS | cms-dev hosted run 2026-10-24, not production; 0 production plans; pricing undecided | No plans | Decide pricing | **CLIENT APPROVAL** |
| G13 | TEST checkout to signed webhook to entitlement | Checkout, webhook | Not run; TEST keys rejected | Blocked | Install fresh TEST keys | **NOT VERIFIED** |
| G14 | Key mode and LIVE off | RAZORPAY_ALLOW_LIVE | Bound value false on deployment 1d9091b5. Checkout 503 with key names present means the stored key is not TEST, or is empty; mode not confirmed | LIVE refused; key mode unknown | Run rzp_key_check.py | **PARTIAL** |
| G15 | Refund policy Section 2 | Page | Still incomplete today | FAIL in production | Supply the list | **FAIL** |
| G16 | Refund operating process | Manual Razorpay refund and CMS revoke | Runbook not approved | Open | Approve the runbook | **CLIENT APPROVAL** |
| G17 | Student directory | 0019 | cms-dev hosted run 2026-10-24, not production; owner-in-list undecided | Unproven | Decide C58; UAT | **PARTIAL** |
| G18 | Analytics tiles | 0017 | Counts match on dev; click-through not run | Unproven | UAT | **PARTIAL** |
| G19 | Entitlement grant, adjust, revoke with audit | SQL | cms-dev hosted run 2026-10-24, not production | Unproven | UAT with a test student | **PARTIAL** |
| G20 | Email and Google account journeys | Neon Auth | Pages render; journeys not run in production | Unproven | Provide a test inbox | **NOT VERIFIED** |
| G21 | Phone OTP | Hidden, fail-closed | Provider and consent absent. **2026-11-02:** See C60 and C61. Owner directory D57 built and tested on cms-dev; its list is empty while the plugin is off | Hidden | As C60 | **CLIENT BLOCKED** |
| G22 | Owner homepage control | 0021, D48; PR #15 | Dev pass. Owner in Chrome on D48 2026-10-31: tab shows 5 slots; no save tested on production. Phone preview overflow fixed in PR #15 | Live | Owner saves and restores one change | **PARTIAL** |
| G23 | Blog, announcements, course CRUD | CMS | cms-dev hosted run 2026-10-24, not production | Unproven | UAT | **PARTIAL** |
| G24 | Support channels | WhatsApp, email | Link present; destination and mail delivery untested | Unproven | Verify number; test mail | **NOT VERIFIED** |
| G25 | SEO basics | D47 | Passes anonymous checks today | Live | None | **PASS** |
| G26 | Security headers and access | _headers, gates | See security report. HSTS 30 days, beacon blocked by CSP | Live | HSTS Stage A; disable beacon | **PARTIAL** |
| G27 | Privacy wording for analytics, chat, phone | Collection off | Not approved | Open | Approve wording | **CLIENT APPROVAL** |
| G28 | Mobile and accessibility | site.css | Anonymous Chrome walk 2026-10-31, 1366 and 375 px. axe 0 on 10 public pages at 1366. No real phone, no signed-in pages. **2026-11-02:** D55 axe 0 at 7 widths on 36 routes in both themes, using the local mock. Still no real phone or screen-reader user | Live | Real-phone check in UAT | **PARTIAL** |
| G29 | Version locks and cache timing | http.mjs, SQL | Dev: stale writes 409, change visible within 90 s; two-tab race not run | Unproven | None | **PARTIAL** |
| G30 | Backups, restore, capacity | Tooling | No scheduled run, 0/13 credentials, no load test. **2026-11-02:** Fresh encrypted backup and restore rehearsal for 0023: 47 tables identical, up, down and up pass on the copy. Scheduled backups and capacity unchanged | Not ready | Credentials; capacity decision | **NOT VERIFIED** |
| G31 | Clean process: PRs, CI, scans | GitHub | PR #15 CI pass; gitleaks 0; main has no enforced protection | Open finding | Protect main | **PARTIAL** |
| G32 | Separately authorized guarded releases | Guard scripts | D47 released and verified. D48 `08d33704` deployed by the owner through the guards and typed confirmation 2026-10-31, verified 40/40 | D47 and D48 done | None | **PASS** |
| G33 | Supervised owner walkthrough | CMS | Not done; demo script ready | Not done | Attend UAT | **NOT VERIFIED** |
| G34 | Account inventory acknowledged | D30 | Not done | Not done | Acknowledge inventory | **NOT VERIFIED** |

## Items added from the owner's 2026-10-31 brief

| ID | Requirement | Current implementation | Test evidence | Production status | Owner action | Status |
|---|---|---|---|---|---|---|
| X01 | Public search and filtering of content | None on public pages. Admin student search exists (C55) | Code search: no search or filter control on library, courses, question sets, mocks or blog | Not implemented | Say whether public search is required; no client source available here asks for it | **CLIENT APPROVAL** |
| X02 | Accessibility | Semantic pages, axe in tests | Anonymous Chrome walk 2026-10-31, axe 0 on 10 public pages at 1366 px. No signed-in pages, no screen reader run | Live | Include in UAT | **PARTIAL** |

## Issue #27 items, 2026-11-02

PASS still means observed against production. Nothing from D54, D56 or D57 can be PASS until it is deployed and checked there. D55 was deployed on 2026-11-03. Gate: [issue-27-release-gate.md](issue-27-release-gate.md).

| ID | Requirement | Current implementation | Test evidence | Production status | Owner action | Status |
|---|---|---|---|---|---|---|
| Y01 | D53 release | Deployed | Pages `7ff2ac44`, source `1799308`; post-deploy verifier 50 PASS, 0 FAIL; ledger 21/0 | Live | Zone cache check still open | **PASS** |
| Y02 | Razorpay LIVE off, no plans | `RAZORPAY_ALLOW_LIVE="false"` | Production binding read 2026-11-02; 0 price plans | Live | None | **PASS** |
| Y03 | Client palette, light and dark | D55 `69b49f7` | Local: 36 routes at 7 widths, 266/266 per theme, axe 0. Contrast computed. The hero photograph keeps its original gold curve. **2026-11-03:** Live on `54da502e`; served CSS byte-identical to `69b49f7`, old tokens gone. axe not yet rerun on production | Live | Authorize D55; replace the photograph if wanted | **PARTIAL** |
| Y04 | Animated hero, reduced motion, CTAs | D55; free CTA in D56 | Hosted 8/8 widths and themes; reduced motion stops all animation; keyboard reaches and opens the CTA; geometry 39/39. Button labels are not owner-editable. **2026-11-03:** Live; animation and reduced-motion rule served byte-identical. Interaction checks ran on cms-dev, not production. PR #28 (interactive previews) not integrated: 8 axe and 6 geometry FAILs. **2026-11-03, PR #28 interactive previews:** the 8 axe and 6 geometry failures fixed in `ce04a6e`; invented sample MCQ removed (D34-1). Local 266/266 per theme, 96/96 interactions, 39/39 geometry; hosted on a trial merge onto D57: 97/97 interactions, 39/39 geometry, owner CMS round trip 5/5. Not released: integration base is D57 in production | Live, without PR #28 | Authorize | **PARTIAL** |
| Y05 | Free AAI entitlement, new and existing users | D56 `c89aa40`, migration 0023 | SQL 12 tests; hosted 22/22 on real Worker, Neon dev, R2; real browser flow; restored production copy: 5 of 5 profiles granted, up/down/up pass | Not deployed | Authorize backup, migration, deploy | **NOT VERIFIED** |
| Y06 | AAI content complete | Course as supplied | Production: 28 PDFs, 26 published, 2 draft with rights pending; 0 mocks; 0 practice questions; Topic 28 naming open | Incomplete | Publish or supply content | **PARTIAL** |
| Y07 | Real OTP delivery, expiry, resend, abuse limits, linking, session on real phones | D35 code, hidden, fail-closed | Unit tests only. Never run with real SMS. No credentials, plugin off | Off | MSG91, DLT, plugin, consent, real phones | **CLIENT BLOCKED** |
| Y08 | Owner verified-phone directory | D57 `c333c73`, migration 0024 | SQL 8 tests with simulated plugin columns: masked, audited, student refused (42501). Hosted owner page 200, anonymous 401. Never seen on a real plugin schema or with a real number | Not deployed | Authorize after D56 | **NOT VERIFIED** |
| Y09 | Neon Auth limits | D54 reduces `get-session` calls; `ecf935f` | Revocation suite 7/7 on D56 code. Ladder 5/10/20: 0 reader failures, 2 auth 429s. Still limited: `token`, sign-in, and sign-up (429 at about 4-9 sign-ups in a burst). Neon has published no numbers. **2026-11-03:** D54 preflight clean against production D55; not deployed. Token, sign-in and sign-up throttling remain open independent of D54 | Not deployed; production still exposed | Send Neon the prepared question | **FAIL** |
| Y10 | Capacity for 4,000-5,000 users | None proven | No distributed test. Largest run 20 readers from one Mac | Unproven | Separate test setup; approve targets | **NOT VERIFIED** |
| Y11 | p75 LCP under 2 s | Static caching from D53 | Lab, slow-phone profile, median of 3. Production D53 cold: home 2.8 s, courses 4.1 s, library 2.6 s, with CLS 0.16-0.17 on courses and library. cms-dev cold: 1.3-1.8 s. No field p75 data; the gap between them is unexplained | Above target in the lab | Investigate after D55 | **FAIL** |
| Y12 | Security, CI, secrets, dependencies | Guards, Gitleaks, audit | CI success on all four SHAs; Gitleaks 0 on `1799308..c333c73`; production audit 0; independent review 0 Critical or High, 3 Low, 1 fixed | Not deployed | Accept the 2 recorded Low items | **NOT VERIFIED** |
| Y13 | Real phones, screen readers | None run | No person has tested with VoiceOver or NVDA; no real phone | Not done | UAT | **NOT VERIFIED** |
| Y14 | Paid course purchase, owner plan to student access (issue #29) | Existing checkout, webhook and grant; D59 reconciliation `928e82b` | Owner plan on sale and price shown on cms-dev. Real TEST payment impossible: Razorpay refuses the Preview TEST key (401). SQL 456, unit 1115, hosted negative 8/8, reconcile refusals 7/7, checkout page 9/9 | Not deployed; LIVE off; 0 plans | Replace the TEST keys and webhook; then run the TEST purchase | **CLIENT BLOCKED** |
| Y15 | Captured payments never left ungranted | D59 reconcile (own order and sweep) | SQL rotation, throttle and exactly-once tests; hosted refusals. No real captured payment reconciled yet | Not deployed | As Y14; set RECONCILE_TOKEN and RECONCILE_URL | **NOT VERIFIED** |
| Y16 | LIVE payment activation | Separate read-only preflight | NO-GO, 13 preconditions missing | Off | KYC, LIVE webhook, policies, TEST evidence | **NOT VERIFIED** |

