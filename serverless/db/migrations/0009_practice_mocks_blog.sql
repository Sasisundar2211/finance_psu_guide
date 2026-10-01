-- 0009 — practice MCQs, mock tests, blog (P2a owner authoring + P2b student experience)
--
-- REQ-CMS-05/06/07/08, REQ-COURSE-05, REQ-MOCK-01/02/04/05, REQ-DASH-03, REQ-WEB-05;
-- DECISIONS.md D21, D22.1, D23, D25.1, D25.2 item 4, D28. Development slice for Neon branch
-- `phase9-development` ONLY (D25.2 item 5). Same conventions as 0003/0008:
--   * tables in the non-exposed `cms` schema: RLS on, no policies, no grants;
--   * owner operations: app_private SECURITY DEFINER, pinned search_path, EXECUTE for psu_worker
--     only, owner + CURRENT session re-checked by cms_actor() in the function's own transaction;
--   * student operations (D18.2: browser → Data API RPC): app_private SECURITY DEFINER behind a
--     thin SECURITY INVOKER wrapper in `public`, EXECUTE for `authenticated` only, current session
--     enforced by require_current_session() (D20);
--   * public catalogue reads (D22.1): published rows only, EXECUTE for psu_worker only.
--
-- Mock tests (D21/D23/D25.2 item 4):
--   * every rule is per test (duration, marks, negative marks, unanswered marks, attempts,
--     result/solution visibility); an attempt freezes the rules and the question order at start;
--   * formal answer keys live only in cms.mock_questions; nothing returns them to a student
--     before the attempt is submitted AND the test's solution rule allows it;
--   * one compact answer snapshot per attempt (checkpoint with a monotonic sequence);
--   * every attempt write locks the attempt row FIRST, then reads clock_timestamp() (the time
--     after the lock wait — never now(), which is the transaction start), then decides;
--   * the deadline is the server's: a late checkpoint/submit never adds an answer; the attempt is
--     finalized at its deadline from what was stored in time. Late writes RETURN a status instead
--     of raising, so that the finalization commits;
--   * questions of a test that has attempts are locked except for wording (stem, explanation);
--   * attempts are never deleted (D28): the test row is protected by ON DELETE RESTRICT.
-- Practice (D23): answers + explanations may reach an ENTITLED student (immediate feedback is
-- client-side); practice and mock questions are separate tables (D25.2 item 4).
--
-- Rollback: db/rollback/0009_practice_mocks_blog.down.sql (refuses once 0009 data exists).

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.price_plans') IS NULL OR to_regprocedure('app_private.cms_can_read(uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION 'migration 0008 not found; apply it first';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Validation helper (used by CHECK constraints)
-- ---------------------------------------------------------------------------
-- 2–6 non-blank string options (≤ 500 chars each) and a correct index inside them.
CREATE FUNCTION app_private.cms_valid_mcq(p_options jsonb, p_correct integer)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN p_options IS NULL OR jsonb_typeof(p_options) <> 'array' OR p_correct IS NULL THEN false
                WHEN jsonb_array_length(p_options) NOT BETWEEN 2 AND 6 THEN false
                ELSE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_options) o
                                 WHERE jsonb_typeof(o) <> 'string' OR length(trim(o #>> '{}')) NOT BETWEEN 1 AND 500)
                     AND p_correct >= 0 AND p_correct < jsonb_array_length(p_options) END
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE cms.practice_questions (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    chapter_id         uuid NOT NULL REFERENCES cms.chapters (id) ON DELETE RESTRICT,
    stem               text NOT NULL CHECK (length(trim(stem)) BETWEEN 3 AND 2000),
    options            jsonb NOT NULL,
    correct_index      integer NOT NULL,
    explanation        text NOT NULL CHECK (length(trim(explanation)) BETWEEN 1 AND 4000),
    state              text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'archived')),
    sort_order         integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    version            bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by         uuid NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    first_published_at timestamptz,
    archived_at        timestamptz,
    CONSTRAINT practice_valid_mcq CHECK (app_private.cms_valid_mcq(options, correct_index))
);
CREATE INDEX practice_by_chapter ON cms.practice_questions (chapter_id, sort_order, created_at);

CREATE TABLE cms.mock_tests (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title               text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
    description         text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
    classification      text NOT NULL CHECK (classification IN ('subject-wise', 'exam-wise')),
    duration_minutes    integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 600),
    marks_correct       numeric(6,2) NOT NULL CHECK (marks_correct > 0 AND marks_correct <= 100),
    negative_marks      numeric(6,2) NOT NULL CHECK (negative_marks >= 0 AND negative_marks <= 100),
    unanswered_marks    numeric(6,2) NOT NULL DEFAULT 0 CHECK (unanswered_marks BETWEEN -100 AND 100),
    max_attempts        integer CHECK (max_attempts BETWEEN 1 AND 100),          -- NULL = unlimited
    result_visibility   text NOT NULL CHECK (result_visibility IN ('on_submit', 'after_close', 'owner_release')),
    solution_visibility text NOT NULL CHECK (solution_visibility IN ('never', 'on_submit', 'after_close', 'owner_release')),
    close_at            timestamptz,
    results_released_at timestamptz,
    status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
    sort_order          integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    version             bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by          uuid NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    published_at        timestamptz,
    archived_at         timestamptz,
    CONSTRAINT mock_close_date_when_needed CHECK (
        close_at IS NOT NULL OR (result_visibility <> 'after_close' AND solution_visibility <> 'after_close'))
);

CREATE TABLE cms.mock_questions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mock_id       uuid NOT NULL REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    stem          text NOT NULL CHECK (length(trim(stem)) BETWEEN 1 AND 4000),
    options       jsonb NOT NULL,
    correct_index integer NOT NULL,
    explanation   text NOT NULL DEFAULT '' CHECK (length(explanation) <= 4000),
    sort_order    integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mock_question_valid_mcq CHECK (app_private.cms_valid_mcq(options, correct_index))
);
CREATE INDEX mock_questions_by_mock ON cms.mock_questions (mock_id, sort_order, created_at);

CREATE TABLE cms.course_mocks (
    course_id  uuid NOT NULL REFERENCES cms.courses (id) ON DELETE RESTRICT,
    mock_id    uuid NOT NULL REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    linked_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, mock_id)
);
CREATE INDEX course_mocks_by_mock ON cms.course_mocks (mock_id);

CREATE TABLE cms.mock_price_plans (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mock_id       uuid NOT NULL REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    validity_days integer NOT NULL CHECK (validity_days BETWEEN 1 AND 3650),
    price_paise   integer NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000),   -- ₹1 .. ₹1,00,000
    on_sale       boolean NOT NULL DEFAULT false,
    sort_order    integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    version       bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    archived_at   timestamptz
);
CREATE UNIQUE INDEX mock_price_plans_one_live_per_validity ON cms.mock_price_plans (mock_id, validity_days)
    WHERE archived_at IS NULL;

CREATE TABLE cms.mock_entitlements (
    user_id       uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    mock_id       uuid NOT NULL REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    source        text NOT NULL CHECK (source IN ('owner-grant', 'payment')),
    granted_at    timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz,
    reason        text CHECK (length(reason) <= 500),
    granted_by    uuid,
    updated_at    timestamptz,
    revoked_at    timestamptz,
    revoked_by    uuid,
    revoke_reason text CHECK (length(revoke_reason) <= 500),
    PRIMARY KEY (user_id, mock_id)
);
CREATE INDEX mock_entitlements_by_mock ON cms.mock_entitlements (mock_id);

