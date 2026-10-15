# Application Flow

**Baseline:** production RC7 (`b13e91d`). Flows marked **[PLANNED]** or **[PENDING_CLIENT_APPROVAL]** are not in production.

## How to read the flow tables

| Column | Meaning |
|---|---|
| START | Start state |
| ACTION | The user action |
| AUTH | Auth requirement |
| SERVER/API | Server/API action |
| SUCCESS | Success state |
| FAILURE | Failure state |
| SECURITY NOTE | Security note |

**AUTH levels:**

| Value | Meaning |
|---|---|
| `none` | Anonymous |
| `session` | Neon Auth session cookie + current nonce (`x-psu-session`) |
| `entitled` | session + active entitlement |
| `owner` | session + `cms.owners` row (checked by `cms_actor`) |
| `hmac` / `jws` | Provider signature |

**Common error mapping** (applies to every flow):

| Code | Meaning |
|---|---|
| 401 / SQLSTATE `28000` | Not signed in |
| 403 / `42501` | Not allowed |
| 409 / `PSU01` | `session_conflict` → `/accounts/login/?error=session_conflict` |
| 503 | Dependency unavailable (fail closed) |

## 1. Anonymous

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Home | Any | GET `/` | none | Static page; `GET /api/announcements`, `/api/courses`, `/api/mock-tests`, `/api/blog`, `/api/thumbs/<id>` | Hero, announcement strip (≤5), course/mock/blog sections from published rows | API error → section shows empty/notice; page still renders | Public cached reads only; no personal data |
| Courses | Any | GET `/courses/` | none | `GET /api/courses` (`cms_public_catalog`) | Cards with real counts and prices; "Pricing to be announced" with no plan | Error notice | Cache 30/60 s |
| Course detail | Any | GET `/courses/detail/?id=<uuid>` | none (buy needs session) | `GET /api/courses`, `GET /api/reviews?course=` | Outline, plans, plan selection updates price, WhatsApp support panel | Unknown/unpublished id → not-found message | CSP adds Razorpay only on this path; reviews cache-key defect CR-46 |
| Mock list/detail | Any | GET `/mock-tests/`, `/mock-tests/detail/?id=` | none | `GET /api/mock-tests` (`cms_public_mocks`, counts only); signed-in adds RPC `mock_test_detail` | Rules, counts, plans | Not found | No questions or keys in public payloads |
| Study materials | Any | GET `/library/` | none (labels need session) | `GET /api/catalog`, `/api/courses`; signed-in `GET /api/assets/readable` | Outline with access labels | — | Listing never includes keys |
| Previous papers | Any | Home teaser | none | none (D36-5 presentation shell) | "Being organised" notice | — | No listing, metadata or bytes (CR-24) |
| Blog | Any | GET `/blog/`, `/blog/post/?slug=` | none | `GET /api/blog[/<slug>]` | List / post | Unknown slug → not found | Slug regex-validated in DB |
| Login | Signed out | Submit e-mail + password on `/accounts/login/` | none | `POST /api/auth/sign-in/email` (D32 limiter first) → `POST /api/session/claim` → owner probe `GET /api/admin/catalog` | Owner → `/admin/`; else `/dashboard/` (or `next` checkout) | 401 neutral error; 429 shows wait from `Retry-After`; 403 `email_not_verified` → verify prompt; 503 limiter/claim unavailable | Origin check; first-party cookies; nonce stored in `localStorage` |
| Signup | Signed out | Submit username, e-mail, password on `/accounts/signup/` | none | `POST /api/auth/sign-up/email` (limiter: e-mail budget) | Neutral "check your e-mail" (anti-enumeration); verification mail via Brevo | 2xx is the only neutral case; non-2xx shows an error (lessons 2026-09-27) | Duplicate signups get the provider decoy 200; no account details leaked |
| E-mail verification | Mail link | Open link | none | Neon Auth verifies; lands on `/accounts/verify-email/` | Account verified; user signs in | Expired/invalid link → error with resend option | Login refused until verified |
| Password reset | Signed out | Request on `/accounts/password/reset/`, then set on `/accounts/password/reset/key/` | none (token) | `POST /api/auth/request-password-reset` (limiter) → `POST /api/auth/reset-password` → `d32_after_reset` | Password changed; old password refused; trusted-device epoch bumped | Invalid/expired token → error | Form values read before disabling form (lessons) |
| Google login | Signed out | "Continue with Google" / "Sign up with Google" | none | `POST /api/auth/sign-in/social` (`provider=google`) → Google → `<NEON_AUTH_BASE_URL>/callback/google` → `/accounts/google/done/?neon_auth_session_verifier=…` → `get-session` → claim | Signed in; existing verified-e-mail account linked, never duplicated | Cancel/error → `/accounts/login/?error=google` | PKCE; no provider tokens stored; unverified provider e-mail never reaches an existing account |
| Support/help | Any | Click Support | none | none — opens WhatsApp link in a new tab | WhatsApp chat | — | External link only |
| Help chat **[PENDING_CLIENT_APPROVAL]** | Any page except `/admin/` and `/mock-tests/attempt/` | Click "Help" | none | Frames `https://help.financepsuguide.com/` in sandboxed `no-referrer` iframe; that page loads Thunderbolt | Chat opens; Escape/Close returns focus | Widget unavailable → help page shows fallback e-mail/WhatsApp | Nothing loads before click; vendor never on main origin (D40) |
| Legal pages | Any | GET `/privacy-policy/`, `/terms-and-conditions/`, `/refund-policy/` | none | Static | Client policy text | — | Client-owned wording (D38-12) |

