-- 0017 — owner analytics, reviews, feedback and optional demographics (REQ-ANALYTICS-01; DECISIONS.md D38).
--
-- ADDITIVE ONLY. Conventions as 0008/0015: new tables in the non-exposed `cms` schema with RLS on, no policies and
-- no grants; owner/Worker operations are app_private SECURITY DEFINER functions (pinned search_path, EXECUTE for
-- psu_worker only) re-checking (user, session, nonce) via cms_actor(); student operations are Data API RPCs
-- (public.* SECURITY INVOKER wrapper -> app_private.* SECURITY DEFINER, require_current_session(), EXECUTE for
-- authenticated only).
--
--   demographics  optional, self-reported profile columns (D38-10); never required, never inferred.
--   reviews       one per (course, student), rating 1-5, optional text, owner moderation (D38-8).
--   feedback      signed-in only, categorised, rate-limited 5/hour 20/day, NEW/REVIEWED/RESOLVED (D38-9).
--   analytics     allow-listed events as DAILY COUNTERS (no row per action), pseudonymous session-days storing only
--                 sha256(session id), once-a-day verified active-user marks, sharded per-day budget; no IP column,
--                 no fingerprint (D38-4..6). Retention: session-days + active marks 90 days, counters 24 months,
--                 pruned on the first event of each day (D38-7).
--   reporting     cms_owner_analytics(): every dashboard metric for a bounded range (<= 366 days), aggregates only;
--                 demographic buckets < 5 suppressed (D38-10/11). Existing data reused, never duplicated: registrations
--                 (neon_auth.user), mock starts/completions (cms.mock_attempts), checkouts/purchases (cms.orders),
--                 access (cms.entitlements).
-- Days are India Standard Time (Asia/Kolkata) calendar days.
-- Rollback: db/rollback/0017_owner_analytics.down.sql.
DO $$
BEGIN
    IF to_regprocedure('app_private.cms_public_catalog()') IS NULL OR to_regclass('cms.announcements') IS NULL THEN
        RAISE EXCEPTION '0017 requires 0015/0016';
    END IF;
END $$;

BEGIN;

-- ---------------------------------------------------------------- optional demographics (public.profiles)
ALTER TABLE public.profiles
    ADD COLUMN age_bracket text CHECK (age_bracket IN
        ('UNDER_18', 'AGE_18_24', 'AGE_25_34', 'AGE_35_44', 'AGE_45_PLUS', 'PREFER_NOT_TO_SAY')),
    ADD COLUMN employment_status text CHECK (employment_status IN
        ('STUDENT', 'GOVT_EMPLOYEE', 'PRIVATE_EMPLOYEE', 'SELF_EMPLOYED', 'NOT_WORKING', 'OTHER', 'PREFER_NOT_TO_SAY')),
    ADD COLUMN exam_interest text CHECK (exam_interest IS NULL OR (length(btrim(exam_interest)) BETWEEN 1 AND 60
        AND exam_interest = btrim(exam_interest) AND exam_interest !~ E'[\\x01-\\x1F\\x7F]')),
    ADD COLUMN demographics_updated_at timestamptz;

