# Backend Data Schema — actual production schema

**Source:** `serverless/db/migrations/0001–0018` (17 files; there is no 0006), equal to the production ledger `psu_meta.applied_migrations` 17/17 at RC7.

**Production verification (RC7):** 36 tables (RLS on all), 1 view, 188 functions, 126 function grants, 1 policy.

**Superseded descriptions:** the Django models (`core/models.py`) and `docs/DATA_MODEL.md` §1–§4 describe superseded or reference designs; their differences are in §9.

**PLANNED, not in production:** migration 0019 (D44), recorded in §8.

## 1. Global access model

| Role | Nature | Privileges |
|---|---|---|
| `neondb_owner` | Migration/operator role; owns all objects and SECURITY DEFINER functions | Bypasses RLS (no `FORCE`). Used only by `neon_prod.py` / `neon_dev.py` and backups (a read-only role for dumps) |
| `authenticator` → `authenticated` | Neon Data API role for signed-in browsers | EXECUTE on student RPC wrappers only; no table privileges |
| `anonymous` | Data API anonymous role | Nothing (explicitly revoked everywhere) |
| `psu_worker` | Pages Functions role (`NOLOGIN NOINHERIT NOBYPASSRLS` in migration; LOGIN/password set by the operator) | `USAGE` on `app_private`; EXECUTE on named functions only; no table privileges |
| `PUBLIC` | — | All revoked |

| Schema | Exposure |
|---|---|
| `public` | Exposed to the Data API: `profiles` (no grants) plus 16 SECURITY INVOKER wrappers |
| `app_private` | Not exposed: all SECURITY DEFINER functions (`SET search_path = pg_catalog, pg_temp`), D32 tables, `superseded_nonces` |
| `cms` | Not exposed: all business tables; no USAGE for any API role |
| `neon_auth` | Neon-managed identity, read only inside DEFINER functions |
| `psu_meta` | Migration ledger (created by the operator scripts) |

**Invariant:** every table has `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL FROM PUBLIC, anonymous, authenticated, psu_worker`. The only policy is `profiles_self_current_session`.

Therefore, in the entity sections below, "SELECT/INSERT/UPDATE/DELETE" always means **through the named functions only**.

## 2. Entities

**Abbreviations:**

| Abbreviation | Meaning |
|---|---|
| PK | Primary key |
| FK | Foreign key |
| UQ | Unique constraint |
| CK | Check constraint |
| IX | Index |
| W | Write |

**Privacy classes:**

| Class | Meaning |
|---|---|
| P0 | Public content |
| P1 | Internal/operational |
| P2 | Personal data |
| P3 | Sensitive personal / financial / security |

### 2.1 Users / auth linkage

#### `neon_auth."user"`, `neon_auth.session`, `neon_auth.verification` (Neon-managed)

| Field | Detail |
|---|---|
| Purpose | Accounts, sessions, verification and reset tokens |
| Columns referenced | `user(id, email, name, "emailVerified", "createdAt")`, `session(id, "userId", "createdAt", "expiresAt")`, `verification(identifier, value, "expiresAt")` |
| Owner of data | Neon Auth |
| Access | Read only inside `claim_session`, `cms_actor`, `my_profile`, `cms_student_search` / `cms_student_access`, `d32_reset_identity`, `review_eligible` |
| Writes | Neon Auth only (via the `/api/auth/*` proxy) |
| Retention | Provider-managed. Deleting a user cascades to `profiles`, `cms.owners`, entitlements, mock entitlements, **mock_attempts**, reviews, feedback, `analytics_active_users` (CR-44) |
| Privacy | P3 (credentials, e-mail) |

#### `public.profiles` (0001; 0017)