CREATE TABLE cms.mock_attempts (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mock_id          uuid NOT NULL REFERENCES cms.mock_tests (id) ON DELETE RESTRICT,
    user_id          uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    attempt_no       integer NOT NULL CHECK (attempt_no >= 1),
    started_at       timestamptz NOT NULL,
    deadline_at      timestamptz NOT NULL,
    duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 600),
    rules            jsonb NOT NULL,           -- marks frozen at start: {marksCorrect, negativeMarks, unansweredMarks}
    question_ids     jsonb NOT NULL,           -- membership + order frozen at start
    answers          jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {question id: option index}
    checkpoint_seq   bigint NOT NULL DEFAULT 0 CHECK (checkpoint_seq >= 0),
    checkpointed_at  timestamptz,
    submitted_at     timestamptz,
    finalized_by     text CHECK (finalized_by IN ('student', 'deadline')),
    correct_count    integer,
    wrong_count      integer,
    unanswered_count integer,
    total_questions  integer,
    score            numeric(8,2),
    max_score        numeric(8,2),
    CONSTRAINT attempt_deadline_after_start CHECK (deadline_at > started_at),
    CONSTRAINT attempt_finalized_completely CHECK (
        (submitted_at IS NULL AND finalized_by IS NULL AND score IS NULL)
        OR (submitted_at IS NOT NULL AND submitted_at <= deadline_at AND finalized_by IS NOT NULL
            AND score IS NOT NULL AND total_questions IS NOT NULL)),
    CONSTRAINT attempt_answers_object CHECK (jsonb_typeof(answers) = 'object'),
    UNIQUE (user_id, mock_id, attempt_no)
);
CREATE UNIQUE INDEX mock_attempts_one_unfinished ON cms.mock_attempts (user_id, mock_id) WHERE submitted_at IS NULL;
CREATE INDEX mock_attempts_by_mock ON cms.mock_attempts (mock_id);

CREATE TABLE cms.blog_posts (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
    title              text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
    excerpt            text NOT NULL DEFAULT '' CHECK (length(excerpt) <= 300),
    body               text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 50000),
    status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    version            bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by         uuid NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    published_at       timestamptz,
    first_published_at timestamptz
);
CREATE INDEX blog_posts_published ON cms.blog_posts (published_at DESC) WHERE status = 'published';

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog'));

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['practice_questions', 'mock_tests', 'mock_questions', 'course_mocks', 'mock_price_plans',
                             'mock_entitlements', 'mock_attempts', 'blog_posts'] LOOP
        EXECUTE format('ALTER TABLE cms.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON TABLE cms.%I FROM PUBLIC, anonymous, authenticated, psu_worker', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- JSON shapes (internal; SECURITY INVOKER, called only from definer functions)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_practice_json(x cms.practice_questions)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', x.id, 'chapterId', x.chapter_id, 'stem', x.stem, 'options', x.options,
        'correctIndex', x.correct_index, 'explanation', x.explanation, 'state', x.state, 'version', x.version,
        'sortOrder', x.sort_order, 'firstPublishedAt', x.first_published_at, 'archivedAt', x.archived_at)
$$;

CREATE FUNCTION app_private.cms_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', m.id, 'title', m.title, 'description', m.description,
        'classification', m.classification, 'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct,
        'negativeMarks', m.negative_marks, 'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'resultsReleasedAt', m.results_released_at, 'status', m.status, 'version', m.version,
        'sortOrder', m.sort_order, 'publishedAt', m.published_at, 'archivedAt', m.archived_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id))
$$;

CREATE FUNCTION app_private.cms_mock_question_json(q cms.mock_questions)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', q.id, 'mockId', q.mock_id, 'stem', q.stem, 'options', q.options,
        'correctIndex', q.correct_index, 'explanation', q.explanation, 'sortOrder', q.sort_order)
$$;

CREATE FUNCTION app_private.cms_mock_plan_json(p cms.mock_price_plans)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'mockId', p.mock_id, 'validityDays', p.validity_days,
        'pricePaise', p.price_paise, 'onSale', p.on_sale, 'sortOrder', p.sort_order, 'version', p.version,
        'archivedAt', p.archived_at)
$$;

-- Owner view: rules + course links + plans + questions WITH keys + attempt count.
CREATE FUNCTION app_private.cms_admin_mock_json(m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT app_private.cms_mock_json(m) || jsonb_build_object(
        'courseIds', coalesce((SELECT jsonb_agg(l.course_id ORDER BY l.sort_order, l.linked_at)
                               FROM cms.course_mocks l WHERE l.mock_id = m.id), '[]'::jsonb),
        'plans', coalesce((SELECT jsonb_agg(app_private.cms_mock_plan_json(p) ORDER BY p.validity_days, p.created_at)
                           FROM cms.mock_price_plans p WHERE p.mock_id = m.id), '[]'::jsonb),
        'questions', coalesce((SELECT jsonb_agg(app_private.cms_mock_question_json(q) ORDER BY q.sort_order, q.created_at)
                               FROM cms.mock_questions q WHERE q.mock_id = m.id), '[]'::jsonb),
        'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id))
$$;

CREATE FUNCTION app_private.cms_mock_entitlement_json(e cms.mock_entitlements)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'mockId', e.mock_id, 'mockTitle', (SELECT m.title FROM cms.mock_tests m WHERE m.id = e.mock_id),
        'source', e.source, 'grantedAt', e.granted_at, 'expiresAt', e.expires_at, 'revokedAt', e.revoked_at,
        'reason', e.reason, 'revokeReason', e.revoke_reason,
        'active', e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))
$$;

CREATE FUNCTION app_private.cms_blog_json(b cms.blog_posts)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', b.id, 'slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
        'status', b.status, 'version', b.version, 'publishedAt', b.published_at, 'updatedAt', b.updated_at,
        'firstPublishedAt', b.first_published_at)
$$;

-- ---------------------------------------------------------------------------
-- Access rules (internal)
-- ---------------------------------------------------------------------------
-- A chapter's practice is open to an actor with an active, unexpired course grant for a course
-- that contains the chapter's subject; the chapter and subject must not be archived.
CREATE FUNCTION app_private.cms_can_practice(p_actor uuid, p_chapter uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL AND EXISTS (
        SELECT 1 FROM cms.chapters ch JOIN cms.subjects su ON su.id = ch.subject_id
        JOIN cms.course_subjects cs ON cs.subject_id = su.id
        JOIN cms.entitlements e ON e.course_id = cs.course_id
        WHERE ch.id = p_chapter AND ch.archived_at IS NULL AND su.archived_at IS NULL
          AND e.user_id = p_actor AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))
$$;

-- A mock test is open to an actor when it is published AND the actor holds an active standalone
-- grant OR an active course grant for a course that includes it (REQ-MOCK-05).
CREATE FUNCTION app_private.cms_can_take_mock(p_actor uuid, p_mock uuid)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_actor IS NOT NULL
       AND EXISTS (SELECT 1 FROM cms.mock_tests m WHERE m.id = p_mock AND m.status = 'published')
       AND (EXISTS (SELECT 1 FROM cms.mock_entitlements x
                    WHERE x.user_id = p_actor AND x.mock_id = p_mock AND x.revoked_at IS NULL
                      AND (x.expires_at IS NULL OR x.expires_at > now()))
            OR EXISTS (SELECT 1 FROM cms.course_mocks l JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.mock_id = p_mock AND e.user_id = p_actor AND e.revoked_at IS NULL
                         AND (e.expires_at IS NULL OR e.expires_at > now())))
$$;

-- Result / solution visibility of a SUBMITTED attempt under its test's rules.
CREATE FUNCTION app_private.cms_mock_rule_open(p_rule text, m cms.mock_tests)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE p_rule
        WHEN 'on_submit' THEN true
        WHEN 'after_close' THEN m.close_at IS NOT NULL AND clock_timestamp() >= m.close_at
        WHEN 'owner_release' THEN m.results_released_at IS NOT NULL
        ELSE false END