## 2. Student

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Login | — | As in §1 | — | — | — | — | — |
| Verification | — | As in §1 | — | — | — | — | — |
| Dashboard | Signed in | GET `/dashboard/` | session | RPC `my_profile`, `my_courses`, `my_mock_tests`; `set_username` once | Profile (username, e-mail), course/mock summaries with expiry | No session → redirect to login; PSU01 → session_conflict | `private, no-store`; About-you and feedback forms hidden while collection is OFF |
| Library | Signed in | GET `/library/`, `/my/courses/` | session | `GET /api/assets/readable` (`cms_student_readable`); RPC `my_courses` | Only entitled/allowed resources open | — | Labels are UX; server decides on open |
| Course access | Signed in | Open a course | session | RPC `my_courses` | Subjects → chapters → resources | Not entitled → no access, buy prompt | Course status not checked for readability (documented choice) |
| PDF access | Signed in | Open `/library/read/?id=<asset>` | session (+ entitlement unless policy `public`/`authenticated-free`) | `GET /api/assets/<id>/pdf` → `cms_student_asset_key` → R2 get → stream | Whole file loaded once into memory, PDF.js renders | 401 → login (public-policy asset opens anonymously); 403 → access-denied; 404 draft/unknown | `private, no-store`, `inline`; no URL issued; no download; print per D15 (D43 PLANNED: no print) |
| Practice | Entitled | Open `/library/practice/?chapter=` | entitled | RPC `practice_questions` | Questions with immediate feedback | 42501 → not available | Practice keys visible to entitled only (D23) |
| Mock access | Signed in | Open mock detail | session | RPC `mock_test_detail` (`access`, `accessSource`, `accessExpiresAt`) | Start enabled if entitled | Not entitled → buy/renew offer | Detail has no keys |
| Logout | Signed in | Sign out | session | `POST /api/auth/sign-out` | Cookies cleared; local nonce/JWT cleared | — | Other sessions unaffected |
| Displaced session | Signed in on device A | Same account signs in on device B | session | B's claim issues a new nonce; A's next protected call fails `PSU01` (`cms_nonce_superseded` words the 401) | B continues | A → `/accounts/login/?error=session_conflict` | Newest login wins (D20/D31.2); never silent failure |

## 3. Entitled student

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Protected resource access | Entitled | Open resource | entitled | `cms_can_read` → stream | Content shown | Revoked/expired → 403 | Checked on every open |
| Mock start | Entitled | Start | entitled | RPC `mock_start` (advisory lock per user+mock; finalises an expired unfinished attempt; freezes rules and question order) | `/mock-tests/attempt/` with deadline from server | 42501 not entitled; attempts exhausted → refused | One unfinished attempt per user+mock (partial unique index) |
| Autosave | Attempt running | Answer questions | entitled | Every change to IndexedDB; RPC `mock_checkpoint(attempt, seq, answers)` every ~120 s, on `pagehide` (keepalive), ~15 s before deadline | Snapshot stored; stale `seq` ignored | Network error → retried from IndexedDB; after deadline → attempt finalised from stored snapshot | Row lock before clock/deadline check (D11.2) |
| Submit | Attempt running | Submit | entitled | RPC `mock_submit(attempt, seq, answers)` → `cms_mock_finalize` | Stored score; idempotent on repeat | After deadline → finalised by deadline with pre-deadline answers | Browser score never trusted |
| Score/result | Submitted | View result | entitled | RPC `mock_attempt` → result JSON; review (keys/solutions) only when result and solution rules open | Score, counts; solutions per `solution_visibility` | Rule closed → "results not yet released" | Keys never in running payload |
| Entitlement expiry | Entitlement expires | Next access | session | `my_courses` excludes; `cms_can_read` false | Course shows "Renew" (finite, on-sale plan, D33-8/9) | — | Renewal = new verified order (D33) |