-- ---------------------------------------------------------------- reviews
CREATE TABLE cms.reviews (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id    uuid NOT NULL REFERENCES cms.courses (id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    rating       smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body         text NOT NULL DEFAULT '' CHECK (length(body) <= 2000 AND body !~ E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'),
    status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
    version      bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    moderated_at timestamptz,
    UNIQUE (course_id, user_id)
);
CREATE INDEX reviews_by_status ON cms.reviews (status, created_at DESC);
CREATE INDEX reviews_by_created ON cms.reviews (created_at);
ALTER TABLE cms.reviews ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- feedback
CREATE TABLE cms.feedback (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    category   text NOT NULL CHECK (category IN ('COURSE', 'CONTENT', 'MOCK_TEST', 'PAYMENT', 'WEBSITE', 'SUPPORT', 'OTHER')),
    message    text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 2000
                                    AND message !~ E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'),
    status     text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'REVIEWED', 'RESOLVED')),
    version    bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_by_user ON cms.feedback (user_id, created_at);
CREATE INDEX feedback_by_created ON cms.feedback (created_at);
CREATE INDEX feedback_open ON cms.feedback (status) WHERE status <> 'RESOLVED';
ALTER TABLE cms.feedback ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- analytics storage (no IP, no fingerprint)
CREATE TABLE cms.analytics_daily (            -- one counter per (day, event, path, content, device, referrer, signed-in)
    day       date NOT NULL,
    event     text NOT NULL CHECK (event IN ('page_view', 'course_view', 'blog_view', 'resource_open', 'practice_start')),
    path      text NOT NULL CHECK (path ~ '^/[a-z0-9/_.-]{0,100}(\?slug=[a-z0-9-]{1,80})?$'),
    target    uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
    device    text NOT NULL CHECK (device IN ('mobile', 'tablet', 'desktop')),
    referrer  text NOT NULL CHECK (referrer IN ('direct', 'internal', 'search', 'social', 'other')),
    signed_in boolean NOT NULL,
    n         integer NOT NULL CHECK (n >= 0),
    PRIMARY KEY (day, event, path, target, device, referrer, signed_in)
);
CREATE INDEX analytics_daily_by_event ON cms.analytics_daily (event, day);
ALTER TABLE cms.analytics_daily ENABLE ROW LEVEL SECURITY;

CREATE TABLE cms.analytics_sessions (         -- one row per pseudonymous session per day: sha256 only
    day          date NOT NULL,
    session_hash bytea NOT NULL CHECK (octet_length(session_hash) = 32),
    events       integer NOT NULL DEFAULT 0 CHECK (events >= 0),
    is_returning boolean NOT NULL,
    PRIMARY KEY (day, session_hash)
);
CREATE INDEX analytics_sessions_by_hash ON cms.analytics_sessions (session_hash, day);
ALTER TABLE cms.analytics_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE cms.analytics_active_users (     -- "this account was active on this day" (verified session); nothing else
    day     date NOT NULL,
    user_id uuid NOT NULL REFERENCES neon_auth."user" (id) ON DELETE CASCADE,
    PRIMARY KEY (day, user_id)
);
ALTER TABLE cms.analytics_active_users ENABLE ROW LEVEL SECURITY;

CREATE TABLE cms.analytics_budget (           -- sharded daily write budget (no single hot row)
    day    date NOT NULL,
    shard  smallint NOT NULL CHECK (shard BETWEEN 0 AND 15),
    events integer NOT NULL DEFAULT 0 CHECK (events >= 0),
    PRIMARY KEY (day, shard)
);
ALTER TABLE cms.analytics_budget ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON cms.reviews, cms.feedback, cms.analytics_daily, cms.analytics_sessions, cms.analytics_active_users,
              cms.analytics_budget FROM PUBLIC, anonymous, authenticated, psu_worker;

-- Bounded reads for the dashboard on existing tables.
CREATE INDEX IF NOT EXISTS mock_attempts_by_started ON cms.mock_attempts (started_at);
CREATE INDEX IF NOT EXISTS mock_attempts_by_submitted ON cms.mock_attempts (submitted_at) WHERE submitted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_by_created ON cms.orders (created_at);

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement',
    'review', 'feedback'));

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.analytics_today() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE FUNCTION app_private.ist_day(t timestamptz) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT (t AT TIME ZONE 'Asia/Kolkata')::date $$;

-- One rule for who may review (D38-8). Purchaser-only can be added here later without touching callers.
CREATE FUNCTION app_private.review_eligible(p_user uuid, p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id = p_user AND u."emailVerified")
       AND EXISTS (SELECT 1 FROM cms.courses c WHERE c.id = p_course AND c.status = 'published')
$$;