| Field | Detail |
|---|---|
| Purpose | One row per user: display username, single-session state, optional demographics |
| PK / FK | `user_id uuid` → `neon_auth."user"(id) ON DELETE CASCADE` |
| Columns | `username` (CK `^[A-Za-z0-9@.+_-]{1,150}$`), `active_session_id uuid`, `active_session_created_at`, `active_session_nonce uuid`, `created_at`, `updated_at`, `age_bracket`, `employment_status`, `exam_interest` (≤60, no control chars), `demographics_updated_at` |
| CK | The three `active_session_*` columns are all NULL or all set; enum CKs per [PRD.md](PRD.md) §4.15 |
| UQ / IX | `profiles_username_ci` UNIQUE on `lower(username)` |
| Policy | `profiles_self_current_session` FOR SELECT TO authenticated USING (`user_id = request_uid() AND session_ok()`) — defence in depth; no SELECT grant exists |
| Trigger | AFTER UPDATE OF `active_session_nonce` → `record_superseded_nonce()` |
| SELECT | Student (own): `my_profile`, `my_demographics` |
| INSERT / UPDATE | `claim_session` (psu_worker: insert row, session columns); `set_username` (own, only while NULL); `set_my_demographics` (**revoked**, 0018) |
| DELETE | Cascade from `neon_auth.user` only |
| Retention | Life of account |
| Privacy | P2 (username, demographics); P3 (session nonce) |

#### `app_private.superseded_nonces` (0004/0005)

| Field | Detail |
|---|---|
| Purpose | Lets the Worker word a stale-session 401 as `session_conflict` |
| PK | `nonce uuid` |
| Columns | `superseded_at` |
| IX | `superseded_at` |
| Access | Trigger writes; psu_worker reads via `cms_nonce_superseded(nonce)` → boolean |
| Retention | Rows older than 30 days are deleted on each displacing login |
| Privacy | P1 (no user id) |

### 2.2 Ownership and audit

#### `cms.owners` (0003)

| Field | Detail |
|---|---|
| Purpose | Who is an owner/admin |
| PK / FK | `user_id` → `neon_auth."user" ON DELETE CASCADE` |
| Columns | `granted_at`, `granted_by` (1–200) |
| Access | Read only inside `cms_actor`. **No function writes it.** Development uses `neon_dev.py grant-owner/revoke-owner` (direct owner SQL). The production provisioning procedure is undocumented (CR-09) |
| Retention | Until revoked; expiry proposal 0006 is stale (CR-45) |
| Privacy | P3 |

#### `cms.audit` (0003; target CK widened through 0017)

| Field | Detail |
|---|---|
| Purpose | Append-only record of every owner mutation and of payment grants |
| PK | `id bigint identity` |
| Columns | `actor uuid` (no FK, outlives the account), `action`, `target`, `target_id`, `at`, `details jsonb` |
| CK | `target ∈ {course, subject, chapter, asset, plan, entitlement, image, practice, mock, mock_question, mock_plan, mock_entitlement, blog, order, announcement, review, feedback}` |
| INSERT | `cms_audit()` from every owner function and `cms_payment_captured` |
| SELECT / UPDATE / DELETE | None by any API role. There is no owner read view (CR-47); no delete path |
| Retention | Permanent |
| Privacy | P2/P3 (actor ids, details) |

### 2.3 Courses and content

#### `cms.courses` (0003; 0008)

| Field | Detail |
|---|---|
| Purpose | Course / exam package |
| PK | `id uuid` |
| Columns | `title` 1–140, `description` ≤5000, `offering_kind` (`generic`, `exam-specific`), `exam_tag` ≤140, `status` (`draft`, `published`, `archived`), `sort_order`, `version`, `created_by`, `created_at`, `updated_at`, `published_at`, `archived_at`, `thumbnail_image_id` → `cms.images RESTRICT` |
| CK | `exam_specific_has_tag` |
| Access | Owner: `cms_create_course`, `cms_update_course`, `cms_set_course_status`, `cms_set_course_thumbnail`, `cms_admin_course`, `cms_admin_catalog`. Public: `cms_public_catalog`, `cms_published_catalog`. Student: titles via `my_courses` |
| DELETE | None (archive only) |
| Cascades | `course_assets`, `course_subjects`, `reviews` |
| Privacy | P0 when published |

#### `cms.subjects`, `cms.chapters` (0003; 0008)

| Field | Detail |
|---|---|
| Purpose | Subject (book) and chapter (leaf, = topic, D10.11) |
| PK | `id` |
| Columns | `title` 1–140, `description` ≤1000, `sort_order`, `created_by`, `created_at`, `updated_at`, `archived_at`; chapters add `subject_id` → subjects RESTRICT |
| IX | `chapters_by_subject(subject_id, sort_order)` |
| Access | Owner: `cms_create_subject`, `cms_create_chapter`, `cms_update_node`, `cms_set_node_archived`, `cms_delete_node` (only when unused), `cms_reorder` (`FOR UPDATE`, exact set). Public: catalogue functions |
| Privacy | P0 |