## 4. Owner

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Owner login | Signed out | Login as in §1 | session | Owner probe `GET /api/admin/catalog` returns 200 | Redirect to `/admin/` | 403 → `/dashboard/` | Owner row provisioned out-of-band (CR-09) |
| CMS | Owner | Use `/admin/` tabs | owner | `/api/admin/*` → `cms_*` (owner proof before body read) | Changes saved with version check (PSU09 conflict → reload) | 401/403/409; 415 missing content type; 403 `INVALID_ORIGIN` | Every mutation writes `cms.audit`; responses `private, no-store` |
| Course/content upload | Owner | Create course → subject → chapter → upload PDF (≤15 MB) / thumbnail (≤2 MB) → rights attestation → publish | owner | `cms_create_course`, `cms_link_subject`, `cms_create_chapter`, `cms_create_resource` + R2 put (server key) → `cms_publish` | Visible publicly within ~90 s | Signature/size invalid → 4xx; unpublished rights → publish refused (`approved_publication`) | Replace = new immutable key; old object kept |
| Announcements | Owner | Create/publish | owner | `cms_create_announcement`, `cms_set_announcement_status` | Strip shows in window | Invalid link/window → 4xx | Links only `/path` or `https://` |
| Mocks/questions | Owner | Create mock, questions, rules, plans; link courses; publish; release results | owner | `cms_create_mock`, `cms_add_mock_question`, `cms_set_mock_courses`, `cms_set_mock_status` (needs ≥1 question), `cms_release_mock_results`; CSV import via `question-import.js` (CR-25) | Published mock listed | Options/key locked once attempts exist | Keys only in owner payloads |
| Orders/entitlements | Owner | Search student; view access; grant/adjust/revoke | owner | `cms_student_search` (returns e-mails), `cms_student_access`, `cms_grant_access`, `cms_adjust_access`, `cms_revoke_access` (+ mock variants) | Access changes with reason, audited | Reason <3 chars, past expiry → 4xx | Grant source `owner-grant`, never a payment; no order read view (CR-47) |
| Student details **[PLANNED D44]** | Owner | Students tab filters; "View details" | owner | `cms_student_list`, `cms_student_detail` (migration 0019) | Read-only record | — | Each view audited; no bulk export |
| Analytics | Owner | Analytics tab, date range | owner | `GET /api/admin/analytics?from&to` → `cms_owner_analytics` (≤366 days) | Existing-data KPIs; event metrics "awaiting activation"; `collectionEnabled:false` | Range invalid → 4xx | Aggregates only; buckets <5 suppressed |
| Reviews moderation | Owner | Publish/reject | owner | `cms_set_review_status` (version CAS) | Published review public | Version conflict → reload | Student submission revoked while collection OFF |
| Feedback review | Owner | Mark reviewed/resolved | owner | `cms_set_feedback_status` | Status updated | Conflict → reload | Same gate |

## 5. Payments

