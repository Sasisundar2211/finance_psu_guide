-- Neon feasibility fixture. ISOLATED TEST BRANCH ONLY; never apply to production.
-- Everything is prefixed `feas_` and removed by teardown.sql.
--
-- Requires (on Neon): the Data API enabled on this branch with Neon Auth as the
-- provider, which provides the `authenticated` / `anonymous` roles and
-- auth.user_id(). The local self-test creates stand-ins for those first.
--
-- What it models, minimally (mirrors the Django reference, API.md §2/§5, D11.1/D11.2, D20/D21/D23):
--   * payment grant: one transaction, row lock first, idempotent, conflict audit row;
--   * exam writes: row lock BEFORE checking submitted_at / deadline;
--   * RLS owner-only reads, server-only writes, an answer key nobody can read;
--   * single active session via an app-level nonce, because Neon Auth JWTs carry
--     no session-id claim (checked live by the `auth` task).

CREATE SCHEMA IF NOT EXISTS feas_private;
REVOKE ALL ON SCHEMA feas_private FROM PUBLIC;

-- ---------------------------------------------------------------- tables
CREATE TABLE public.feas_profiles (
    user_id text PRIMARY KEY,
    active_session_nonce uuid,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.feas_notes (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL,
    body text NOT NULL
);

CREATE TABLE public.feas_orders (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL,
    course_code text NOT NULL DEFAULT 'COURSE-A',
    duration_days integer NOT NULL DEFAULT 90 CHECK (duration_days > 0),
    razorpay_order_id text NOT NULL UNIQUE,
    razorpay_payment_id text UNIQUE,
    amount_paise integer NOT NULL CHECK (amount_paise > 0),
    currency text NOT NULL DEFAULT 'INR',
    status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'verified', 'failed')),
    verified_at timestamptz
);

CREATE TABLE public.feas_entitlements (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL,
    course_code text NOT NULL,
    expires_at timestamptz NOT NULL,
    order_id bigint NOT NULL UNIQUE REFERENCES public.feas_orders (id)
);
CREATE INDEX feas_entitlements_user_course ON public.feas_entitlements (user_id, course_code, expires_at);

-- Premium content readable only with an active entitlement for its course.
CREATE TABLE public.feas_content (
    id bigserial PRIMARY KEY,
    course_code text NOT NULL,
    body text NOT NULL
);

-- Previous Papers: the eligible-course mapping is an open client decision, so RLS is on
-- with NO policy: every student is refused (fail closed) until a policy is approved.
CREATE TABLE public.feas_previous_papers (
    id bigserial PRIMARY KEY,
    title text NOT NULL
);

-- Administrators are a server-side list, never a client-supplied claim.
CREATE TABLE public.feas_admins (
    user_id text PRIMARY KEY
);

CREATE TABLE public.feas_payment_anomalies (
    id bigserial PRIMARY KEY,
    order_id bigint NOT NULL REFERENCES public.feas_orders (id),
    payment_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.feas_answer_key (
    question_no integer PRIMARY KEY,
    correct char(1) NOT NULL CHECK (correct IN ('A', 'B', 'C', 'D'))
);

CREATE TABLE public.feas_attempts (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL,
    deadline timestamptz NOT NULL,
    submitted_at timestamptz,
    score integer
);

CREATE TABLE public.feas_attempt_answers (
    attempt_id bigint NOT NULL REFERENCES public.feas_attempts (id),
    question_no integer NOT NULL REFERENCES public.feas_answer_key (question_no),
    selected char(1) CHECK (selected IN ('A', 'B', 'C', 'D')),
    PRIMARY KEY (attempt_id, question_no)
);

INSERT INTO public.feas_answer_key (question_no, correct)
VALUES (1, 'A'), (2, 'B'), (3, 'C'), (4, 'D'), (5, 'A');
INSERT INTO public.feas_content (course_code, body)
VALUES ('COURSE-A', 'premium chapter A'), ('COURSE-B', 'premium chapter B');
INSERT INTO public.feas_previous_papers (title) VALUES ('Paper 1'), ('Paper 2');

-- ---------------------------------------------------------------- session nonce
-- The nonce travels in the `x-psu-session` request header; the Data API (PostgREST)
-- exposes request headers as the `request.headers` setting.
CREATE FUNCTION feas_private.session_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.feas_profiles p
        WHERE p.user_id = auth.user_id()
          AND p.active_session_nonce IS NOT NULL
          AND p.active_session_nonce::text =
              coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-psu-session'
    )