$$;

-- ---------------------------------------------------------------------------
-- Attempt internals
-- ---------------------------------------------------------------------------
-- Score the stored snapshot with the frozen rules and store the one final result.
-- The caller holds the attempt row lock and has seen submitted_at IS NULL under it.
CREATE FUNCTION app_private.cms_mock_finalize(p_attempt uuid, p_at timestamptz, p_by text)
RETURNS cms.mock_attempts
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    a cms.mock_attempts;
    n_total integer;
    n_correct integer;
    n_unanswered integer;
BEGIN
    SELECT * INTO a FROM cms.mock_attempts WHERE id = p_attempt;
    SELECT count(*),
           count(*) FILTER (WHERE (a.answers ->> q.id::text) IS NOT NULL
                              AND (a.answers ->> q.id::text)::integer = q.correct_index),
           count(*) FILTER (WHERE (a.answers ->> q.id::text) IS NULL)
      INTO n_total, n_correct, n_unanswered
      FROM jsonb_array_elements_text(a.question_ids) x(id)
      JOIN cms.mock_questions q ON q.id = x.id::uuid;
    UPDATE cms.mock_attempts
       SET submitted_at = p_at, finalized_by = p_by,
           correct_count = n_correct, unanswered_count = n_unanswered,
           wrong_count = n_total - n_correct - n_unanswered, total_questions = n_total,
           score = n_correct * (a.rules ->> 'marksCorrect')::numeric
                   - (n_total - n_correct - n_unanswered) * (a.rules ->> 'negativeMarks')::numeric
                   + n_unanswered * (a.rules ->> 'unansweredMarks')::numeric,
           max_score = n_total * (a.rules ->> 'marksCorrect')::numeric
     WHERE id = p_attempt
    RETURNING * INTO a;
    RETURN a;
END;
$$;

-- The student's view of a running attempt: questions WITHOUT keys, the saved snapshot, the clock.
CREATE FUNCTION app_private.cms_mock_running_json(a cms.mock_attempts, m cms.mock_tests)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'attemptId', a.id, 'attemptNo', a.attempt_no, 'status', 'running',
        'mock', jsonb_build_object('id', m.id, 'title', m.title),
        'startedAt', a.started_at, 'deadlineAt', a.deadline_at, 'serverNow', clock_timestamp(),
        'remainingSeconds', greatest(0, ceil(extract(epoch FROM a.deadline_at - clock_timestamp())))::integer,
        'durationMinutes', a.duration_minutes, 'seq', a.checkpoint_seq, 'answers', a.answers,
        'questions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'stem', q.stem, 'options', q.options)
                                                ORDER BY x.ord)
                               FROM jsonb_array_elements_text(a.question_ids) WITH ORDINALITY x(id, ord)
                               JOIN cms.mock_questions q ON q.id = x.id::uuid), '[]'::jsonb))
$$;

-- The student's view of a submitted attempt. Score fields only when the result rule allows;
-- correct options and explanations only when the solution rule ALSO allows (D23, D25.2 item 4).
CREATE FUNCTION app_private.cms_mock_result_json(a cms.mock_attempts, m cms.mock_tests)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    results boolean := a.submitted_at IS NOT NULL AND app_private.cms_mock_rule_open(m.result_visibility, m);
    solutions boolean := results AND app_private.cms_mock_rule_open(m.solution_visibility, m);
    out jsonb;
BEGIN
    out := jsonb_build_object(
        'attemptId', a.id, 'attemptNo', a.attempt_no, 'status', 'submitted',
        'mock', jsonb_build_object('id', m.id, 'title', m.title),
        'startedAt', a.started_at, 'submittedAt', a.submitted_at, 'finalizedBy', a.finalized_by,
        'total', a.total_questions, 'resultVisible', results, 'solutionsVisible', solutions);
    IF results THEN
        out := out || jsonb_build_object('score', a.score, 'maxScore', a.max_score, 'correct', a.correct_count,
                                         'wrong', a.wrong_count, 'unanswered', a.unanswered_count);
    END IF;
    IF solutions THEN
        out := out || jsonb_build_object('review', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', q.id, 'stem', q.stem, 'options', q.options,
                       'yourAnswer', (a.answers ->> q.id::text)::integer, 'correctIndex', q.correct_index,
                       'explanation', q.explanation) ORDER BY x.ord)
            FROM jsonb_array_elements_text(a.question_ids) WITH ORDINALITY x(id, ord)
            JOIN cms.mock_questions q ON q.id = x.id::uuid), '[]'::jsonb));
    END IF;
    RETURN out;
END;
$$;