All payment flows are **IMPLEMENTED_DISABLED** in production (Razorpay secrets absent).

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Checkout initiation | Signed-in student on course/mock detail | Choose plan, "Enroll Now" | session (+ same-origin JSON) | `POST /api/checkout/create-order` `{targetType:"course"\|"mock_test", planId:<uuid>}` → `cms_create_order` (pending, price from plan, refuses already-entitled, 10/h) → Razorpay Orders API (`payment_capture:1`, 10 s) echo check → `cms_attach_razorpay_order` | Returns `{orderId, razorpayOrderId, amountPaise, currency, keyId, title, validityDays, targetType, targetId}`; Razorpay Checkout opens | 401/409 session; 409 `ALREADY_ENTITLED`; 429 `TOO_MANY_ORDERS`; echo mismatch → `cms_fail_order`, 503 | Browser amount never used; logged-out user → login → back to checkout |
| Unavailable / fail-closed | Any | Enroll | session | `razorpayConfig` null (secrets absent, or non-test key without `RAZORPAY_ALLOW_LIVE="true"`) | — | 503 `PAYMENT_UNAVAILABLE`, no order created; page shows payments unavailable | Current production state |
| Callback | Checkout success in browser | Razorpay handler fires | session | `POST /api/checkout/verify-payment` (HMAC order\|payment) — grants nothing; `payment.failed` handler shows error | Page polls RPC `my_order` until `verified` | Invalid signature → error; access only after webhook | D37-3 |
| Webhook | Razorpay event | — | hmac | `POST /api/razorpay/webhook`: raw body HMAC → event `payment.captured` → status `captured` → `cms_payment_captured(order, payment, amount, currency)` | 200 `granted` | 400 invalid signature / `not_captured` / `unknown_order` / `mismatch`; 200 `ignored` other events; 503 DB error (retry); 500 secret missing (retry) | One transaction, order row `FOR UPDATE` |
| Entitlement grant | Order `created` | Verified webhook | — | `cms_grant_payment`: upsert entitlement, expiry = max(end, now) + validity (permanent unchanged), audit row | Item appears in My Courses / My Mock Tests in the same session | — | Order → `verified` once (guarded update) |
| Duplicate webhook | Order `verified` | Same payment again | hmac | `cms_payment_captured` | 200 `duplicate`, no writes | Different payment id → 200 `anomaly` + `payment_anomalies` row | Uniques on Razorpay ids and `entitlements.order_id` |

## 6. Support

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Main-site launcher | — | — | — | — | — | — | Production: WhatsApp link only (§1). D40 "Help" launcher **[PENDING_CLIENT_APPROVAL]** |
| Isolated help origin | Help panel opened | Load `help.financepsuguide.com` | none | Static page; Thunderbolt `embed.js`; first-party `open.js` opens chat, offers "Start chat" after close | Chat visible | ~10 s without widget → "not available" + fallback contacts | CSP `default-src 'none'`; frame-ancestors site only; no cookies observed (D40-6) |
| Thunderbolt conversation | Chat open | Type message | none | Vendor (`api.thunderbolt.com`) | Assistant reply | Vendor outage → fallback text | Vendor sees IP/UA/help origin only; provider terms unconfirmed |
| Human handoff | — | — | — | Not defined | — | — | OPEN_DECISION (CR-26); current human channels are WhatsApp and e-mail |
| E-mail forwarding | Sender | Mail to a domain address | — | Spaceship forwarding (MX efwd) → destination mailbox | Delivered | Not tested; destinations undocumented | OPEN_DECISION (CR-27) |

## 7. Analytics collection **[IMPLEMENTED_DISABLED]**

| Flow | START | ACTION | AUTH | SERVER/API | SUCCESS | FAILURE | SECURITY NOTE |
|---|---|---|---|---|---|---|---|
| Consent | First visit | Accept / continue without | none | none (browser choice) | Beacon only after accept | — | Banner absent unless `PUBLIC_ANALYTICS_COLLECTION="on"` |
| Beacon | Consented | Page view etc. | none (+ optional session) | `POST /api/analytics/collect` (≤20 events, ≤8 KB) → `cms_analytics_ingest`; `cms_analytics_mark_active` with session | 202 | Production: 404 `COLLECTION_OFF` | No IP stored; daily SHA-256 session hash |
| Review / feedback / demographics | Signed in | Submit form | session | RPC `submit_review` / `submit_feedback` / `set_my_demographics` | Saved | Production: forms hidden; RPC 42501 (EXECUTE revoked, 0018) | Activation = `db/activation/d38_collection_on.sql` after privacy approval |

## 8. Route / state table