#### `cms.course_subjects` (0008), `cms.course_assets` (0003)

| Field | Detail |
|---|---|
| Purpose | Course ↔ subject (M:N) and course ↔ asset links |
| PK | Composite |
| FK | course CASCADE; subject/asset RESTRICT |
| Access | Owner: `cms_link_subject` / `cms_unlink_subject`, `cms_link` |
| Privacy | P0 |

#### `cms.assets` (0003; 0008) — content resources

| Field | Detail |
|---|---|
| Purpose | Every document resource (study, MCQ, paper, …) |
| PK | `id uuid` (Worker-generated) |
| Columns | `title`, `kind`, `chapter_id` / `subject_id` (RESTRICT), `exam_tag`, `version_label`, `storage_key` UQ, `byte_size`, `state` (`draft`, `published`, `archived`), `rights_status` (`pending`, `cleared`, `rejected`), `license_kind` (`owned`, `written-permission`, `public-domain`, `compatible-license`), `rights_evidence`, `editorial_approved`, `access_policy` (`private-preview`, `public`, `authenticated-free`, `entitled`; default `entitled`), `version`, `description`, `sort_order`, `current_object_id` → `asset_objects` (deferrable), `first_published_at`, `archived_at`, `created_by`, `published_by`, timestamps |
| **Content types** | `kind ∈ {STUDY_PDF, SUMMARY_PDF, MIND_MAP_PDF, PAPER_PDF, OTHER_PDF, MCQ_PDF, MODEL_PDF}`; the product uses **MCQ_PDF** (chapter-wise MCQ e-books), **STUDY_PDF**, **PAPER_PDF** |
| CK | `storage_key_matches_id` (`^(dev\|prod)/assets/<id>(/<uuid>)?\.pdf$`); `chapter_asset_needs_chapter` (STUDY/MCQ/SUMMARY/MIND_MAP); `model_asset_has_scope`; `approved_publication` (published ⇒ cleared + approved + evidence + licence + launch policy + publisher) |
| IX | `assets_published(kind, created_at DESC) WHERE published`, `assets_by_chapter`, `assets_by_chapter_order` |
| Trigger | `assets_first_published` |
| Access | Owner: create/update/replace/restore/archive/publish/unpublish/delete (`cms_delete_asset` only if never published and unlinked; it returns object keys for R2 deletion); `cms_get_asset` (the only owner read returning `storageKey`). Student: `cms_student_asset_key` (key only if `cms_can_read`), `cms_student_readable`. Public: `cms_public_asset_key` (policy `public` only) |
| Retention | Archive, never overwrite |
| Privacy | P0 content; P1 rights fields |

#### `cms.asset_objects` (0008) — file versions

| Field | Detail |
|---|---|
| Purpose | Immutable versions of an asset's file |
| PK | `id` |
| FK | `asset_id` RESTRICT |
| Columns | `storage_key` UQ, `byte_size`, `sha256` (64 hex), `license_kind`, `rights_evidence`, `uploaded_by`, `uploaded_at`, `replaced_at` |
| CK | `object_key_matches_ids` |
| Access | Owner: `cms_replace_file`, `cms_restore_object`, `cms_asset_objects` (no keys) |
| Retention | Previous objects kept until a client retention policy exists (D25.2(1)) |
| Privacy | P1 |

#### `cms.images` (0008)