-- Validate a snapshot against the attempt's frozen questions; returns it without nulls. Raises PSU09.
CREATE FUNCTION app_private.cms_mock_clean_answers(a cms.mock_attempts, p_answers jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    k text;
    v jsonb;
    n integer;
    out jsonb := '{}'::jsonb;
BEGIN
    IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
        RAISE EXCEPTION 'INVALID_ANSWERS' USING ERRCODE = 'PSU09';
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(p_answers) LOOP
        IF NOT (a.question_ids ? k) THEN
            RAISE EXCEPTION 'INVALID_ANSWERS' USING ERRCODE = 'PSU09';
        END IF;
        CONTINUE WHEN jsonb_typeof(v) = 'null';
        IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'INVALID_ANSWERS' USING ERRCODE = 'PSU09';
        END IF;
        SELECT jsonb_array_length(q.options) INTO n FROM cms.mock_questions q WHERE q.id = k::uuid;
        IF (v #>> '{}')::integer >= n THEN
            RAISE EXCEPTION 'INVALID_ANSWERS' USING ERRCODE = 'PSU09';
        END IF;
        out := out || jsonb_build_object(k, (v #>> '{}')::integer);
    END LOOP;
    RETURN out;
END;
$$;

-- The caller's own attempt, row-locked; an unknown and another student's attempt look identical.
CREATE FUNCTION app_private.cms_lock_my_attempt(p_uid uuid, p_attempt uuid)
RETURNS cms.mock_attempts
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a cms.mock_attempts;
BEGIN
    SELECT * INTO a FROM cms.mock_attempts WHERE id = p_attempt AND user_id = p_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
    END IF;
    RETURN a;
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: practice MCQs (REQ-CMS-05)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_practice_list(p_user uuid, p_session uuid, p_nonce uuid, p_chapter uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_practice_json(x) ORDER BY x.sort_order, x.created_at)
                     FROM cms.practice_questions x WHERE x.chapter_id = p_chapter), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_create_practice(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    ch uuid := (p ->> 'chapterId')::uuid;
    x cms.practice_questions;
BEGIN
    PERFORM 1 FROM cms.chapters WHERE id = ch FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    INSERT INTO cms.practice_questions (chapter_id, stem, options, correct_index, explanation, sort_order, created_by)
    VALUES (ch, trim(p ->> 'stem'), p -> 'options', (p ->> 'correctIndex')::integer, trim(p ->> 'explanation'),
            (SELECT count(*) FROM cms.practice_questions WHERE chapter_id = ch), actor)
    RETURNING * INTO x;
    PERFORM app_private.cms_audit(actor, 'create', 'practice', x.id, jsonb_build_object('chapter', ch));
    RETURN app_private.cms_practice_json(x);
END;
$$;

CREATE FUNCTION app_private.cms_lock_practice(p_id uuid, p_version bigint)
RETURNS cms.practice_questions
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE x cms.practice_questions;
BEGIN
    SELECT * INTO x FROM cms.practice_questions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR x.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN x;
END;
$$;

CREATE FUNCTION app_private.cms_update_practice(p_user uuid, p_session uuid, p_nonce uuid,
                                                p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    x cms.practice_questions := app_private.cms_lock_practice(p_id, p_version);
BEGIN
    UPDATE cms.practice_questions
       SET stem = CASE WHEN p ? 'stem' THEN trim(p ->> 'stem') ELSE stem END,
           options = CASE WHEN p ? 'options' THEN p -> 'options' ELSE options END,
           correct_index = CASE WHEN p ? 'correctIndex' THEN (p ->> 'correctIndex')::integer ELSE correct_index END,
           explanation = CASE WHEN p ? 'explanation' THEN trim(p ->> 'explanation') ELSE explanation END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO x;
    PERFORM app_private.cms_audit(actor, 'edit', 'practice', x.id, '{}'::jsonb);
    RETURN app_private.cms_practice_json(x);
END;
$$;

CREATE FUNCTION app_private.cms_set_practice_state(p_user uuid, p_session uuid, p_nonce uuid,
                                                   p_id uuid, p_version bigint, p_state text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    x cms.practice_questions := app_private.cms_lock_practice(p_id, p_version);
BEGIN
    UPDATE cms.practice_questions
       SET state = p_state, version = version + 1, updated_at = now(),
           first_published_at = CASE WHEN p_state = 'published' THEN coalesce(first_published_at, now()) ELSE first_published_at END,
           archived_at = CASE WHEN p_state = 'archived' THEN now() END
     WHERE id = p_id
    RETURNING * INTO x;
    PERFORM app_private.cms_audit(actor, 'state:' || p_state, 'practice', x.id, '{}'::jsonb);
    RETURN app_private.cms_practice_json(x);
END;
$$;

-- Hard delete only for a never-published question (D25.1 safe delete); otherwise archive.
CREATE FUNCTION app_private.cms_delete_practice(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    x cms.practice_questions := app_private.cms_lock_practice(p_id, p_version);
BEGIN
    IF x.first_published_at IS NOT NULL THEN
        RAISE EXCEPTION 'ARCHIVE_INSTEAD' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.practice_questions WHERE id = p_id;
    PERFORM app_private.cms_audit(actor, 'delete', 'practice', p_id, jsonb_build_object('chapter', x.chapter_id));
    RETURN jsonb_build_object('id', p_id, 'deleted', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: mock tests (REQ-CMS-06/07, D25.2 item 4)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_mock_list(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_mock_json(m) || jsonb_build_object(
                         'courseIds', coalesce((SELECT jsonb_agg(l.course_id ORDER BY l.sort_order, l.linked_at)
                                                FROM cms.course_mocks l WHERE l.mock_id = m.id), '[]'::jsonb),
                         'attemptCount', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id))
                         ORDER BY m.sort_order, m.created_at)
                     FROM cms.mock_tests m), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_admin_mock(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE m cms.mock_tests;
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE FUNCTION app_private.cms_lock_mock(p_id uuid, p_version bigint)
RETURNS cms.mock_tests
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE m cms.mock_tests;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NOT NULL AND m.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN m;
END;
$$;

-- Replace the course links of a mock (each course must exist). Caller holds the mock lock.
CREATE FUNCTION app_private.cms_mock_link_courses(p_mock uuid, p_ids jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i integer := 0; cid text;
BEGIN
    IF p_ids IS NULL OR jsonb_typeof(p_ids) <> 'array' THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    DELETE FROM cms.course_mocks WHERE mock_id = p_mock;
    FOR cid IN SELECT DISTINCT value FROM jsonb_array_elements_text(p_ids) LOOP
        IF NOT EXISTS (SELECT 1 FROM cms.courses WHERE id = cid::uuid) THEN
            RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
        END IF;
        INSERT INTO cms.course_mocks (course_id, mock_id, sort_order) VALUES (cid::uuid, p_mock, i);
        i := i + 1;
    END LOOP;
END;
$$;

CREATE FUNCTION app_private.cms_create_mock(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests;
BEGIN
    INSERT INTO cms.mock_tests (title, description, classification, duration_minutes, marks_correct, negative_marks,
                                unanswered_marks, max_attempts, result_visibility, solution_visibility, close_at,
                                sort_order, created_by)
    VALUES (trim(p ->> 'title'), coalesce(p ->> 'description', ''), p ->> 'classification',
            (p ->> 'durationMinutes')::integer, (p ->> 'marksCorrect')::numeric, (p ->> 'negativeMarks')::numeric,
            coalesce((p ->> 'unansweredMarks')::numeric, 0), (p ->> 'maxAttempts')::integer,
            p ->> 'resultVisibility', p ->> 'solutionVisibility', (p ->> 'closeAt')::timestamptz,
            (SELECT count(*) FROM cms.mock_tests), actor)
    RETURNING * INTO m;
    PERFORM app_private.cms_mock_link_courses(m.id, coalesce(p -> 'courseIds', '[]'::jsonb));
    PERFORM app_private.cms_audit(actor, 'create', 'mock', m.id, jsonb_build_object('title', m.title));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE FUNCTION app_private.cms_update_mock(p_user uuid, p_session uuid, p_nonce uuid,
                                            p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, coalesce(p_version, -1));
BEGIN
    -- Rules apply to attempts started AFTER the change: a running/finished attempt keeps its frozen rules.
    UPDATE cms.mock_tests
       SET title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           description = CASE WHEN p ? 'description' THEN coalesce(p ->> 'description', '') ELSE description END,
           classification = CASE WHEN p ? 'classification' THEN p ->> 'classification' ELSE classification END,
           duration_minutes = CASE WHEN p ? 'durationMinutes' THEN (p ->> 'durationMinutes')::integer ELSE duration_minutes END,
           marks_correct = CASE WHEN p ? 'marksCorrect' THEN (p ->> 'marksCorrect')::numeric ELSE marks_correct END,
           negative_marks = CASE WHEN p ? 'negativeMarks' THEN (p ->> 'negativeMarks')::numeric ELSE negative_marks END,
           unanswered_marks = CASE WHEN p ? 'unansweredMarks' THEN (p ->> 'unansweredMarks')::numeric ELSE unanswered_marks END,
           max_attempts = CASE WHEN p ? 'maxAttempts' THEN (p ->> 'maxAttempts')::integer ELSE max_attempts END,
           result_visibility = CASE WHEN p ? 'resultVisibility' THEN p ->> 'resultVisibility' ELSE result_visibility END,
           solution_visibility = CASE WHEN p ? 'solutionVisibility' THEN p ->> 'solutionVisibility' ELSE solution_visibility END,
           close_at = CASE WHEN p ? 'closeAt' THEN (p ->> 'closeAt')::timestamptz ELSE close_at END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO m;
    IF p ? 'courseIds' THEN
        PERFORM app_private.cms_mock_link_courses(m.id, p -> 'courseIds');
    END IF;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock', m.id, jsonb_build_object('fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p) k)));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE FUNCTION app_private.cms_set_mock_courses(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, NULL);
BEGIN
    PERFORM app_private.cms_mock_link_courses(p_id, p_ids);
    PERFORM app_private.cms_audit(actor, 'link_courses', 'mock', p_id, jsonb_build_object('courses', p_ids));
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE FUNCTION app_private.cms_set_mock_status(p_user uuid, p_session uuid, p_nonce uuid,
                                                p_id uuid, p_version bigint, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, coalesce(p_version, -1));
BEGIN
    IF p_status = 'published' AND NOT EXISTS (SELECT 1 FROM cms.mock_questions WHERE mock_id = p_id) THEN
        RAISE EXCEPTION 'NO_QUESTIONS' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.mock_tests
       SET status = p_status, version = version + 1, updated_at = now(),
           published_at = CASE WHEN p_status = 'published' THEN now() ELSE published_at END,
           archived_at = CASE WHEN p_status = 'archived' THEN now() END
     WHERE id = p_id
    RETURNING * INTO m;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'mock', m.id, '{}'::jsonb);
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

CREATE FUNCTION app_private.cms_release_mock_results(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_id, coalesce(p_version, -1));
BEGIN
    UPDATE cms.mock_tests SET results_released_at = coalesce(results_released_at, now()),
                              version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO m;
    PERFORM app_private.cms_audit(actor, 'release_results', 'mock', m.id, '{}'::jsonb);
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

-- Questions: membership, order and keys are locked once any attempt exists (scores stay true);
-- wording (stem, explanation) may still be corrected.
CREATE FUNCTION app_private.cms_mock_unattempted(p_mock uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM cms.mock_attempts WHERE mock_id = p_mock) THEN
        RAISE EXCEPTION 'MOCK_HAS_ATTEMPTS' USING ERRCODE = 'PSU09';
    END IF;
END;
$$;

CREATE FUNCTION app_private.cms_add_mock_question(p_user uuid, p_session uuid, p_nonce uuid, p_mock uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_mock, NULL);
    x cms.mock_questions;
BEGIN
    PERFORM app_private.cms_mock_unattempted(p_mock);
    INSERT INTO cms.mock_questions (mock_id, stem, options, correct_index, explanation, sort_order, created_by)
    VALUES (p_mock, trim(p ->> 'stem'), p -> 'options', (p ->> 'correctIndex')::integer,
            trim(coalesce(p ->> 'explanation', '')),
            coalesce((SELECT max(sort_order) + 1 FROM cms.mock_questions WHERE mock_id = p_mock), 0), actor)
    RETURNING * INTO x;
    UPDATE cms.mock_tests SET version = version + 1, updated_at = now() WHERE id = p_mock;
    PERFORM app_private.cms_audit(actor, 'create', 'mock_question', x.id, jsonb_build_object('mock', p_mock));
    RETURN app_private.cms_mock_question_json(x);
END;
$$;

CREATE FUNCTION app_private.cms_update_mock_question(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    x cms.mock_questions;
BEGIN
    SELECT * INTO x FROM cms.mock_questions WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_lock_mock(x.mock_id, NULL);
    IF p ? 'options' OR p ? 'correctIndex' THEN
        PERFORM app_private.cms_mock_unattempted(x.mock_id);
    END IF;
    UPDATE cms.mock_questions
       SET stem = CASE WHEN p ? 'stem' THEN trim(p ->> 'stem') ELSE stem END,
           options = CASE WHEN p ? 'options' THEN p -> 'options' ELSE options END,
           correct_index = CASE WHEN p ? 'correctIndex' THEN (p ->> 'correctIndex')::integer ELSE correct_index END,
           explanation = CASE WHEN p ? 'explanation' THEN trim(coalesce(p ->> 'explanation', '')) ELSE explanation END,
           updated_at = now()
     WHERE id = p_id
    RETURNING * INTO x;
    UPDATE cms.mock_tests SET version = version + 1, updated_at = now() WHERE id = x.mock_id;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock_question', x.id, jsonb_build_object('mock', x.mock_id));
    RETURN app_private.cms_mock_question_json(x);
END;
$$;

CREATE FUNCTION app_private.cms_delete_mock_question(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    x cms.mock_questions;
BEGIN
    SELECT * INTO x FROM cms.mock_questions WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_lock_mock(x.mock_id, NULL);
    PERFORM app_private.cms_mock_unattempted(x.mock_id);
    DELETE FROM cms.mock_questions WHERE id = p_id;
    UPDATE cms.mock_tests SET version = version + 1, updated_at = now() WHERE id = x.mock_id;
    PERFORM app_private.cms_audit(actor, 'delete', 'mock_question', p_id, jsonb_build_object('mock', x.mock_id));
    RETURN jsonb_build_object('id', p_id, 'deleted', true);
END;
$$;

CREATE FUNCTION app_private.cms_reorder_mock_questions(p_user uuid, p_session uuid, p_nonce uuid, p_mock uuid, p_ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_mock, NULL);
BEGIN
    PERFORM app_private.cms_mock_unattempted(p_mock);
    IF p_ids IS NULL OR jsonb_typeof(p_ids) <> 'array'
       OR (SELECT array_agg(v ORDER BY v) FROM jsonb_array_elements_text(p_ids) v)
          IS DISTINCT FROM (SELECT array_agg(id::text ORDER BY id::text) FROM cms.mock_questions WHERE mock_id = p_mock) THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';
    END IF;
    UPDATE cms.mock_questions q SET sort_order = x.ord - 1, updated_at = now()
      FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY x(id, ord)
     WHERE q.id = x.id::uuid AND q.mock_id = p_mock;
    UPDATE cms.mock_tests SET version = version + 1, updated_at = now() WHERE id = p_mock RETURNING * INTO m;
    PERFORM app_private.cms_audit(actor, 'reorder', 'mock', p_mock, '{}'::jsonb);
    RETURN app_private.cms_admin_mock_json(m);
END;
$$;

-- Standalone mock price plans (REQ-CMS-07): same rules as course plans.
CREATE FUNCTION app_private.cms_create_mock_plan(p_user uuid, p_session uuid, p_nonce uuid, p_mock uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    m cms.mock_tests := app_private.cms_lock_mock(p_mock, NULL);
    pl cms.mock_price_plans;
BEGIN
    INSERT INTO cms.mock_price_plans (mock_id, validity_days, price_paise, on_sale, sort_order, created_by)
    VALUES (p_mock, (p ->> 'validityDays')::integer, (p ->> 'pricePaise')::integer, coalesce((p ->> 'onSale')::boolean, false),
            (SELECT count(*) FROM cms.mock_price_plans WHERE mock_id = p_mock), actor)
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'create', 'mock_plan', pl.id, jsonb_build_object(
        'mock', p_mock, 'days', pl.validity_days, 'paise', pl.price_paise, 'onSale', pl.on_sale));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

CREATE FUNCTION app_private.cms_lock_mock_plan(p_id uuid, p_version bigint)
RETURNS cms.mock_price_plans
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE pl cms.mock_price_plans;
BEGIN
    SELECT * INTO pl FROM cms.mock_price_plans WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR pl.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN pl;
END;
$$;

CREATE FUNCTION app_private.cms_update_mock_plan(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.mock_price_plans := app_private.cms_lock_mock_plan(p_id, p_version);
    before jsonb := app_private.cms_mock_plan_json(pl);
BEGIN
    UPDATE cms.mock_price_plans
       SET validity_days = CASE WHEN p ? 'validityDays' THEN (p ->> 'validityDays')::integer ELSE validity_days END,
           price_paise = CASE WHEN p ? 'pricePaise' THEN (p ->> 'pricePaise')::integer ELSE price_paise END,
           on_sale = CASE WHEN p ? 'onSale' THEN (p ->> 'onSale')::boolean ELSE on_sale END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, 'edit', 'mock_plan', pl.id,
                                  jsonb_build_object('before', before, 'after', app_private.cms_mock_plan_json(pl)));
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

CREATE FUNCTION app_private.cms_set_mock_plan_archived(p_user uuid, p_session uuid, p_nonce uuid,
                                                       p_id uuid, p_version bigint, p_archived boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    pl cms.mock_price_plans := app_private.cms_lock_mock_plan(p_id, p_version);
BEGIN
    UPDATE cms.mock_price_plans
       SET archived_at = CASE WHEN p_archived THEN now() END, on_sale = on_sale AND NOT p_archived,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO pl;
    PERFORM app_private.cms_audit(actor, CASE WHEN p_archived THEN 'archive' ELSE 'unarchive' END, 'mock_plan', pl.id, '{}'::jsonb);
    RETURN app_private.cms_mock_plan_json(pl);
END;
$$;

-- Standalone mock access (REQ-CMS-08): owner grant / revoke / view, audited.
CREATE FUNCTION app_private.cms_grant_mock_access(p_user uuid, p_session uuid, p_nonce uuid,
                                                  p_student uuid, p_mock uuid, p_expires timestamptz, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    e cms.mock_entitlements;
BEGIN
    PERFORM app_private.cms_check_access_change(p_expires, p_reason);
    IF NOT EXISTS (SELECT 1 FROM neon_auth."user" WHERE id = p_student)
       OR NOT EXISTS (SELECT 1 FROM cms.mock_tests WHERE id = p_mock) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM 1 FROM cms.mock_entitlements WHERE user_id = p_student AND mock_id = p_mock FOR UPDATE;
    INSERT INTO cms.mock_entitlements (user_id, mock_id, source, granted_at, expires_at, reason, granted_by, updated_at)
    VALUES (p_student, p_mock, 'owner-grant', now(), p_expires, trim(p_reason), actor, now())
    ON CONFLICT (user_id, mock_id) DO UPDATE
       SET source = 'owner-grant', granted_at = now(), expires_at = EXCLUDED.expires_at, reason = EXCLUDED.reason,
           granted_by = EXCLUDED.granted_by, updated_at = now(), revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL
    RETURNING * INTO e;
    PERFORM app_private.cms_audit(actor, 'grant', 'mock_entitlement', p_mock, jsonb_build_object(
        'student', p_student, 'expires', p_expires, 'reason', trim(p_reason)));
    RETURN app_private.cms_mock_entitlement_json(e);
END;
$$;

CREATE FUNCTION app_private.cms_revoke_mock_access(p_user uuid, p_session uuid, p_nonce uuid,
                                                   p_student uuid, p_mock uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    e cms.mock_entitlements;
BEGIN
    PERFORM app_private.cms_check_access_change(NULL, p_reason);
    UPDATE cms.mock_entitlements
       SET revoked_at = now(), revoked_by = actor, revoke_reason = trim(p_reason), updated_at = now()
     WHERE user_id = p_student AND mock_id = p_mock AND revoked_at IS NULL
    RETURNING * INTO e;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    PERFORM app_private.cms_audit(actor, 'revoke', 'mock_entitlement', p_mock, jsonb_build_object(
        'student', p_student, 'reason', trim(p_reason), 'source', e.source));
    RETURN app_private.cms_mock_entitlement_json(e);
END;
$$;

CREATE FUNCTION app_private.cms_student_mock_access(p_user uuid, p_session uuid, p_nonce uuid, p_student uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_mock_entitlement_json(e) ORDER BY e.granted_at DESC)
                     FROM cms.mock_entitlements e WHERE e.user_id = p_student), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- Owner: blog (REQ-WEB-05, REQ-CMS-08)
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_blog_list(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_blog_json(b) ORDER BY b.created_at DESC)
                     FROM cms.blog_posts b), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.cms_create_blog(p_user uuid, p_session uuid, p_nonce uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts;
BEGIN
    INSERT INTO cms.blog_posts (slug, title, excerpt, body, created_by)
    VALUES (p ->> 'slug', trim(p ->> 'title'), trim(coalesce(p ->> 'excerpt', '')), p ->> 'body', actor)
    RETURNING * INTO b;
    PERFORM app_private.cms_audit(actor, 'create', 'blog', b.id, jsonb_build_object('slug', b.slug));
    RETURN app_private.cms_blog_json(b);
END;
$$;

CREATE FUNCTION app_private.cms_lock_blog(p_id uuid, p_version bigint)
RETURNS cms.blog_posts
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE b cms.blog_posts;
BEGIN
    SELECT * INTO b FROM cms.blog_posts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR b.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN b;
END;
$$;

CREATE FUNCTION app_private.cms_update_blog(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts := app_private.cms_lock_blog(p_id, p_version);
BEGIN
    UPDATE cms.blog_posts
       SET slug = CASE WHEN p ? 'slug' THEN p ->> 'slug' ELSE slug END,
           title = CASE WHEN p ? 'title' THEN trim(p ->> 'title') ELSE title END,
           excerpt = CASE WHEN p ? 'excerpt' THEN trim(coalesce(p ->> 'excerpt', '')) ELSE excerpt END,
           body = CASE WHEN p ? 'body' THEN p ->> 'body' ELSE body END,
           version = version + 1, updated_at = now()
     WHERE id = p_id
    RETURNING * INTO b;
    PERFORM app_private.cms_audit(actor, 'edit', 'blog', b.id, jsonb_build_object('slug', b.slug));
    RETURN app_private.cms_blog_json(b);
END;
$$;

CREATE FUNCTION app_private.cms_set_blog_status(p_user uuid, p_session uuid, p_nonce uuid,
                                                p_id uuid, p_version bigint, p_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts := app_private.cms_lock_blog(p_id, p_version);
BEGIN
    UPDATE cms.blog_posts
       SET status = p_status, version = version + 1, updated_at = now(),
           published_at = CASE WHEN p_status = 'published' THEN coalesce(published_at, now()) ELSE published_at END,
           first_published_at = CASE WHEN p_status = 'published' THEN coalesce(first_published_at, now()) ELSE first_published_at END
     WHERE id = p_id
    RETURNING * INTO b;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'blog', b.id, '{}'::jsonb);
    RETURN app_private.cms_blog_json(b);
END;
$$;

CREATE FUNCTION app_private.cms_delete_blog(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid, p_version bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    b cms.blog_posts := app_private.cms_lock_blog(p_id, p_version);
BEGIN
    IF b.first_published_at IS NOT NULL THEN
        RAISE EXCEPTION 'ARCHIVE_INSTEAD' USING ERRCODE = 'PSU09';   -- ever published: unpublish instead
    END IF;
    DELETE FROM cms.blog_posts WHERE id = p_id;
    PERFORM app_private.cms_audit(actor, 'delete', 'blog', p_id, jsonb_build_object('slug', b.slug));
    RETURN jsonb_build_object('id', p_id, 'deleted', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- Public reads (no session; D22.1 edge-cached by the Worker): published rows only
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_public_mocks()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('mocks', coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'validityDays', p.validity_days,
                                   'pricePaise', p.price_paise) ORDER BY p.validity_days)
                           FROM cms.mock_price_plans p
                           WHERE p.mock_id = m.id AND p.on_sale AND p.archived_at IS NULL), '[]'::jsonb),
        'courses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title) ORDER BY c.sort_order, c.created_at)
                             FROM cms.course_mocks l JOIN cms.courses c ON c.id = l.course_id
                             WHERE l.mock_id = m.id AND c.status = 'published'), '[]'::jsonb))
        ORDER BY m.sort_order, m.created_at), '[]'::jsonb))
    FROM cms.mock_tests m WHERE m.status = 'published'
$$;

CREATE FUNCTION app_private.cms_public_blog_list()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('slug', b.slug, 'title', b.title, 'excerpt', b.excerpt,
                                                 'publishedAt', b.published_at) ORDER BY b.published_at DESC), '[]'::jsonb)
    FROM cms.blog_posts b WHERE b.status = 'published'