| Route | Kind | Auth | Cache | Production state |
|---|---|---|---|---|
| `/` | static | none | revalidate | IMPLEMENTED (D42/D43 layout PLANNED) |
| `/courses/`, `/courses/detail/` | static | none / session to buy | revalidate | IMPLEMENTED |
| `/mock-tests/`, `/mock-tests/detail/` | static | none / session to start | revalidate | IMPLEMENTED (purchase disabled) |
| `/mock-tests/attempt/` | static | session + entitled | revalidate | IMPLEMENTED |
| `/library/`, `/library/read/`, `/library/practice/` | static | none / per resource / entitled | revalidate | IMPLEMENTED |
| `/my/courses/`, `/my/mock-tests/` | static | session | revalidate | IMPLEMENTED |
| `/dashboard/` | static | session | `private, no-store` | IMPLEMENTED |
| `/blog/`, `/blog/post/` | static | none | revalidate | IMPLEMENTED |
| `/admin/` | static | owner (server-enforced) | `private, no-store`, noindex | IMPLEMENTED |
| `/accounts/login/`, `/signup/`, `/verify-email/`, `/password/reset/`, `/password/reset/key/`, `/google/done/` | static | none | `no-store` | IMPLEMENTED |
| `/privacy-policy/`, `/terms-and-conditions/`, `/refund-policy/` | static | none | revalidate | IMPLEMENTED |
| `/404.html` | static | none | — | IMPLEMENTED |
| `/model-question-sets/`, `/courses/aai-junior-executive/model-question-sets/` | static | none / per resource | revalidate | PLANNED (D41–D43) |
| `https://help.financepsuguide.com/` | separate Pages project | none | `max-age=0` | Deployed, not linked from production (D40 pending) |
| Not present | — | — | — | `/contact/`, `/previous-papers/`, `/announcements/`, `/help/` |

**Session state machine (browser)**

1. **Signed out.**
2. Sign-in 2xx → **Claim:**
   - 200 → stores the nonce → **Signed in (current)**;
   - 403 `email_not_verified` → **Verify prompt**;
   - 409 → **session_conflict page**.
3. **Signed in (current):**
   - any `PSU01` → clear local state → `/accounts/login/?error=session_conflict`;
   - sign-out → **Signed out**.

**Attempt state machine (server)**

1. `mock_start` → **running** (`submitted_at` NULL, before `deadline_at`).
2. **running**:
   - `mock_checkpoint` → running;
   - `mock_submit` → **finalized** (`finalized_by=student`);
   - any mutating call after the deadline → **finalized** (`finalized_by=deadline`).
3. **finalized** is terminal; repeat submit returns the stored result.

**Order state machine (server)**

1. `pending` → `created` (Razorpay order attached) or `failed`.
2. `created` → `verified` (webhook only).
3. Deletion is impossible (trigger).

## 9. API inventory (canonical; replaces API.md §10 for the live system)

| Method + path | Auth | Purpose |
|---|---|---|
| ANY `/api/auth/*` (allow-listed) | none + Origin (writes) | Neon Auth proxy; D32 limiter |
| POST `/api/session/claim` | Neon Auth cookie + Origin | Issue nonce (newest session only) |
| GET `/api/catalog`, `/api/courses`, `/api/mock-tests`, `/api/blog[/<slug>]`, `/api/announcements`, `/api/reviews?course=` | none | Cached public reads (D22.1) |
| GET `/api/thumbs/<uuid>` | none | Published course thumbnail |
| GET `/api/assets/readable` | session | Library access labels |
| GET `/api/assets/<uuid>/pdf` | session + policy | Stream PDF bytes |
| GET `/api/admin/assets/<uuid>/preview` | owner | Owner PDF preview |
| GET/POST/PATCH/DELETE `/api/admin/*` (~70 routes) | owner | Owner CMS incl. analytics, moderation |
| POST `/api/checkout/create-order` | session + Origin | Create order |
| POST `/api/checkout/verify-payment` | session + Origin | Verify callback signature (grants nothing) |
| POST `/api/razorpay/webhook` | hmac | Payment grant |
| POST `/api/auth-webhooks/neon` | jws | SMS OTP delivery (disabled) |
| POST `/api/analytics/collect` | none (+ optional session) | D38 beacon (OFF) |
| Data API `POST <dataApiUrl>/rpc/<name>` | Bearer JWT + `x-psu-session` | Student RPCs: `my_profile`, `set_username`, `my_courses`, `practice_questions`, `my_mock_tests`, `mock_test_detail`, `mock_start`, `mock_attempt`, `mock_checkpoint`, `mock_submit`, `my_order`, `my_demographics`, `my_review`, (`set_my_demographics`, `submit_review`, `submit_feedback` — revoked) |
