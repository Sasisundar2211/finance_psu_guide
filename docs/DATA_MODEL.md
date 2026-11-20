# DATA_MODEL.md — Finance PSU Learning Platform

> **Current contract and deployment state (9 November 2026):** [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md) takes precedence over historical Django/Supabase/runtime examples and stale availability statements below. It distinguishes actual production from unaccepted release candidates, the score-tracking cancellation, the new current-page printing permission, and provider/backup/approval gaps. See [HANDOVER-ACCEPTANCE.md](HANDOVER-ACCEPTANCE.md) for requirement-by-requirement evidence.


> **Client scope amendment — 9 November 2026:** Score tracking is cancelled permanently. Student score history, progress dashboards, performance analytics, historical marks reports, improvement charts and score-tracking API/roadmap commitments are withdrawn. Automatic mock-test scoring is not advertised as available. Historical implementation descriptions below are not current or future product commitments. Retain existing student records and protected legacy data/functions pending separately approved database retirement; preserve payments, entitlements, security audits and reconciliation. See DECISIONS.md, “Score tracking cancellation”.


> **Phase 9 Amendment (DECISIONS.md D18–D30):** the production system of record is now Supabase Postgres with RLS. **§4 below is authoritative for the new architecture.** §1–§3 remain the reference schema of the Django implementation; every invariant in them carries forward unless §4 says otherwise.

PostgreSQL 18, accessed via Django's ORM. Every entity below traces to a requirement in REQUIREMENTS.md. Fields marked **[Assumption]** are needed to satisfy a confirmed requirement but weren't explicitly enumerated in a source document. This is a simple Django/Postgres monolith by design — no Redis, no Celery, no microservices, no event bus, no speculative abstractions (consistent with the approved stack and DECISIONS.md D9/D10/D11).

## 1. Entities

### User — *[Superseded by D19: `auth.users`; see §4]*
**Django's built-in `django.contrib.auth.models.User`, used unmodified — no custom `AUTH_USER_MODEL`.**
- Standard fields only: `id`, `username`, `email`, `password` (hashed), `date_joined`, plus Django's native `is_staff`/`is_superuser` and the standard permissions/groups system. `username` is the active login credential (SECURITY.md §3, `ACCOUNT_LOGIN_METHODS = {"username"}`) — `email` is collected and verified but is not itself the login identifier.
- **Admin authorization uses `is_staff`/`is_superuser`/Django permissions natively — there is no custom `User.is_admin` field.** An earlier draft of this document listed a custom `is_admin` boolean alongside "Django's built-in user model," which was self-contradictory (DECISIONS.md D10). Corrected: REQ-MOCK-03's "admin" is simply a `User` with `is_staff=True` (and `is_superuser=True` for full access), managed the same way any Django Admin operator account is.
- **Email verification (REQ-ACC-01) — [Resolved implementation baseline, not stack-doc-mandated]:** the approved stack specifies django-allauth email confirmations. Finance PSU's implementation baseline (DECISIONS.md D11.6) configures `ACCOUNT_EMAIL_VERIFICATION = "mandatory"`, so an unverified signup cannot log in until they click the verification link Brevo sends (REQ-ACC-01, SECURITY.md §3, TESTING.md).
- **Google Login (REQ-ACC-04 — client-approved post-freeze scope addition, DECISIONS.md D14): no custom `GoogleAccount`/social-identity table is added to this schema.** `allauth.socialaccount` owns its own framework tables (`SocialAccount`, `SocialApp`, `SocialToken`) that link a Google identity to a stock `User` row via a plain FK — these are allauth's tables, not a Finance-PSU-designed model, and are not enumerated further here since they aren't part of this project's own schema design. `SocialToken` rows are not populated for this integration (`SOCIALACCOUNT_STORE_TOKENS = False`, SECURITY.md §3) — Finance PSU never persists a Google access/refresh token. The stock `User` row created or matched via Google login is identical in shape to one created via local signup — same table, same fields, no branch in `User` itself for "how this account authenticates."