$$;

CREATE FUNCTION app_private.cms_public_blog_post(p_slug text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slug', b.slug, 'title', b.title, 'excerpt', b.excerpt, 'body', b.body,
                              'publishedAt', b.published_at, 'updatedAt', b.updated_at)
    FROM cms.blog_posts b WHERE b.slug = p_slug AND b.status = 'published'
$$;

-- ---------------------------------------------------------------------------
-- Student (Data API, current session): practice and mock tests
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.practice_questions(p_chapter uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    ch record;
BEGIN
    SELECT c.id, c.title, s.title AS subject_title INTO ch
      FROM cms.chapters c JOIN cms.subjects s ON s.id = c.subject_id
     WHERE c.id = p_chapter AND c.archived_at IS NULL AND s.archived_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF NOT app_private.cms_can_practice(uid, p_chapter) THEN
        RAISE EXCEPTION 'not_entitled' USING ERRCODE = '42501';
    END IF;
    -- D23: an entitled practice payload may carry the key and explanation (client-side feedback).
    RETURN jsonb_build_object(
        'chapter', jsonb_build_object('id', ch.id, 'title', ch.title, 'subjectTitle', ch.subject_title),
        'questions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'stem', x.stem, 'options', x.options,
                                   'correctIndex', x.correct_index, 'explanation', x.explanation)
                                   ORDER BY x.sort_order, x.created_at)
                               FROM cms.practice_questions x WHERE x.chapter_id = p_chapter AND x.state = 'published'),
                              '[]'::jsonb));