| Field | Detail |
|---|---|
| Purpose | Course thumbnails |
| Columns | `storage_key` UQ, `content_type` (`image/jpeg`, `image/png`, `image/webp`), `byte_size` ≤ 2 MiB |
| CK | `image_key_matches_id` |
| Access | Owner `cms_set_course_thumbnail`; public `cms_public_image` (only a published course's thumbnail) |
| Privacy | P0 |

#### `cms.paper_metadata` (0003; 0008)

| Field | Detail |
|---|---|
| Purpose | Optional previous-paper descriptors |
| PK / FK | `asset_id` → assets CASCADE |
| Columns | `paper_number` (>0, nullable), `company`, `role_or_exam`, `exam_year` 1950–2100, `exam_date` |
| Rule | No invented metadata; name-only is valid |
| Access | Owner via resource functions |
| Privacy | P0 |

### 2.4 Practice and mocks

#### `cms.practice_questions` (0009)

| Field | Detail |
|---|---|
| Purpose | Chapter practice MCQs (separate from mock questions) |
| FK | `chapter_id` RESTRICT |
| Columns | `stem` 3–2000, `options jsonb`, `correct_index`, `explanation` 1–4000, `state`, `sort_order`, `version`, timestamps |
| CK | `practice_valid_mcq` (2–6 options ≤500 chars, index in range) |
| Access | Entitled student: `practice_questions(chapter)` returns keys and explanations (D23). Owner CRUD; delete only if never published |
| Privacy | P1 (paid content) |

#### `cms.mock_tests` (0009; 0015)

| Field | Detail |
|---|---|
| Purpose | Formal mock definition and per-test rules |
| Columns | `title`, `description`, `classification` (`subject-wise`, `exam-wise`), `duration_minutes` 1–600, `marks_correct` (0,100], `negative_marks` [0,100], `unanswered_marks` [-100,100], `max_attempts` 1–100 / NULL, `result_visibility` (`on_submit`, `after_close`, `owner_release`), `solution_visibility` (+`never`), `close_at`, `results_released_at`, `status`, `exam_pattern`, `highlights`, … |
| CK | `mock_close_date_when_needed` |
| Access | Public `cms_public_mocks` (counts only); student `mock_test_detail`, `my_mock_tests`; owner CRUD/status (publish needs ≥1 question)/release |
| Privacy | P0 |

#### `cms.mock_questions` (0009)

| Field | Detail |
|---|---|
| Purpose | Mock questions **with answer keys** (server-only) |
| FK | `mock_id` RESTRICT |
| Columns | `stem`, `options`, `correct_index`, `explanation`, `sort_order` |
| Access | Owner only for keys (`cms_admin_mock`, add/update/delete/reorder; options/key locked once attempts exist). Students receive id/stem/options while running; review only after the result and solution rules open |
| Privacy | P1 — secret until released |

#### `cms.course_mocks` (0009)

| Field | Detail |
|---|---|
| Purpose | Course-included mocks (REQ-MOCK-05) |
| PK | `(course_id, mock_id)`, both RESTRICT |
| Access | Owner `cms_set_mock_courses` |
| Privacy | P0 |

#### `cms.mock_attempts` (0009; 0017 IX) — answers/snapshots

| Field | Detail |
|---|---|
| Purpose | One attempt with its frozen rules, frozen question order, answer snapshot and result |
| FK | `mock_id` RESTRICT; `user_id` → `neon_auth.user` **CASCADE** (CR-44) |
| Columns | `attempt_no`, `started_at`, `deadline_at`, `duration_minutes`, `rules jsonb`, `question_ids jsonb`, `answers jsonb` (snapshot), `checkpoint_seq`, `checkpointed_at`, `submitted_at`, `finalized_by` (`student`, `deadline`), `correct_count`, `wrong_count`, `unanswered_count`, `total_questions`, `score numeric(8,2)`, `max_score` |
| CK | `attempt_deadline_after_start`, `attempt_finalized_completely` (`submitted_at ≤ deadline_at`), `attempt_answers_object` |
| UQ / IX | `(user_id, mock_id, attempt_no)`; partial UQ one unfinished per (user, mock); `by_mock`, `by_started`, `by_submitted` |
| Access | Student (own): `mock_start` (I), `mock_attempt` (S), `mock_checkpoint` / `mock_submit` (U, lock-first). Owner: counts only. Never deleted by any function |
| Retention | Kept indefinitely (D28). There is no per-question answer table; answers live in the `answers` snapshot |
| Privacy | P2 |

#### Progress — **no table exists**

`UserChapterProgress` (Django reference) has no Neon equivalent. REQ-DASH-01 progress figures are an OPEN_DECISION (CR-23).

### 2.5 Pricing, orders, entitlements

#### `cms.price_plans` (0008; 0015), `cms.mock_price_plans` (0009; 0015)

| Field | Detail |
|---|---|
| Purpose | Owner-entered course/mock plans |
| FK | `course_id` / `mock_id` RESTRICT |
| Columns | `validity_days` 1–3650, `price_paise` 100–10,000,000, `original_price_paise` (> price or NULL), `on_sale`, `sort_order`, `version`, `archived_at` |
| UQ | One live plan per (target, `validity_days`) |
| Access | Owner CRUD/archive. Public via catalogue/mocks functions. Read by `cms_create_order` |
| Privacy | P0 |

#### `cms.orders` (0010; 0017 IX)

| Field | Detail |
|---|---|
| Purpose | Immutable order snapshot |
| PK | `id uuid` |
| Columns | `user_id` (**no FK**, financial record outlives the account), `target_type` (`course`, `mock_test`), `course_id` / `course_plan_id` / `mock_id` / `mock_plan_id` (RESTRICT), `product_title`, `validity_days`, `amount_paise`, `currency = 'INR'`, `status` (`pending`, `created`, `verified`, `failed`), `razorpay_order_id` UQ (`^order_…`), `razorpay_payment_id` UQ (`^pay_…`), `verified_at`, `failed_at` |
| CK | `order_exactly_one_pricing_plan`, `order_open_has_razorpay_id`, `order_verified_complete`, `order_payment_only_when_verified` |
| Trigger | `orders_immutable`: no DELETE; snapshot immutable; Razorpay ids write-once; transitions only pending→created / pending→failed / created→verified |
| Access | Student: `my_order` (own, without `razorpayOrderId`). psu_worker: `cms_create_order` (I), `cms_attach_razorpay_order`, `cms_fail_order` (own, student proof), `cms_payment_captured` (→ verified). Owner: aggregates only |
| Retention | Permanent |
| Privacy | P3 (financial) |

#### `cms.payment_anomalies` (0010)

| Field | Detail |
|---|---|
| Purpose | Conflicting or reused payment evidence |
| Columns | `order_id` RESTRICT, `kind` (`conflicting_payment`, `payment_reused`), `razorpay_order_id`, `payment_id`, `existing_payment_id`, `amount_paise`, `currency`, `at` |
| Access | INSERT by `cms_payment_captured` only; no read path (CR-47) |
| Privacy | P3 |

#### `cms.entitlements` (0003; 0008; 0010), `cms.mock_entitlements` (0009; 0010)

| Field | Detail |
|---|---|
| Purpose | Access rights |
| PK | `(user_id, course_id)` / `(user_id, mock_id)` |
| FK | user CASCADE; target RESTRICT; `order_id` UQ → orders RESTRICT |
| Columns | `source` (`payment`, `owner-grant`; plus `dev-grant` on courses), `granted_at`, `expires_at` (NULL = permanent), `reason`, `granted_by`, `revoked_at`, `revoked_by`, `revoke_reason`, `updated_at` |
| Active rule | `revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())` |
| Access | Student read via `my_courses` / `mock_test_detail`. Owner `cms_grant_access` / `cms_adjust_access` / `cms_revoke_access` (+ mock variants), audited. psu_worker `cms_payment_captured` → `cms_grant_payment` (row `FOR UPDATE`, D33 expiry formula) |
| DELETE | Never (soft revoke) |
| Privacy | P2 |

### 2.6 Communication and public content

#### `cms.blog_posts` (0009; 0015)

| Field | Detail |
|---|---|
| Columns | `slug` UQ (`^[a-z0-9]+(-[a-z0-9]+)*$`, ≤80), `title`, `excerpt`, `body` ≤50,000, `status`, `category`, publish timestamps |
| Access | Owner CRUD (delete only if never published); public list/post |
| Privacy | P0 |

#### `cms.announcements` (0015)

| Field | Detail |
|---|---|
| Columns | `title` ≤120, `kind` (6 values), `short_message` ≤280, `link_url` (`/path` or `https://`), `priority` 0–100, `starts_at`, `expires_at` (> starts), `status`, `version` |
| Access | Owner CRUD (delete only if never published); public `cms_public_announcements` (≤5 in window) |
| Privacy | P0 |

### 2.7 Analytics, demographics, reviews, feedback (0017) — collection gated OFF

#### `cms.analytics_daily`

| Field | Detail |
|---|---|
| PK | `(day, event, path, target, device, referrer, signed_in)` |
| Columns | Counters `n`. Enums: event (5), device (`mobile`, `tablet`, `desktop`), referrer (`direct`, `internal`, `search`, `social`, `other`) |
| Retention | 24 months |
| Privacy | P1 |

#### `cms.analytics_sessions`

| Field | Detail |
|---|---|
| PK | `(day, session_hash bytea(32))` |
| Columns | `events`, `is_returning` |
| Retention | 90 days |
| Privacy | P2 (pseudonymous) |

#### `cms.analytics_active_users`

| Field | Detail |
|---|---|
| PK | `(day, user_id)`, CASCADE |
| Retention | 90 days |
| Privacy | P2 |

#### `cms.analytics_budget`

| Field | Detail |
|---|---|
| PK | `(day, shard 0–15)` |
| Purpose | Global cap (16 × 18,750 = 300,000 per day) |
| Privacy | P1 |

**Access for the analytics tables:** psu_worker `cms_analytics_ingest` (no session; locks budget and session rows; caps; prunes on the first event of each IST day) and `cms_analytics_mark_active` (student proof). Owner reads aggregates via `cms_owner_analytics`. **The database does not gate ingest;** the Worker flag does (§5).

#### `cms.reviews`

| Field | Detail |
|---|---|
| FK | course CASCADE; user CASCADE |
| UQ | `(course_id, user_id)` |
| Columns | `rating` 1–5, `body` ≤2000, `status` (`pending`, `published`, `rejected`), `version`, `moderated_at` |
| Access | Student `my_review` (S); `submit_review` (I/U, **revoked by 0018**). Owner `cms_set_review_status`. Public `cms_public_reviews` (published only) |
| Retention | Until owner or account deletion (D38-7) |
| Privacy | P2 |

#### `cms.feedback`

| Field | Detail |
|---|---|
| FK | user CASCADE |
| Columns | `category` (7), `message` ≤2000, `status` (`NEW`, `REVIEWED`, `RESOLVED`), `version` |
| IX | `feedback_by_user`, `feedback_by_created`, `feedback_open` |
| Access | Student `submit_feedback` (**revoked by 0018**; 5/h, 20/day, advisory lock). Owner `cms_set_feedback_status`; reads via analytics |
| Retention | As reviews |
| Privacy | P2 |

#### Demographics

These are columns on `public.profiles` (§2.1).

### 2.8 D32 limiter (0012; 0014)

#### `app_private.auth_throttle`

| Field | Detail |
|---|---|
| PK | `(key bytea(32), bucket)`; key = HMAC computed in the Worker, so no e-mail or phone is stored |
| Columns | `bucket` (`signin`, `device`, `email`, `sms`), `shard` (= `key[0] % 16`), window/attempt/strike/block columns, `expires_at`, `sms_sent[]` ≤50 |
| Privacy | P1 |

#### `app_private.auth_throttle_shard`

| Field | Detail |
|---|---|
| PK | `shard` 0–15 |
| Columns | `rows` ≤62,500 (1,000,000 total) |

#### `app_private.auth_device_epoch`

| Field | Detail |
|---|---|
| PK | `key` |
| Columns | `epoch` ≥1 |

#### `app_private.auth_email_budget`

| Field | Detail |
|---|---|
| PK | `day` |
| Columns | `sent` |
| Retention | 30 days |

#### View `app_private.d32_reconcile`

Operator reconciliation (no grants).

**Access for the D32 tables:** psu_worker `d32_hit`, `d32_success`, `d32_reset_identity`, `d32_after_reset`, `d32_email_hit`, `d32_sms_hit`. Pruning is bounded (≤20 rows, `SKIP LOCKED`). Errors: `22023 D32_INVALID_INPUT`, `PSU32 D32_STORAGE_EXHAUSTED`.

## 3. Current-session enforcement

1. `claim_session(user, session, username)` (psu_worker) verifies, in order:
   - the `neon_auth.session` is unexpired and belongs to the user;
   - `emailVerified` is true (else `unverified`);
   - the session is the newest by `("createdAt", id)` (else `session_conflict`).

   It then stores `active_session_id`, `active_session_created_at` and a random `active_session_nonce` under `FOR UPDATE`.
2. **Data API path:**
   - `request_uid()` returns `sub` only when all of these hold: `session_user = 'authenticator'`, role `authenticated`, unexpired `exp`, and a uuid `sub`.
   - `session_ok()` compares the `x-psu-session` request header with the nonce.
   - `require_current_session()` raises `28000` or `PSU01` and is the first statement of every student RPC.
3. **Worker path:** `cms_actor(user, session, nonce, owner)` re-checks:
   - the live `neon_auth.session`;
   - `profiles.active_session_id = session` and `active_session_nonce = nonce`;
   - for owner calls, a `cms.owners` row.

   A leaked `psu_worker` credential alone cannot act for a user: it would also need a live session id plus the matching nonce.

## 4. Owner/admin authorization

- Owner status means a `cms.owners(user_id)` row **and** current-session proof, checked in the database on every owner function. There is no role column, no e-mail match and no client-supplied role.
- Owner functions are psu_worker-only, so the Data API cannot invoke owner actions.
- There is no expiry on owner grants (0006 proposal stale, CR-45).

## 5. Analytics safe-mode gates and collection activation boundaries

| Layer | Gate | Production |
|---|---|---|
| Build | `PUBLIC_ANALYTICS_COLLECTION === "on"` → banner, beacons, student forms | unset → hidden |
| Worker | `ANALYTICS_COLLECTION === "on"` → `/api/analytics/collect` accepts | `"off"` → 404 `COLLECTION_OFF` |
| Database | EXECUTE on `set_my_demographics`, `submit_review`, `submit_feedback` (public + app_private pairs, 6 functions) for `authenticated` | revoked by 0018 (42501) |

**Activation boundary:**
- The client approves the privacy addition, and it is published.
- Then an activation release:
  - applies `serverless/db/activation/d38_collection_on.sql` (grants exactly those 6 functions) as its own approved production change;
  - sets both flags `on`;
  - is followed by a hosted check.
- `d38_collection_off.sql` reverts.
- Ingest itself is not DB-gated; the Worker flag is the only gate for event collection.

## 6. Payment idempotency (REQ-PAY-02, D11.1)

`cms_payment_captured(razorpay_order, payment, amount, currency)` runs as one transaction:
1. Order `FOR UPDATE` by `razorpay_order_id`. Missing, or not in `created`/`verified` → `unknown_order`.
2. Amount, currency and payment-id format must equal the snapshot → else `mismatch` (nothing written).
3. Already verified with the same payment → `duplicate`. With a different payment → anomaly `conflicting_payment`.
4. Payment id used on another order → anomaly `payment_reused`.
5. Guarded `UPDATE … WHERE status='created'` → `cms_grant_payment` (upsert `ON CONFLICT`, renewal per D33) → `cms_audit` → `granted`.

**Database backstops:** UQ `razorpay_order_id`, UQ `razorpay_payment_id`, UQ `entitlements.order_id`, UQ `mock_entitlements.order_id`, plus the immutability trigger.

**The event/status/HMAC checks live in the Worker**, and the function trusts its caller on them (TECHNICAL_REQUIREMENTS §6.5).

## 7. R2 object-key ownership

- Keys exist only in `cms.assets.storage_key`, `cms.asset_objects.storage_key` and `cms.images.storage_key`. All are UQ and CHECK-bound to row ids under the prefix `dev` or `prod`.
- Keys are generated by the Worker, never by the browser.

| Who can obtain a key | Through |
|---|---|
| Owner | `cms_get_asset`, `cms_delete_asset` (keys for R2 deletion of never-published assets) |
| Current-session student | `cms_student_asset_key` (only if `cms_can_read`) |
| Anonymous via Worker | `cms_public_asset_key` (policy `public` only), `cms_public_image` (published course thumbnail only) |

- Keys never leave the Worker in responses to browsers.
- Backup objects live in a separate bucket, never bound to the runtime.

## 8. Auditability and retention

- **Audited:** every owner mutation writes `cms.audit` with actor, action, target, id and details. Payment grants are audited. Anomalies are recorded.
- **Not audited:** student writes — attempts, reviews, feedback, demographics, orders other than through the payment grant.
- **Purges:**

| Function | Prunes |
|---|---|
| `analytics_prune` | Sessions/active users 90 days; counters/budget 24 months |
| `record_superseded_nonce` | 30 days |
| `d32_prune`, e-mail budget | 30 days |

- **Guarded hard deletes:** only never-published drafts and unused nodes.
- **Never deleted:** orders, attempts, entitlements, audit.
- **Account deletion:** cascades would destroy attempts, reviews and feedback, which conflicts with D28 (CR-44). No product path deletes accounts. Account deletion MUST NOT be offered until a retention policy is decided.
- **PLANNED migration 0019 (D44, branch only):**
  - adds `cms_student_list`, `cms_student_detail` and a helper (psu_worker, owner proof);
  - adds `student` to the audit targets;
  - each "View details" is audited;
  - no table changes;
  - the rollback keeps audit rows.

## 9. Differences from the Django reference

| Area | Difference |
|---|---|
| Django only | `Book`, `UserChapterProgress`, per-question `AttemptAnswer`, `UserProfile.phone_number`, `Chapter.pdf_object_key`, one combined `Question` table with A–D options, `duration_months ∈ {3,6,12}` |
| Neon only | Subjects M:N, rights/clearance, versioned objects, images, owners, audit, anomalies, `pending` order status, per-mock rules, announcements, reviews/feedback/analytics, D32 tables |

The Django reference is not a schema source for production.

## 10. Permission matrix

**Cell values:**

| Value | Meaning |
|---|---|
| R / W | Read / write through named functions only (no role has direct table privileges) |
| — | None |
| own | Only the caller's rows |

**Service role** = `psu_worker` acting for the Worker. `neondb_owner` (operator) has full access and is excluded.

| Entity | Anonymous | Student | Entitled student | Owner | Service role |
|---|---|---|---|---|---|
| `neon_auth.*` | — (sign-up/in via Neon Auth proxy) | own e-mail via `my_profile` | same | R e-mail/name via student search/access | R in claim/actor/limiter |
| `public.profiles` | — | R own; W username once; demographics W **revoked** | same | same as student | W session columns (`claim_session`) |
| `superseded_nonces` | — | — | — | — | R (boolean) |
| `cms.owners` | — | — | — | checked only | R in `cms_actor` |
| `cms.audit` | — | — | — | — (written by every owner action) | W (payment grant) |
| courses / subjects / chapters / links / images | R published (catalogue via Worker) | R published; titles of own courses | same | R/W all, archive, reorder | R public catalogue, thumbnails |
| `cms.assets` / `asset_objects` / `paper_metadata` | R `public`-policy content via Worker stream | R `public` + `authenticated-free` via Worker | + `entitled` | R/W all; keys via `cms_get_asset` | key lookup per caller rights |
| `cms.practice_questions` | — | — (42501) | R published, with keys | R/W | — |
| `cms.mock_tests` | R counts | R published detail | + own access fields | R/W, publish, release | R public mocks |
| `cms.mock_questions` | — | — | R running (no keys); keys after rules open | R/W with keys | — |
| `cms.course_mocks` | R (via catalogue) | R | R | W | R |
| `cms.mock_attempts` | — | — (start refused) | I/R/U own; never D | R counts only | — |
| `cms.price_plans` / `mock_price_plans` | R on-sale | R | R | R/W, archive | R (order pricing) |
| `cms.orders` | — | R own (`my_order`); I/U own via Worker | same | aggregates only | I/U (create, attach, fail, verify) |
| `cms.payment_anomalies` | — | — | — | — (no read path) | I |
| `cms.entitlements` / `mock_entitlements` | — | — | R own | R/W grant/adjust/revoke (audited) | I/U (payment grant) |
| `cms.blog_posts` | R published | R | R | R/W | R published |
| `cms.announcements` | R published in window | R | R | R/W | R |
| `cms.reviews` | R published | R own; W **revoked** | same | W status; R via analytics | R published |
| `cms.feedback` | — | W **revoked** | same | W status; R via analytics | — |
| `cms.analytics_*` | — (beacon via Worker; OFF) | — | — | R aggregates | I/U ingest, mark active |
| D32 tables | — | — | — | — | I/U/D via `d32_*` |
| Demographic columns | — | R own; W **revoked** | same | R aggregates (buckets <5 suppressed) | — |

After `d38_collection_on.sql`, students regain W on demographics, reviews (own) and feedback (own).