-- Retention (D38-7): session-days and active marks 90 days; counters and budgets 24 months.
CREATE FUNCTION app_private.analytics_prune(p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s integer; a integer; d integer; b integer;
BEGIN
    DELETE FROM cms.analytics_sessions WHERE day < p_today - 90;  GET DIAGNOSTICS s = ROW_COUNT;
    DELETE FROM cms.analytics_active_users WHERE day < p_today - 90;  GET DIAGNOSTICS a = ROW_COUNT;
    DELETE FROM cms.analytics_daily WHERE day < (p_today - interval '24 months')::date;  GET DIAGNOSTICS d = ROW_COUNT;
    DELETE FROM cms.analytics_budget WHERE day < (p_today - interval '24 months')::date;  GET DIAGNOSTICS b = ROW_COUNT;
    RETURN jsonb_build_object('sessions', s, 'activeUsers', a, 'counters', d, 'budget', b);
END;
$$;

-- ---------------------------------------------------------------- student RPCs (Data API, current session)
CREATE FUNCTION app_private.my_demographics() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session();
BEGIN
    RETURN (SELECT jsonb_build_object('ageBracket', p.age_bracket, 'employmentStatus', p.employment_status,
                                      'examInterest', p.exam_interest, 'updatedAt', p.demographics_updated_at)
            FROM public.profiles p WHERE p.user_id = uid);
END;
$$;

-- NULL / '' clears a field; every field optional.
CREATE FUNCTION app_private.set_my_demographics(p_age text, p_employment text, p_exam text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session();
BEGIN
    UPDATE public.profiles SET age_bracket = nullif(p_age, ''), employment_status = nullif(p_employment, ''),
           exam_interest = nullif(btrim(coalesce(p_exam, '')), ''), demographics_updated_at = now(), updated_at = now()
     WHERE user_id = uid;
    RETURN app_private.my_demographics();
END;
$$;

CREATE FUNCTION app_private.review_json(r cms.reviews) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('id', r.id, 'courseId', r.course_id, 'rating', r.rating, 'body', r.body,
                               'status', r.status, 'version', r.version, 'createdAt', r.created_at,
                               'updatedAt', r.updated_at) $$;

-- One review per course; editing it sends it back to moderation. At most one change per minute.
CREATE FUNCTION app_private.submit_review(p_course uuid, p_rating integer, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session(); r cms.reviews;
BEGIN
    IF NOT app_private.review_eligible(uid, p_course) THEN
        RAISE EXCEPTION 'REVIEW_NOT_ALLOWED' USING ERRCODE = '42501';
    END IF;
    IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'INVALID_RATING' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO r FROM cms.reviews WHERE course_id = p_course AND user_id = uid FOR UPDATE;
    IF FOUND THEN
        IF r.updated_at > now() - interval '1 minute' THEN
            RAISE EXCEPTION 'TOO_MANY_CHANGES' USING ERRCODE = 'PSU29';
        END IF;
        UPDATE cms.reviews SET rating = p_rating, body = btrim(coalesce(p_body, '')), status = 'pending',
               version = version + 1, updated_at = now(), moderated_at = NULL
         WHERE id = r.id RETURNING * INTO r;
    ELSE
        INSERT INTO cms.reviews (course_id, user_id, rating, body)
        VALUES (p_course, uid, p_rating, btrim(coalesce(p_body, ''))) RETURNING * INTO r;
    END IF;
    RETURN app_private.review_json(r);
END;
$$;

CREATE FUNCTION app_private.my_review(p_course uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session();
BEGIN
    RETURN (SELECT app_private.review_json(r) FROM cms.reviews r WHERE r.course_id = p_course AND r.user_id = uid);
END;
$$;

-- Rate limit (D38-9): 5 per hour, 20 per day per account; serialised per account.
CREATE FUNCTION app_private.submit_feedback(p_category text, p_message text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE uid uuid := app_private.require_current_session(); f cms.feedback;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('psu-feedback:' || uid::text, 0));
    IF (SELECT count(*) FROM cms.feedback WHERE user_id = uid AND created_at > now() - interval '1 hour') >= 5
       OR (SELECT count(*) FROM cms.feedback WHERE user_id = uid AND created_at > now() - interval '24 hours') >= 20 THEN
        RAISE EXCEPTION 'TOO_MANY_FEEDBACK' USING ERRCODE = 'PSU29';
    END IF;
    INSERT INTO cms.feedback (user_id, category, message) VALUES (uid, p_category, btrim(coalesce(p_message, '')))
    RETURNING * INTO f;
    RETURN jsonb_build_object('id', f.id, 'category', f.category, 'status', f.status, 'createdAt', f.created_at);
END;
$$;

CREATE FUNCTION public.my_demographics() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$ SELECT app_private.my_demographics() $$;
CREATE FUNCTION public.set_my_demographics(p_age text, p_employment text, p_exam text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.set_my_demographics(p_age, p_employment, p_exam) $$;
CREATE FUNCTION public.submit_review(p_course uuid, p_rating integer, p_body text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.submit_review(p_course, p_rating, p_body) $$;
CREATE FUNCTION public.my_review(p_course uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$ SELECT app_private.my_review(p_course) $$;
CREATE FUNCTION public.submit_feedback(p_category text, p_message text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.submit_feedback(p_category, p_message) $$;

-- ---------------------------------------------------------------- Worker: ingestion (anonymous, opted-in visitors)
-- p = {"sid": uuid text, "events": [{"t": event, "p": path, "id": uuid|null}, ...] (1..20), "dev": device,
--      "ref": referrer, "auth": boolean}. Anything else is refused (22023). Returns {"accepted": n, "dropped": n}.
CREATE FUNCTION app_private.cms_analytics_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_day   date := app_private.analytics_today();
    v_hash  bytea;
    v_shard smallint;
    v_new   integer;
    v_sess  integer;
    v_shard_used integer;
    v_allow integer;
    v_n     integer;
    v_sid   text := p ->> 'sid';
    v_dev   text := p ->> 'dev';
    v_ref   text := p ->> 'ref';
    v_auth  boolean;
    e       jsonb;
    i       integer := 0;
    SESSION_CAP CONSTANT integer := 500;
    SHARD_CAP   CONSTANT integer := 18750;      -- 16 shards x 18,750 = 300,000 events/day
BEGIN
    IF jsonb_typeof(p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('sid', 'events', 'dev', 'ref', 'auth'))
       OR v_sid IS NULL OR v_sid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR v_dev IS NULL OR v_dev NOT IN ('mobile', 'tablet', 'desktop')
       OR v_ref IS NULL OR v_ref NOT IN ('direct', 'internal', 'search', 'social', 'other')
       OR jsonb_typeof(p -> 'auth') <> 'boolean'
       OR jsonb_typeof(p -> 'events') <> 'array'
       OR jsonb_array_length(p -> 'events') NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION 'INVALID_EVENT' USING ERRCODE = '22023';
    END IF;
    v_auth := (p ->> 'auth')::boolean;
    FOR e IN SELECT * FROM jsonb_array_elements(p -> 'events') LOOP
        IF jsonb_typeof(e) <> 'object'
           OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) k WHERE k NOT IN ('t', 'p', 'id'))
           OR (e ->> 't') IS NULL OR (e ->> 't') NOT IN ('page_view', 'course_view', 'blog_view', 'resource_open', 'practice_start')
           OR (e ->> 'p') IS NULL OR (e ->> 'p') !~ '^/[a-z0-9/_.-]{0,100}(\?slug=[a-z0-9-]{1,80})?$'
           OR ((e ->> 'id') IS NOT NULL AND (e ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR ((e ->> 't') IN ('course_view', 'resource_open', 'practice_start') AND (e ->> 'id') IS NULL) THEN
            RAISE EXCEPTION 'INVALID_EVENT' USING ERRCODE = '22023';
        END IF;
    END LOOP;

    v_hash := sha256(convert_to(v_sid, 'UTF8'));
    v_shard := get_byte(v_hash, 0) % 16;
    -- The first event of a day (any shard) prunes expired data once.
    IF NOT EXISTS (SELECT 1 FROM cms.analytics_budget WHERE day = v_day) THEN
        PERFORM app_private.analytics_prune(v_day);
    END IF;
    INSERT INTO cms.analytics_budget (day, shard) VALUES (v_day, v_shard) ON CONFLICT DO NOTHING;
    SELECT events INTO v_shard_used FROM cms.analytics_budget WHERE day = v_day AND shard = v_shard FOR UPDATE;

    INSERT INTO cms.analytics_sessions (day, session_hash, is_returning)
    VALUES (v_day, v_hash, EXISTS (SELECT 1 FROM cms.analytics_sessions s WHERE s.session_hash = v_hash AND s.day < v_day))
    ON CONFLICT (day, session_hash) DO NOTHING;
    SELECT events INTO v_sess FROM cms.analytics_sessions WHERE day = v_day AND session_hash = v_hash FOR UPDATE;

    v_n := jsonb_array_length(p -> 'events');
    v_allow := greatest(0, least(v_n, SESSION_CAP - v_sess, SHARD_CAP - v_shard_used));
    FOR e IN SELECT * FROM jsonb_array_elements(p -> 'events') LIMIT v_allow LOOP
        INSERT INTO cms.analytics_daily (day, event, path, target, device, referrer, signed_in, n)
        VALUES (v_day, e ->> 't', e ->> 'p', coalesce((e ->> 'id')::uuid, '00000000-0000-0000-0000-000000000000'),
                v_dev, v_ref, v_auth, 1)
        ON CONFLICT (day, event, path, target, device, referrer, signed_in)
        DO UPDATE SET n = cms.analytics_daily.n + 1;
        i := i + 1;
    END LOOP;
    UPDATE cms.analytics_sessions SET events = events + i WHERE day = v_day AND session_hash = v_hash;
    UPDATE cms.analytics_budget SET events = events + i WHERE day = v_day AND shard = v_shard;
    RETURN jsonb_build_object('accepted', i, 'dropped', v_n - i);
END;
$$;

-- Verified once-a-day active mark: only (day, user); the Worker calls it with the D20 session proof.
CREATE FUNCTION app_private.cms_analytics_mark_active(p_user uuid, p_session uuid, p_nonce uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
BEGIN
    INSERT INTO cms.analytics_active_users (day, user_id) VALUES (app_private.analytics_today(), actor)
    ON CONFLICT DO NOTHING;
    RETURN true;
END;
$$;

-- ---------------------------------------------------------------- public: published reviews of a course
CREATE FUNCTION app_private.cms_public_reviews(p_course uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'courseId', p_course,
        'count', (SELECT count(*) FROM cms.reviews r WHERE r.course_id = p_course AND r.status = 'published'),
        'average', (SELECT round(avg(r.rating)::numeric, 1) FROM cms.reviews r WHERE r.course_id = p_course AND r.status = 'published'),
        'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('rating', x.rating, 'body', x.body, 'date', x.created_at)
                                              ORDER BY x.created_at DESC)
                             FROM (SELECT r.rating, r.body, r.created_at FROM cms.reviews r
                                   WHERE r.course_id = p_course AND r.status = 'published'
                                   ORDER BY r.created_at DESC LIMIT 20) x), '[]'::jsonb))
    WHERE EXISTS (SELECT 1 FROM cms.courses c WHERE c.id = p_course AND c.status = 'published')
$$;

-- ---------------------------------------------------------------- owner: moderation
CREATE FUNCTION app_private.cms_set_review_status(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid,
                                                  p_version bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true); r cms.reviews;
BEGIN
    IF p_status NOT IN ('pending', 'published', 'rejected') THEN
        RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO r FROM cms.reviews WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04'; END IF;
    IF r.version <> p_version THEN RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09'; END IF;
    UPDATE cms.reviews SET status = p_status, version = version + 1, moderated_at = now() WHERE id = p_id RETURNING * INTO r;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'review', p_id, jsonb_build_object('courseId', r.course_id));
    RETURN app_private.review_json(r);
END;
$$;

CREATE FUNCTION app_private.cms_set_feedback_status(p_user uuid, p_session uuid, p_nonce uuid, p_id uuid,
                                                    p_version bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true); f cms.feedback;
BEGIN
    IF p_status NOT IN ('NEW', 'REVIEWED', 'RESOLVED') THEN
        RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO f FROM cms.feedback WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04'; END IF;
    IF f.version <> p_version THEN RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09'; END IF;
    UPDATE cms.feedback SET status = p_status, version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO f;
    PERFORM app_private.cms_audit(actor, 'status:' || p_status, 'feedback', p_id, '{}'::jsonb);
    RETURN jsonb_build_object('id', f.id, 'category', f.category, 'message', f.message, 'status', f.status,
                              'version', f.version, 'createdAt', f.created_at);
END;
$$;

-- ---------------------------------------------------------------- owner: the dashboard (aggregates only)
CREATE FUNCTION app_private.analytics_buckets(p_rows jsonb) RETURNS jsonb  -- [{k,n}] -> suppress n < 5 (D38-10)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'buckets', coalesce((SELECT jsonb_agg(x ORDER BY (x ->> 'n')::int DESC, x ->> 'k')
                             FROM jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x WHERE (x ->> 'n')::int >= 5), '[]'::jsonb),
        'suppressedBuckets', (SELECT count(*) FROM jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x WHERE (x ->> 'n')::int < 5),
        'answered', CASE WHEN (SELECT coalesce(sum((x ->> 'n')::int), 0) FROM jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x) >= 5
                         THEN (SELECT sum((x ->> 'n')::int) FROM jsonb_array_elements(p_rows) x) END)
$$;

CREATE FUNCTION app_private.cms_owner_analytics(p_user uuid, p_session uuid, p_nonce uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    today date := app_private.analytics_today();
    t0 timestamptz;
    t1 timestamptz;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 365 THEN
        RAISE EXCEPTION 'INVALID_RANGE' USING ERRCODE = '22023';
    END IF;
    t0 := p_from::timestamp AT TIME ZONE 'Asia/Kolkata';
    t1 := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
    RETURN jsonb_build_object(
      'range', jsonb_build_object('from', p_from, 'to', p_to, 'today', today),
      'collection', jsonb_build_object('hasEvents', EXISTS (SELECT 1 FROM cms.analytics_daily),
                                       'firstDay', (SELECT min(day) FROM cms.analytics_daily),
                                       'sessionRetentionDays', 90),
      'kpis', jsonb_build_object(
          'visitorsToday', (SELECT count(*) FROM cms.analytics_sessions WHERE day = today),
          'visitors7', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day > today - 7),
          'visitors30', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day > today - 30),
          'activeToday', (SELECT count(*) FROM cms.analytics_active_users WHERE day = today),
          'registrationsToday', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.ist_day(u."createdAt") = today),
          'verifiedStudents', (SELECT count(*) FROM neon_auth."user" u WHERE u."emailVerified"
                                 AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id))),
      'series', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'day', d.day,
          'pageViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily a WHERE a.day = d.day AND a.event = 'page_view'),
          'sessions', (SELECT count(*) FROM cms.analytics_sessions s WHERE s.day = d.day),
          'activeUsers', (SELECT count(*) FROM cms.analytics_active_users x WHERE x.day = d.day),
          'registrations', (SELECT count(*) FROM neon_auth."user" u WHERE app_private.ist_day(u."createdAt") = d.day),
          'mockStarts', (SELECT count(*) FROM cms.mock_attempts m WHERE m.started_at >= d.day::timestamp AT TIME ZONE 'Asia/Kolkata'
                           AND m.started_at < (d.day + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          'mockCompletions', (SELECT count(*) FROM cms.mock_attempts m WHERE m.submitted_at >= d.day::timestamp AT TIME ZONE 'Asia/Kolkata'
                                AND m.submitted_at < (d.day + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          'feedback', (SELECT count(*) FROM cms.feedback f WHERE app_private.ist_day(f.created_at) = d.day),
          'reviews', (SELECT count(*) FROM cms.reviews r WHERE app_private.ist_day(r.created_at) = d.day)) ORDER BY d.day), '[]'::jsonb)
          FROM (SELECT g::date AS day FROM generate_series(p_from, p_to, interval '1 day') g) d),
      'traffic', jsonb_build_object(
          'pageViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to),
          'uniqueSessions', (SELECT count(DISTINCT session_hash) FROM cms.analytics_sessions WHERE day BETWEEN p_from AND p_to),
          'returningPct', (SELECT CASE WHEN count(*) = 0 THEN NULL
                                       ELSE round(100.0 * count(*) FILTER (WHERE is_returning) / count(*), 1) END
                           FROM cms.analytics_sessions WHERE day BETWEEN p_from AND p_to),
          'topPages', (SELECT coalesce(jsonb_agg(jsonb_build_object('path', path, 'views', v) ORDER BY v DESC, path), '[]'::jsonb)
                       FROM (SELECT path, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                             GROUP BY path ORDER BY v DESC, path LIMIT 10) x),
          'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', device, 'n', v) ORDER BY v DESC), '[]'::jsonb)
                      FROM (SELECT device, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                            GROUP BY device) x),
          'referrers', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', referrer, 'n', v) ORDER BY v DESC), '[]'::jsonb)
                        FROM (SELECT referrer, sum(n) v FROM cms.analytics_daily WHERE event = 'page_view' AND day BETWEEN p_from AND p_to
                              GROUP BY referrer) x)),
      'users', jsonb_build_object(
          'registrations', (SELECT count(*) FROM neon_auth."user" u WHERE u."createdAt" >= t0 AND u."createdAt" < t1),
          'verified', (SELECT count(*) FROM neon_auth."user" u WHERE u."emailVerified"),
          'unverified', (SELECT count(*) FROM neon_auth."user" u WHERE NOT u."emailVerified"),
          'dau', (SELECT count(*) FROM cms.analytics_active_users WHERE day = today),
          'wau', (SELECT count(DISTINCT user_id) FROM cms.analytics_active_users WHERE day > today - 7),
          'mau', (SELECT count(DISTINCT user_id) FROM cms.analytics_active_users WHERE day > today - 30),
          'withCourseAccess', (SELECT count(DISTINCT user_id) FROM cms.entitlements WHERE revoked_at IS NULL),
          'withMockActivity', (SELECT count(DISTINCT user_id) FROM cms.mock_attempts WHERE started_at >= t0 AND started_at < t1)),
      'content', jsonb_build_object(
          'courseViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'course_view' AND day BETWEEN p_from AND p_to),
          'blogViews', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'blog_view' AND day BETWEEN p_from AND p_to),
          'resourceOpens', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'resource_open' AND day BETWEEN p_from AND p_to),
          'topCourses', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', c.title, 'views', x.v) ORDER BY x.v DESC, c.title), '[]'::jsonb)
                         FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'course_view' AND day BETWEEN p_from AND p_to
                               GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.courses c ON c.id = x.target),
          'topResources', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'kind', a.kind, 'opens', x.v) ORDER BY x.v DESC, a.title), '[]'::jsonb)
                           FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'resource_open' AND day BETWEEN p_from AND p_to
                                 GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.assets a ON a.id = x.target),
          'topChapters', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', ch.title, 'starts', x.v) ORDER BY x.v DESC, ch.title), '[]'::jsonb)
                          FROM (SELECT target, sum(n) v FROM cms.analytics_daily WHERE event = 'practice_start' AND day BETWEEN p_from AND p_to
                                GROUP BY target ORDER BY v DESC LIMIT 10) x JOIN cms.chapters ch ON ch.id = x.target),
          'catalogue', jsonb_build_object(
              'publishedCourses', (SELECT count(*) FROM cms.courses WHERE status = 'published'),
              'chapters', (SELECT count(*) FROM cms.chapters WHERE archived_at IS NULL),
              'publishedResources', (SELECT count(*) FROM cms.assets WHERE state = 'published'),
              'draftResources', (SELECT count(*) FROM cms.assets WHERE state = 'draft'),
              'publishedMocks', (SELECT count(*) FROM cms.mock_tests WHERE status = 'published'),
              'publishedPractice', (SELECT count(*) FROM cms.practice_questions WHERE state = 'published'),
              'publishedPosts', (SELECT count(*) FROM cms.blog_posts WHERE status = 'published'))),
      'learning', jsonb_build_object(
          'practiceStarts', (SELECT coalesce(sum(n), 0) FROM cms.analytics_daily WHERE event = 'practice_start' AND day BETWEEN p_from AND p_to),
          'mockStarts', (SELECT count(*) FROM cms.mock_attempts WHERE started_at >= t0 AND started_at < t1),
          'mockCompletions', (SELECT count(*) FROM cms.mock_attempts WHERE submitted_at >= t0 AND submitted_at < t1)),
      'payments', jsonb_build_object(
          'checkoutStarts', (SELECT count(*) FROM cms.orders WHERE created_at >= t0 AND created_at < t1),
          'verifiedOrders', (SELECT count(*) FROM cms.orders WHERE status = 'verified' AND verified_at >= t0 AND verified_at < t1),
          'revenuePaise', (SELECT sum(amount_paise) FROM cms.orders WHERE status = 'verified' AND verified_at >= t0 AND verified_at < t1)),
      'reviews', jsonb_build_object(
          'received', (SELECT count(*) FROM cms.reviews WHERE created_at >= t0 AND created_at < t1),
          'total', (SELECT count(*) FROM cms.reviews),
          'averagePublished', (SELECT round(avg(rating)::numeric, 2) FROM cms.reviews WHERE status = 'published'),
          'distribution', (SELECT jsonb_agg(jsonb_build_object('rating', g, 'n',
                                    (SELECT count(*) FROM cms.reviews r WHERE r.rating = g AND r.status <> 'rejected')) ORDER BY g)
                           FROM generate_series(1, 5) g),
          'pending', (SELECT count(*) FROM cms.reviews WHERE status = 'pending'),
          'queue', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'course', c.title, 'rating', r.rating, 'body', r.body,
                                    'status', r.status, 'version', r.version, 'createdAt', r.created_at) ORDER BY r.created_at), '[]'::jsonb)
                    FROM (SELECT * FROM cms.reviews WHERE status = 'pending' ORDER BY created_at LIMIT 50) r
                    JOIN cms.courses c ON c.id = r.course_id),
          'recent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'course', c.title, 'rating', r.rating, 'body', r.body,
                                     'status', r.status, 'version', r.version, 'createdAt', r.created_at) ORDER BY r.created_at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM cms.reviews WHERE status <> 'pending' ORDER BY created_at DESC LIMIT 20) r
                     JOIN cms.courses c ON c.id = r.course_id),
          'byCourse', (SELECT coalesce(jsonb_agg(jsonb_build_object('course', c.title, 'count', x.cnt, 'average', x.avg) ORDER BY x.cnt DESC, c.title), '[]'::jsonb)
                       FROM (SELECT course_id, count(*) cnt, round(avg(rating)::numeric, 2) avg FROM cms.reviews
                             WHERE status = 'published' GROUP BY course_id) x JOIN cms.courses c ON c.id = x.course_id)),
      'feedback', jsonb_build_object(
          'received', (SELECT count(*) FROM cms.feedback WHERE created_at >= t0 AND created_at < t1),
          'total', (SELECT count(*) FROM cms.feedback),
          'unresolved', (SELECT count(*) FROM cms.feedback WHERE status <> 'RESOLVED'),
          'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', category, 'n', cnt) ORDER BY cnt DESC, category), '[]'::jsonb)
                         FROM (SELECT category, count(*) cnt FROM cms.feedback WHERE created_at >= t0 AND created_at < t1 GROUP BY category) x),
          'recent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'category', f.category, 'message', f.message,
                                     'status', f.status, 'version', f.version, 'createdAt', f.created_at) ORDER BY f.created_at DESC), '[]'::jsonb)
                     FROM (SELECT * FROM cms.feedback ORDER BY (status = 'RESOLVED'), created_at DESC LIMIT 30) f)),
      'demographics', jsonb_build_object(
          'age', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', age_bracket, 'n', cnt))
                   FROM (SELECT age_bracket, count(*) cnt FROM public.profiles WHERE age_bracket IS NOT NULL GROUP BY age_bracket) x)),
          'employment', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', employment_status, 'n', cnt))
                   FROM (SELECT employment_status, count(*) cnt FROM public.profiles WHERE employment_status IS NOT NULL GROUP BY employment_status) x)),
          'examInterest', app_private.analytics_buckets((SELECT jsonb_agg(jsonb_build_object('k', k, 'n', cnt))
                   FROM (SELECT lower(exam_interest) k, count(*) cnt FROM public.profiles WHERE exam_interest IS NOT NULL GROUP BY lower(exam_interest)) x)))
    );