END;
$$;

-- REQ-DASH-03: mock tests the CURRENT student may take (published; standalone or via a course).
CREATE FUNCTION app_private.my_mock_tests()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session();
BEGIN
    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', m.id, 'title', m.title, 'classification', m.classification,
                   'durationMinutes', m.duration_minutes, 'maxAttempts', m.max_attempts,
                   'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
                   'attemptsUsed', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid),
                   'runningAttemptId', (SELECT a.id FROM cms.mock_attempts a
                                        WHERE a.mock_id = m.id AND a.user_id = uid AND a.submitted_at IS NULL))
                 ORDER BY m.sort_order, m.created_at)
        FROM cms.mock_tests m
        WHERE app_private.cms_can_take_mock(uid, m.id)), '[]'::jsonb);
END;
$$;

CREATE FUNCTION app_private.mock_test_detail(p_mock uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    m cms.mock_tests;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_mock AND status = 'published';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    RETURN jsonb_build_object(
        'id', m.id, 'title', m.title, 'description', m.description, 'classification', m.classification,
        'durationMinutes', m.duration_minutes, 'marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
        'unansweredMarks', m.unanswered_marks, 'maxAttempts', m.max_attempts,
        'resultVisibility', m.result_visibility, 'solutionVisibility', m.solution_visibility, 'closeAt', m.close_at,
        'questionCount', (SELECT count(*) FROM cms.mock_questions q WHERE q.mock_id = m.id),
        'access', app_private.cms_can_take_mock(uid, m.id),
        'attemptsUsed', (SELECT count(*) FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid),
        'attempts', coalesce((SELECT jsonb_agg(CASE WHEN a.submitted_at IS NULL
                                  THEN jsonb_build_object('attemptId', a.id, 'attemptNo', a.attempt_no, 'status',
                                       CASE WHEN clock_timestamp() >= a.deadline_at THEN 'expired' ELSE 'running' END,
                                       'startedAt', a.started_at, 'deadlineAt', a.deadline_at)
                                  ELSE app_private.cms_mock_result_json(a, m) - 'review' END ORDER BY a.attempt_no)
                              FROM cms.mock_attempts a WHERE a.mock_id = m.id AND a.user_id = uid), '[]'::jsonb));
END;
$$;

-- Start (or resume) an attempt. Serialized per (student, test) by an advisory lock; an expired
-- unfinished attempt is finalized at its deadline first. (If the limit is then reached the call
-- raises and that finalization rolls back — harmless: it is recomputed identically later.)
CREATE FUNCTION app_private.mock_start(p_mock uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    m cms.mock_tests;
    a cms.mock_attempts;
    used integer;
    t timestamptz;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(uid::text || ':' || p_mock::text, 9));
    IF NOT app_private.cms_can_take_mock(uid, p_mock) THEN
        RAISE EXCEPTION 'not_entitled' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO m FROM cms.mock_tests WHERE id = p_mock;
    SELECT * INTO a FROM cms.mock_attempts WHERE user_id = uid AND mock_id = p_mock AND submitted_at IS NULL FOR UPDATE;
    IF FOUND THEN
        t := clock_timestamp();   -- read after the row lock is held
        IF t < a.deadline_at THEN
            RETURN app_private.cms_mock_running_json(a, m);
        END IF;
        PERFORM app_private.cms_mock_finalize(a.id, a.deadline_at, 'deadline');
    END IF;
    SELECT count(*) INTO used FROM cms.mock_attempts WHERE user_id = uid AND mock_id = p_mock;
    IF m.max_attempts IS NOT NULL AND used >= m.max_attempts THEN
        RAISE EXCEPTION 'ATTEMPT_LIMIT' USING ERRCODE = 'PSU09';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cms.mock_questions WHERE mock_id = p_mock) THEN
        RAISE EXCEPTION 'NO_QUESTIONS' USING ERRCODE = 'PSU09';
    END IF;
    t := clock_timestamp();
    INSERT INTO cms.mock_attempts (mock_id, user_id, attempt_no, started_at, deadline_at, duration_minutes, rules, question_ids)
    VALUES (p_mock, uid, used + 1, t, t + make_interval(mins => m.duration_minutes), m.duration_minutes,
            jsonb_build_object('marksCorrect', m.marks_correct, 'negativeMarks', m.negative_marks,
                               'unansweredMarks', m.unanswered_marks),
            (SELECT jsonb_agg(q.id ORDER BY q.sort_order, q.created_at) FROM cms.mock_questions q WHERE q.mock_id = p_mock))
    RETURNING * INTO a;
    RETURN app_private.cms_mock_running_json(a, m);