### UserProfile *(REQ-ACC-02 single active session + REQ-DASH-04 Profile — REQUIREMENTS.md §7 items 2 & 3, client-frozen)* — *[Amended by D19/D20: `profiles` adds `username` (display only); `active_session_key` → `active_session_id`; see §4]*
- `id`, `user` (FK → User, one-to-one), `active_session_key` (tracking hash — the current session's key; a mismatch on any request triggers `session.flush()` + `logout()` + redirect to `/accounts/login/?error=session_conflict`, per REQ-ACC-03), `phone_number` (CharField, max_length=15, null=True).
- **No other fields.** These three (plus `user`) are exactly what the client froze — no timestamp or other field has been added here; "recently accessed course" (§ below) is tracked on `UserChapterProgress`, not here, so there was no other corrected requirement that needed a new `UserProfile` field.
- Password changes go through django-allauth's own forms, not a custom field here.

### Course
- `id`, `title`, `short_description`, `full_description`, `thumbnail`, `subjects_covered` (text/JSON list), `is_published`.

### PricingPlan *(REQ-WEB-04 — 3/6/12 month validity options)*
- `id`, `course` (FK → Course), `duration_months`, `price_paise` (positive integer — see Order below for why money is stored in paise, not rupees).

### Book *(REQ-COURSE-01 — course → book hierarchy)*
- `id`, `course` (FK → Course), `title`, `order`.

### Chapter
- `id`, `book` (FK → Book), `title`, `order`, `pdf_object_key` (CharField — private R2 object path, **not** a Django `FileField`/`ImageField` and never a public URL; see API.md §7 "Chapter PDF upload" for how it gets populated).
- [Resolved provenance — DECISIONS.md D10 item 11] **`Chapter` is the persisted leaf content/topic unit for this build.** The invoice says "course/book/chapter/topic structure" and the workflow doc uses "chapter/topic" interchangeably; there is no separate `Topic` table. Where source documents say "topic," read "Chapter." This was previously true in practice but never stated explicitly — stated now so no one later assumes a `Topic` model exists.

### UserChapterProgress *(REQ-DASH-01 — "course progress %", "completed topic count", AND "recently accessed course")*
- `id`, `user` (FK → User), `chapter` (FK → Chapter), `is_completed` (bool, default `False`), `last_accessed_at` (DateTimeField, auto-updated).
- **Constraint:** unique together on (`user`, `chapter`).
- **Upsert behavior**, triggered by every successful, *entitled* chapter PDF signed-URL request (API.md §3):
  - Row is created if it doesn't exist.
  - `is_completed` flips to `True` the first time the student opens that chapter's PDF viewer [Assumption, unchanged from the original design] — it never flips back to `False`.
  - `last_accessed_at` is set to `now()` on **every** valid access, first or repeat — this is what's new in this pass.
- **Course progress %** = `is_completed=True` rows for that course's chapters ÷ total chapters in the course, for the given student (unchanged).
- **"Recently accessed course" (REQ-DASH-01) — corrected this pass, DECISIONS.md D11.5:** the `course` of whichever `UserChapterProgress` row has the maximum `last_accessed_at`, **restricted to courses the student currently has an active (non-expired) `Enrollment` for.** An expired course's access history must not surface as "recently accessed" even if it's the most recent row on file — expired access isn't accessible access. If no accessed course currently has an active `Enrollment`, "recently accessed course" is empty/null, not a stale expired one. No second tracking table was added — this one field, filtered by `Enrollment`, answers both "completed topic count" and "recently accessed course." Query shape:
  ```python
  active_course_ids = Enrollment.objects.filter(
      student=student, expires_at__gt=now(),
  ).values_list("course_id", flat=True)
  recent = UserChapterProgress.objects.filter(
      user=student, chapter__book__course_id__in=active_course_ids,
  ).order_by("-last_accessed_at").first()
  ```

### MockTest *(REQ-MOCK-02 — purchasable independently of courses)*
- `id`, `title`, `description`, `duration_minutes`, `is_published`.

### MockTestPricingPlan
- `id`, `mock_test` (FK → MockTest), `price_paise` (positive integer). [Assumption — workflow doc shows mock tests are purchased but doesn't detail their own plan/validity structure the way courses have 3/6/12-month plans; modeled as a simple one-time purchase unless told otherwise.]

### CourseMockTest *(DECISIONS.md D10 item 3 — course-included mock tests, REQ-MOCK-05)*
The workflow doc says a purchased course gives access to "Notes / MCQs / Mock Tests" — i.e. a course can *include* formal Mock Tests, on top of Mock Tests also being independently purchasable (REQ-MOCK-02). The original model only supported the standalone path; this join table adds the missing one.
- `id`, `course` (FK → Course), `mock_test` (FK → MockTest), `order` (integer — display ordering within the course).
- **Constraint:** unique together on (`course`, `mock_test`).
- A course's "mock test count" (REQ-WEB-03/04 card field) is derived from `CourseMockTest.objects.filter(course=course).count()`, not a free-standing number.
- See API.md §4 for the resulting `can_access_mock_test(user, mock_test)` authorization rule this table feeds.

### Question *(REQ-MOCK-03 — admin-managed question bank; REQ-COURSE-05 — REQUIREMENTS.md §7 item 8, client-frozen)*
- `id`, `mock_test` (FK → MockTest, nullable), `chapter` (FK → Chapter, nullable), `text`, `option_a`, `option_b`, `option_c`, `option_d`, `correct_option`, `explanation` [Assumption — common for MCQ platforms, not explicitly requested].
- **Constraint (corrected this pass, DECISIONS.md D11.8): exactly one of `mock_test` / `chapter` is set, enforced as a real DB `CheckConstraint`** — both FK columns live on the `Question` row itself, so this doesn't need to span tables the way the `AttemptAnswer`↔`Attempt` invariant below does; Postgres enforces it directly:
  ```python
  CheckConstraint(
      check=(
          Q(mock_test__isnull=False, chapter__isnull=True)
          | Q(mock_test__isnull=True, chapter__isnull=False)
      ),
      name="question_exactly_one_target",
  )
  ```
  A single shared table serves both formal Mock Tests (`mock_test` set, `chapter` null — timed, autosaved, deferred results) and untimed per-chapter Practice MCQs (`chapter` set, `mock_test` null — immediate correct/incorrect feedback on selection, no `Attempt`/`AttemptAnswer` row created). Entered manually via Django Admin only *[tooling superseded by D25: "the admin workflow"; manual-entry-only unchanged]* — no bulk/CSV/Excel/JSON importer is in scope.

### MockTestEnrollment
- `id`, `student` (FK → User), `mock_test` (FK → MockTest), `purchased_at`, `order` (FK → Order, **unique** — see §3 Constraints).

### Attempt *(REQ-MOCK-01)*
- `id`, `student` (FK → User), `mock_test` (FK → MockTest), `started_at`, `submitted_at` (null while in progress), `time_limit_minutes` (copied from `mock_test.duration_minutes` at start, so later edits to the test don't retroactively change an in-progress attempt), `score`, `total_questions`.
- **Server-authoritative deadline** = `started_at + time_limit_minutes`. Computed at request time from these two stored fields — no extra column needed. See API.md §5 for the enforcement path (autosave/submit both check the server's own clock against this deadline; client-supplied timestamps are never trusted).
- **Row-locking discipline (corrected this pass, DECISIONS.md D11.2):** every mutating operation on an `Attempt` — autosave, manual submit, and deadline auto-finalization — acquires `Attempt.objects.select_for_update()` inside `transaction.atomic()` **before** reading `submitted_at`, computing the deadline check, or writing anything. This serializes concurrent autosave/submit calls on the same attempt through Postgres's row lock, so two near-simultaneous requests can't both observe "not yet submitted" and both try to finalize/score it. No Celery/Redis — the lock is a plain Postgres row lock held for the duration of one short request.

### AttemptAnswer *(REQ-MOCK-01 autosave, REQ-MOCK-04 server-synced)* — *[Storage shape superseded by D21: one compact snapshot per attempt; invariant unchanged; see §4]*
- `id`, `attempt` (FK → Attempt), `question` (FK → Question), `selected_option` (nullable — unanswered), `saved_at`.
- **Constraint:** unique together on (`attempt`, `question`) — autosave is an upsert of this row per (attempt, question), never a second row for the same question.
- **Invariant:** `question` must belong to the same `MockTest` as `attempt` (i.e. `question.mock_test_id == attempt.mock_test_id`). This spans two FK'd tables, so it's enforced in application logic at write time (the autosave/submit view), not as a raw SQL `CHECK` — a cross-table DB-level constraint here would need a trigger, which is more machinery than this invariant is worth (CLAUDE.md "Simplicity First").
- Final submit is a status flip on `Attempt` (`submitted_at`, `score`), not a new write path; submitting twice is idempotent (API.md §5) — the second call returns the already-stored score rather than rescoring.

### Order *(REQ-PAY-01–03 — redesigned this pass; see DECISIONS.md D10)*
- `id`, `student` (FK → User).
- `course_pricing_plan` (FK → PricingPlan, **nullable**), `mock_test_pricing_plan` (FK → MockTestPricingPlan, **nullable**). **Exactly one of these two is set** — enforced by a DB `CHECK` constraint (`(course_pricing_plan_id IS NOT NULL) != (mock_test_pricing_plan_id IS NOT NULL)`), not just application logic. This replaces an earlier `item_type`/`item_id` generic-polymorphic design that had no DB-level foreign-key integrity — see DECISIONS.md D10 for why the FK+CHECK approach was chosen instead and why the polymorphic design is no longer used anywhere in this doc set.
- `razorpay_order_id` (CharField, **unique, not null** — created and set *before* the student ever reaches Razorpay's checkout; this is what the webhook looks up by, see API.md §2).
- `razorpay_payment_id` (CharField, **nullable, unique when set** — only populated once a payment is verified).
- `amount_paise` (positive integer — the smallest INR unit; captured server-side from the pricing plan at order-creation time, **never** trusted from the client or from Razorpay's webhook payload for anything other than cross-checking).
- `currency` (CharField, default `"INR"`).
- `status` (`created` | `verified` | `failed`).
- `verified_at` (nullable).
- `Enrollment`/`MockTestEnrollment` rows are only created after `status = verified`, inside the same atomic transaction as the webhook's row-locked update (API.md §2) — never on `created` alone, and never twice for the same `Order` (see §3 Constraints).

### Enrollment *(REQ-DASH-02, REQ-PAY-03 — purchase → access mapping)*
- `id`, `student` (FK → User), `course` (FK → Course), `pricing_plan` (FK → PricingPlan), `purchased_at`, `expires_at` (derived from `pricing_plan.duration_months`), `order` (FK → Order, **unique** — see §3 Constraints).
- Access check for REQ-COURSE-04: `Enrollment` exists for this student+course and `expires_at > now()`.

### BlogPost *(REQ-WEB-05)*
- `id`, `title`, `slug`, `body`, `published_at`, `author` (FK → User, admin).

## 2. Notes — *[Reference-schema notes; `active_session_key` superseded by D20's `active_session_id`; autosave storage superseded by D21; see §4]*

- No Redis/Valkey/queue table exists in the approved stack, so `UserProfile.active_session_key` and autosave both go straight to Postgres rather than an in-memory store — consistent with ARCHITECTURE.md §3.2.
- `PricingPlan`/`MockTestPricingPlan` are separate from `Order`/`Enrollment` so a plan's price can change without mutating historical orders (`Order.amount_paise` is captured at purchase time).
- Practice MCQ answer-checks (`chapter`-linked `Question`s) are stateless — no `Attempt`/`AttemptAnswer` row is written, since there's no attempt to track for an untimed, immediate-feedback practice question.
- **Money is stored in paise (integer), never rupees/decimal, anywhere a Razorpay amount is involved** (`Order.amount_paise`, `PricingPlan.price_paise`, `MockTestPricingPlan.price_paise`). Razorpay's own API operates in paise natively, so this avoids a rupee↔paise conversion step (and its rounding-error risk) at the one place — payment verification — where a unit mistake would be a money bug, not a display bug.

## 3. Database Constraints (Invariants)

The complete list of DB-level constraints this design relies on — deliberately minimal, nothing speculative:

| Table | Constraint |
|---|---|
| `CourseMockTest` | unique(`course`, `mock_test`) |
| `UserChapterProgress` | unique(`user`, `chapter`) |
| `AttemptAnswer` | unique(`attempt`, `question`) |
| `Order` | unique(`razorpay_order_id`); unique(`razorpay_payment_id`) where not null; `CHECK` exactly one of `course_pricing_plan`/`mock_test_pricing_plan` set |
| `Question` | `CHECK` exactly one of `mock_test`/`chapter` set — **corrected this pass, DECISIONS.md D11.8: a real DB `CheckConstraint`**, not application logic (both FKs live on the same row, so Postgres enforces it directly; see `Question` entity note above) |
| `Enrollment` | unique(`order`) — one verified `Order` can never produce two `Enrollment` rows |
| `MockTestEnrollment` | unique(`order`) — same guarantee for the standalone mock-test purchase path |

No Redis, no Celery, no microservices, no event bus, no speculative abstractions were added to satisfy any of the above — every one of these is a plain Postgres `UNIQUE`/`CHECK` constraint or, where a constraint would need to span two FK'd tables, an application-layer check at the one or two write paths that touch it.

## 4. Phase 9 Schema Mapping (DECISIONS.md D18–D30) — authoritative for the new architecture

> **D31 (2026-09-26):** Supabase in this section is replaced by Neon (Neon Auth, Neon Data API, Neon Postgres), with a same-origin auth proxy (D31.1) and a Worker-issued session nonce (D31.2). Read every Supabase mechanism here through the substitution table in DECISIONS.md D31. Requirements and guarantees are unchanged.

§1–§3 describe the Django schema of the functional reference implementation. Under D18 the system of record is **Supabase Postgres**, with schema changes delivered as versioned SQL migrations plus tests (CLAUDE.md: a documentation update alone is never enough).

- **What carries forward unchanged:** every entity, invariant and constraint in §1–§3, except where the table below says otherwise. This includes `question_exactly_one_target`, `order_exactly_one_pricing_plan`, unique `razorpay_order_id`, unique non-null `razorpay_payment_id`, `unique(order)` on both enrollment tables, and unique `(user, chapter)` / `(course, mock_test)`.
- **Exact DDL** (column types, index names) is fixed by the 9B migration and its tests. This section fixes semantics only.

| Django (reference) | Supabase (target) | Change | Decision |
|---|---|---|---|
| `auth.User`, allauth `EmailAddress`, `django_session` | `auth.users`, Supabase session records (Supabase-managed) | Email is the login identifier; mandatory confirmation. Admin authorization no longer uses `is_staff` in production (D25). | D19 |
| allauth `SocialAccount` / `SocialApp` / `SocialToken` | Supabase-managed identity rows | Google linked only where Supabase treats the verified email as the same identity; no provider tokens persisted by Finance PSU | D19 |
| `UserProfile(user, active_session_key, phone_number)` | `profiles(user_id → auth.users, username, active_session_id uuid, phone_number varchar(15))` | `username`: unique display identity only, never a login credential. `active_session_key` is replaced by `active_session_id` (JWT `session_id`). Students may update `phone_number` only; `active_session_id` is written only by `claim_session()`. The row is created by a trigger when an `auth.users` row is inserted (parity with the Django `post_save` signal). | D19, D20 |
| `Course`, `PricingPlan`, `Book`, `Chapter`, `MockTest`, `MockTestPricingPlan`, `CourseMockTest`, `BlogPost` | Same entities | `chapters.pdf_object_key` is never readable by students. `blog_posts.author` becomes an author display name, because admin users are not application accounts (D25). | D18, D25 |
| `Question` | `questions` | Same exactly-one-target `CHECK`. **No direct student read of the table.** Formal mock payloads (text and options only) come from private R2 or server functions. Practice payloads may include answers and explanations (D23). | D22, D23 |
| `UserChapterProgress` | `user_chapter_progress` | Written only by the chapter authorization function; same upsert semantics and D11.5 active-enrollment rule | D24 |
| `Attempt` + `AttemptAnswer` (row per question) | `attempts` with a compact answer snapshot plus checkpoint sequence and saved-at metadata | One snapshot per attempt replaces row-per-question storage. The "question belongs to this attempt's mock test" invariant is still enforced on every write, inside the locked database function. Lock-first discipline (D11.2) is unchanged. | D21 |
| — | archival attempt-detail object in private R2 (optional) | Only if database-size pressure requires it. The summary stays in Postgres. **No destructive deletion** without a client-confirmed retention policy. | D28 |
| `Order`, `Enrollment`, `MockTestEnrollment` | Same entities | No client write access at all; written only by server-only functions called from Workers. Constraints unchanged. | D18 |
| — | `payment_anomalies` (server-only) | Durable record of a conflicting payment on an already-verified order (replaces an application log line) | D18.4 |
| — | `previous_papers` | New; see §4.1 | D29 |

**`profiles` student-profile columns (REQ-ACC-05; D63 migration 0028, D67 migration 0029).** All nullable (NULL = not answered yet); existing rows are never rewritten by a migration.

| Column | Type / check | Written by | Notes |
|---|---|---|---|
| `full_name` | text, 2–100 chars, no control chars | `complete_my_profile()` | Prefilled from the sign-in name. |
| `mobile` | text, `^\+91[6-9][0-9]{9}$` | `complete_my_profile()` | E.164; not OTP-verified; masked in the owner list. |
| `qualification` | text, fixed code list | `complete_my_profile()` | D63-6 list. |
| `referral_source` | text, fixed code list | `complete_my_profile()` | D63-6 list. |
| `pin_code` | text, `^[1-9][0-9]{5}$` | `complete_my_profile()` 5-arg (0029) | Indian postal PIN, kept as text. |
| `profile_completed_at` | timestamptz; CHECK requires the four 0028 answers | first successful save | Kept on later edits. The PIN is not part of this CHECK, so pre-0029 completions stay valid; `pinCodeRequired` tracks it. |

The e-mail is never stored here; it is always read from `neon_auth."user"`.

### 4.1 `previous_papers` (REQ-PAPERS-01…07, D29)

- **Columns:**
  - `id`;
  - `drive_file_id` (unique; provenance and import idempotency key);
  - `original_filename` (verbatim);
  - `drive_md5`;
  - `byte_size`;
  - `sha256`;
  - `r2_object_key` (unique; `previous-papers/v1/<drive_file_id>/<sha256>.pdf`);
  - `paper_number` (nullable integer parsed from the filename; **not unique**, so duplicates are supported);
  - `source_suffix` (nullable raw text after the number, e.g. `_NLC`, `-watermark`; never expanded);
  - `filename_marked_watermark` (derived from the filename only);
  - `display_title` (defaults to the original filename without `.pdf`; admin-editable);
  - `is_published` (default `false`);
  - import timestamp and import run id.
- **No invented metadata:** no year, exam, organization, subject or page count.
- **No PDF bytes:** no binary or large-object column exists anywhere in the schema (enforced by a schema test, TESTING.md §6).
- **Index** on `(paper_number, id)` for keyset pagination (`paper_number NULLS LAST, id`).
- **Students never see:** `drive_file_id`, `drive_md5`, `sha256`, `r2_object_key`.
- **Access:** governed by one policy function whose rule is **[Open]** (D29). Until the client decides, it **denies all students** (fail-closed).

### 4.2 RLS baseline (D18, D20)

- RLS is enabled on **every** table in exposed schemas.
- Anonymous clients can read nothing at runtime; public catalog content is static (D22).
- Every protected policy includes `app.is_current_session()`.
- Students can read only their own `profiles`, `enrollments`, `mock_test_enrollments`, `orders`, `attempts` and `user_chapter_progress` rows.
- `books`/`chapters` are readable only with an active entitlement to the course.
- `questions`, `payment_anomalies` and all provenance columns are never client-readable.
- All entitlement-creating, attempt-mutating and session-claiming writes go through `SECURITY DEFINER` functions. These live in a non-exposed schema with a fixed `search_path` and explicit `EXECUTE` grants.