END;
$$;

-- ---------------------------------------------------------------- grants (explicit only)
REVOKE ALL ON FUNCTION
    app_private.analytics_today(), app_private.ist_day(timestamptz), app_private.review_eligible(uuid, uuid),
    app_private.analytics_prune(date), app_private.my_demographics(), app_private.set_my_demographics(text, text, text),
    app_private.review_json(cms.reviews), app_private.submit_review(uuid, integer, text), app_private.my_review(uuid),
    app_private.submit_feedback(text, text), public.my_demographics(), public.set_my_demographics(text, text, text),
    public.submit_review(uuid, integer, text), public.my_review(uuid), public.submit_feedback(text, text),
    app_private.cms_analytics_ingest(jsonb), app_private.cms_analytics_mark_active(uuid, uuid, uuid),
    app_private.cms_public_reviews(uuid), app_private.cms_set_review_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_feedback_status(uuid, uuid, uuid, uuid, bigint, text), app_private.analytics_buckets(jsonb),
    app_private.cms_owner_analytics(uuid, uuid, uuid, date, date)
FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.my_demographics(), app_private.set_my_demographics(text, text, text),
    app_private.submit_review(uuid, integer, text), app_private.my_review(uuid), app_private.submit_feedback(text, text),
    public.my_demographics(), public.set_my_demographics(text, text, text), public.submit_review(uuid, integer, text),
    public.my_review(uuid), public.submit_feedback(text, text)
TO authenticated;

GRANT EXECUTE ON FUNCTION
    app_private.cms_analytics_ingest(jsonb), app_private.cms_analytics_mark_active(uuid, uuid, uuid),
    app_private.cms_public_reviews(uuid), app_private.cms_set_review_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_feedback_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_owner_analytics(uuid, uuid, uuid, date, date)
TO psu_worker;

COMMIT;