END;
$$;

-- Resume a running attempt or read a finished one (own attempts only; never finalizes).
CREATE FUNCTION app_private.mock_attempt(p_attempt uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    a cms.mock_attempts;
    m cms.mock_tests;
BEGIN
    SELECT * INTO a FROM cms.mock_attempts WHERE id = p_attempt AND user_id = uid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO m FROM cms.mock_tests WHERE id = a.mock_id;
    IF a.submitted_at IS NULL THEN
        RETURN app_private.cms_mock_running_json(a, m);   -- remainingSeconds 0 ⇒ the page submits
    END IF;
    RETURN app_private.cms_mock_result_json(a, m);
END;
$$;

-- D21 checkpoint: lock first, then the clock, then decide. Late ⇒ finalize at the deadline from
-- the stored snapshot and RETURN (so the finalization commits). Older sequence ⇒ ignored.
CREATE FUNCTION app_private.mock_checkpoint(p_attempt uuid, p_seq bigint, p_answers jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    a cms.mock_attempts := app_private.cms_lock_my_attempt(uid, p_attempt);
    m cms.mock_tests;
    t timestamptz := clock_timestamp();
    clean jsonb;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = a.mock_id;
    IF a.submitted_at IS NOT NULL THEN
        RETURN app_private.cms_mock_result_json(a, m) || jsonb_build_object('status', 'finalized');
    END IF;
    IF t >= a.deadline_at THEN
        a := app_private.cms_mock_finalize(a.id, a.deadline_at, 'deadline');
        RETURN app_private.cms_mock_result_json(a, m) || jsonb_build_object('status', 'deadline_passed');
    END IF;
    IF p_seq IS NULL OR p_seq < 1 THEN
        RAISE EXCEPTION 'INVALID_ANSWERS' USING ERRCODE = 'PSU09';
    END IF;
    clean := app_private.cms_mock_clean_answers(a, p_answers);
    IF p_seq <= a.checkpoint_seq THEN
        RETURN jsonb_build_object('status', 'stale', 'seq', a.checkpoint_seq);
    END IF;
    UPDATE cms.mock_attempts SET answers = clean, checkpoint_seq = p_seq, checkpointed_at = t WHERE id = a.id;
    RETURN jsonb_build_object('status', 'saved', 'seq', p_seq, 'savedAt', t,
        'remainingSeconds', greatest(0, ceil(extract(epoch FROM a.deadline_at - clock_timestamp())))::integer);
END;
$$;

-- D21 submit: idempotent (a finished attempt returns its stored result, never re-scored). Before
-- the deadline the final snapshot is merged (unless older than the stored one); at/after the
-- deadline it is ignored and only answers stored in time are scored.
CREATE FUNCTION app_private.mock_submit(p_attempt uuid, p_seq bigint, p_answers jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    uid uuid := app_private.require_current_session();
    a cms.mock_attempts := app_private.cms_lock_my_attempt(uid, p_attempt);
    m cms.mock_tests;
    t timestamptz := clock_timestamp();
    clean jsonb;
BEGIN
    SELECT * INTO m FROM cms.mock_tests WHERE id = a.mock_id;
    IF a.submitted_at IS NOT NULL THEN
        RETURN app_private.cms_mock_result_json(a, m);
    END IF;
    IF t >= a.deadline_at THEN
        a := app_private.cms_mock_finalize(a.id, a.deadline_at, 'deadline');
        RETURN app_private.cms_mock_result_json(a, m);
    END IF;
    IF p_answers IS NOT NULL AND coalesce(p_seq, 0) >= a.checkpoint_seq THEN
        clean := app_private.cms_mock_clean_answers(a, p_answers);
        UPDATE cms.mock_attempts SET answers = clean, checkpoint_seq = greatest(coalesce(p_seq, 0), checkpoint_seq),
                                     checkpointed_at = t
         WHERE id = a.id;
    END IF;
    a := app_private.cms_mock_finalize(a.id, t, 'student');
    RETURN app_private.cms_mock_result_json(a, m);
END;
$$;

-- Data API surface (D18.2): thin SECURITY INVOKER wrappers in `public`.
CREATE FUNCTION public.practice_questions(p_chapter uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.practice_questions(p_chapter) $$;
CREATE FUNCTION public.my_mock_tests() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.my_mock_tests() $$;
CREATE FUNCTION public.mock_test_detail(p_mock uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.mock_test_detail(p_mock) $$;
CREATE FUNCTION public.mock_start(p_mock uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.mock_start(p_mock) $$;
CREATE FUNCTION public.mock_attempt(p_attempt uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.mock_attempt(p_attempt) $$;
CREATE FUNCTION public.mock_checkpoint(p_attempt uuid, p_seq bigint, p_answers jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.mock_checkpoint(p_attempt, p_seq, p_answers) $$;
CREATE FUNCTION public.mock_submit(p_attempt uuid, p_seq bigint, p_answers jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.mock_submit(p_attempt, p_seq, p_answers) $$;

-- ---------------------------------------------------------------------------
-- Privileges: nothing new is executable by PUBLIC; owner + public reads → psu_worker only;
-- student functions → authenticated only.
-- ---------------------------------------------------------------------------
DO $$
DECLARE f regprocedure;
BEGIN
    FOR f IN
        SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE (n.nspname = 'app_private' AND p.proname IN (
                  'cms_valid_mcq', 'cms_practice_json', 'cms_mock_json', 'cms_mock_question_json', 'cms_mock_plan_json',
                  'cms_admin_mock_json', 'cms_mock_entitlement_json', 'cms_blog_json', 'cms_can_practice',
                  'cms_can_take_mock', 'cms_mock_rule_open', 'cms_mock_finalize', 'cms_mock_running_json',
                  'cms_mock_result_json', 'cms_mock_clean_answers', 'cms_lock_my_attempt', 'cms_practice_list',
                  'cms_create_practice', 'cms_lock_practice', 'cms_update_practice', 'cms_set_practice_state',
                  'cms_delete_practice', 'cms_mock_list', 'cms_admin_mock', 'cms_lock_mock', 'cms_mock_link_courses',
                  'cms_create_mock', 'cms_update_mock', 'cms_set_mock_courses', 'cms_set_mock_status',
                  'cms_release_mock_results', 'cms_mock_unattempted', 'cms_add_mock_question', 'cms_update_mock_question',
                  'cms_delete_mock_question', 'cms_reorder_mock_questions', 'cms_create_mock_plan', 'cms_lock_mock_plan',
                  'cms_update_mock_plan', 'cms_set_mock_plan_archived', 'cms_grant_mock_access', 'cms_revoke_mock_access',
                  'cms_student_mock_access', 'cms_blog_list', 'cms_create_blog', 'cms_lock_blog', 'cms_update_blog',
                  'cms_set_blog_status', 'cms_delete_blog', 'cms_public_mocks', 'cms_public_blog_list',
                  'cms_public_blog_post', 'practice_questions', 'my_mock_tests', 'mock_test_detail', 'mock_start',
                  'mock_attempt', 'mock_checkpoint', 'mock_submit'))
           OR (n.nspname = 'public' AND p.proname IN ('practice_questions', 'my_mock_tests', 'mock_test_detail',
                  'mock_start', 'mock_attempt', 'mock_checkpoint', 'mock_submit'))
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anonymous, authenticated, psu_worker', f);
    END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION
    app_private.cms_practice_list(uuid, uuid, uuid, uuid),
    app_private.cms_create_practice(uuid, uuid, uuid, jsonb),
    app_private.cms_update_practice(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_practice_state(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_delete_practice(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_mock_list(uuid, uuid, uuid),
    app_private.cms_admin_mock(uuid, uuid, uuid, uuid),
    app_private.cms_create_mock(uuid, uuid, uuid, jsonb),
    app_private.cms_update_mock(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_mock_courses(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_set_mock_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_release_mock_results(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_add_mock_question(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_update_mock_question(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_delete_mock_question(uuid, uuid, uuid, uuid),
    app_private.cms_reorder_mock_questions(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_create_mock_plan(uuid, uuid, uuid, uuid, jsonb),
    app_private.cms_update_mock_plan(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_mock_plan_archived(uuid, uuid, uuid, uuid, bigint, boolean),
    app_private.cms_grant_mock_access(uuid, uuid, uuid, uuid, uuid, timestamptz, text),
    app_private.cms_revoke_mock_access(uuid, uuid, uuid, uuid, uuid, text),
    app_private.cms_student_mock_access(uuid, uuid, uuid, uuid),
    app_private.cms_blog_list(uuid, uuid, uuid),
    app_private.cms_create_blog(uuid, uuid, uuid, jsonb),
    app_private.cms_update_blog(uuid, uuid, uuid, uuid, bigint, jsonb),
    app_private.cms_set_blog_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_delete_blog(uuid, uuid, uuid, uuid, bigint),
    app_private.cms_public_mocks(),
    app_private.cms_public_blog_list(),
    app_private.cms_public_blog_post(text)
TO psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.practice_questions(uuid), app_private.my_mock_tests(), app_private.mock_test_detail(uuid),
    app_private.mock_start(uuid), app_private.mock_attempt(uuid),
    app_private.mock_checkpoint(uuid, bigint, jsonb), app_private.mock_submit(uuid, bigint, jsonb),
    public.practice_questions(uuid), public.my_mock_tests(), public.mock_test_detail(uuid),
    public.mock_start(uuid), public.mock_attempt(uuid),
    public.mock_checkpoint(uuid, bigint, jsonb), public.mock_submit(uuid, bigint, jsonb)
TO authenticated;

COMMIT;