$$;

-- Newest claim wins: every call issues a fresh nonce, so any older tab is displaced.
CREATE FUNCTION public.feas_claim_session() RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    uid text := auth.user_id();
    nonce uuid := gen_random_uuid();
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    INSERT INTO public.feas_profiles (user_id, active_session_nonce, updated_at)
    VALUES (uid, nonce, now())
    ON CONFLICT (user_id) DO UPDATE
        SET active_session_nonce = EXCLUDED.active_session_nonce, updated_at = now();
    RETURN nonce;
END
$$;

CREATE FUNCTION public.feas_ping() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT feas_private.session_ok() THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = '28000';
    END IF;
    RETURN 'ok';
END
$$;

-- ---------------------------------------------------------------- payment (server-only)
CREATE FUNCTION feas_private.verify_and_grant(
    p_order text, p_payment text, p_amount integer, p_currency text
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    o public.feas_orders%ROWTYPE;
BEGIN
    SELECT * INTO o FROM public.feas_orders WHERE razorpay_order_id = p_order FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'unknown_order';
    END IF;
    IF p_amount IS DISTINCT FROM o.amount_paise THEN
        RETURN 'amount_mismatch';
    END IF;
    IF p_currency IS DISTINCT FROM o.currency THEN
        RETURN 'currency_mismatch';
    END IF;
    IF o.status = 'verified' THEN
        IF o.razorpay_payment_id = p_payment THEN
            RETURN 'duplicate';
        END IF;
        INSERT INTO public.feas_payment_anomalies (order_id, payment_id) VALUES (o.id, p_payment);
        RETURN 'conflict';
    END IF;
    UPDATE public.feas_orders
       SET status = 'verified', razorpay_payment_id = p_payment, verified_at = now()
     WHERE id = o.id;
    INSERT INTO public.feas_entitlements (user_id, course_code, expires_at, order_id)
    VALUES (o.user_id, o.course_code, now() + make_interval(days => o.duration_days), o.id);
    RETURN 'verified';
EXCEPTION WHEN unique_violation THEN
    RETURN 'conflict_integrity';
END
$$;

-- ---------------------------------------------------------------- exam (lock first, then check)
CREATE FUNCTION feas_private.finalize(p_attempt bigint) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
    UPDATE public.feas_attempts a
       SET submitted_at = now(),
           score = (
               SELECT count(*)
               FROM public.feas_attempt_answers x
               JOIN public.feas_answer_key k ON k.question_no = x.question_no
               WHERE x.attempt_id = a.id AND x.selected = k.correct
           )
     WHERE a.id = p_attempt
    RETURNING a.score
$$;

CREATE FUNCTION feas_private.save_answer_core(
    p_user text, p_attempt bigint, p_question integer, p_selected char(1)
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    a public.feas_attempts%ROWTYPE;
BEGIN
    SELECT * INTO a FROM public.feas_attempts
     WHERE id = p_attempt AND user_id = p_user FOR UPDATE;  -- lock BEFORE any check
    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;
    IF a.submitted_at IS NOT NULL THEN
        RETURN 'already_submitted';
    END IF;
    IF now() >= a.deadline THEN
        PERFORM feas_private.finalize(a.id);
        RETURN 'deadline_passed';
    END IF;
    INSERT INTO public.feas_attempt_answers (attempt_id, question_no, selected)
    VALUES (a.id, p_question, p_selected)
    ON CONFLICT (attempt_id, question_no) DO UPDATE SET selected = EXCLUDED.selected;
    RETURN 'saved';
END
$$;

CREATE FUNCTION feas_private.submit_core(p_user text, p_attempt bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    a public.feas_attempts%ROWTYPE;
BEGIN
    SELECT * INTO a FROM public.feas_attempts
     WHERE id = p_attempt AND user_id = p_user FOR UPDATE;  -- lock BEFORE any check
    IF NOT FOUND THEN
        RAISE EXCEPTION 'not_found';
    END IF;
    IF a.submitted_at IS NOT NULL THEN
        RETURN a.score;  -- idempotent: the stored score, never recomputed
    END IF;
    RETURN feas_private.finalize(a.id);
END
$$;

-- Browser-callable wrappers (Data API RPC): identity from the JWT, session nonce required.
CREATE FUNCTION public.feas_save_answer(p_attempt bigint, p_question integer, p_selected text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT feas_private.session_ok() THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = '28000';
    END IF;
    RETURN feas_private.save_answer_core(auth.user_id(), p_attempt, p_question, p_selected::char(1));
END
$$;

-- ---------------------------------------------------------------- admin (server-side list)
CREATE FUNCTION feas_private.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (SELECT 1 FROM public.feas_admins WHERE user_id = auth.user_id())
$$;

CREATE FUNCTION public.feas_admin_order_count() RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT (feas_private.session_ok() AND feas_private.is_admin()) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    RETURN (SELECT count(*) FROM public.feas_orders);
END
$$;

-- ---------------------------------------------------------------- RLS
ALTER TABLE public.feas_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_previous_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_payment_anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_answer_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feas_attempt_answers ENABLE ROW LEVEL SECURITY;

CREATE POLICY feas_profiles_own ON public.feas_profiles
    FOR SELECT TO authenticated USING (user_id = auth.user_id());
CREATE POLICY feas_notes_own ON public.feas_notes
    FOR ALL TO authenticated
    USING (user_id = auth.user_id() AND feas_private.session_ok())
    WITH CHECK (user_id = auth.user_id() AND feas_private.session_ok());
CREATE POLICY feas_orders_own ON public.feas_orders
    FOR SELECT TO authenticated USING (user_id = auth.user_id());
CREATE POLICY feas_entitlements_own ON public.feas_entitlements
    FOR SELECT TO authenticated USING (user_id = auth.user_id());
CREATE POLICY feas_content_entitled ON public.feas_content
    FOR SELECT TO authenticated
    USING (feas_private.session_ok() AND EXISTS (
        SELECT 1 FROM public.feas_entitlements e
        WHERE e.user_id = auth.user_id() AND e.course_code = feas_content.course_code
          AND e.expires_at > now()));
-- feas_previous_papers and feas_admins: deliberately NO policy (fail closed).
CREATE POLICY feas_attempts_own ON public.feas_attempts
    FOR SELECT TO authenticated USING (user_id = auth.user_id());
CREATE POLICY feas_attempt_answers_own ON public.feas_attempt_answers
    FOR SELECT TO authenticated
    USING (EXISTS (SELECT 1 FROM public.feas_attempts a
                   WHERE a.id = attempt_id AND a.user_id = auth.user_id()));
-- feas_answer_key and feas_payment_anomalies: RLS on, no policy -> no rows for anyone but the owner.

-- ---------------------------------------------------------------- grants (least privilege)
REVOKE ALL ON FUNCTION feas_private.session_ok() FROM PUBLIC;
REVOKE ALL ON FUNCTION feas_private.verify_and_grant(text, text, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION feas_private.finalize(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION feas_private.save_answer_core(text, bigint, integer, char) FROM PUBLIC;
REVOKE ALL ON FUNCTION feas_private.submit_core(text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.feas_claim_session() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.feas_ping() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.feas_save_answer(bigint, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION feas_private.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.feas_admin_order_count() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.feas_admin_order_count() TO authenticated;
-- Readable grants on purpose: refusal must come from RLS (content / papers), not a missing grant.
GRANT SELECT ON public.feas_content, public.feas_previous_papers TO authenticated;
REVOKE ALL ON public.feas_admins FROM authenticated, anonymous;
REVOKE ALL ON public.feas_content, public.feas_previous_papers FROM anonymous;

-- RLS policies call session_ok() as the querying role.
GRANT USAGE ON SCHEMA feas_private TO authenticated;
GRANT EXECUTE ON FUNCTION feas_private.session_ok() TO authenticated;

GRANT EXECUTE ON FUNCTION public.feas_claim_session() TO authenticated;
GRANT EXECUTE ON FUNCTION public.feas_ping() TO authenticated;
GRANT EXECUTE ON FUNCTION public.feas_save_answer(bigint, integer, text) TO authenticated;

GRANT SELECT ON public.feas_profiles, public.feas_orders, public.feas_entitlements,
    public.feas_attempts, public.feas_attempt_answers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.feas_notes TO authenticated;
GRANT USAGE ON SEQUENCE public.feas_notes_id_seq TO authenticated;
REVOKE ALL ON public.feas_answer_key, public.feas_payment_anomalies FROM authenticated, anonymous;
REVOKE ALL ON public.feas_profiles, public.feas_notes, public.feas_orders, public.feas_entitlements,
    public.feas_payment_anomalies, public.feas_answer_key, public.feas_attempts,
    public.feas_attempt_answers FROM anonymous;

-- Ask the Data API (PostgREST) to reload its schema cache, if it listens.
NOTIFY pgrst, 'reload schema';
