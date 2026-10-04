-- 0012 — D32 per-account authentication limiter (rev 4, amendments A1–A3)
--
-- DECISIONS.md D32 (client decision, approved 2026-09-30); spec tasks/reviews/D32-security-spec-rev4.md.
-- REQ-ACC-01..04, D20, D31.3 (psu_worker runs named server-only functions only), D18.2 (SECURITY DEFINER
-- in app_private with a pinned search_path), D30 (no cron: pruning is bounded and inline). Number 0012 was
-- reserved for this migration; 0013 (already applied) is independent of it.
--
--   * Tables (app_private, RLS on with NO policies, no grants to any API or worker role):
--       auth_throttle        one row per (key, bucket); bucket 'signin' (account key), 'device'
--                            (trusted-device key) or 'email' (recipient key). Keys are 32-byte HMACs
--                            computed by the Worker; the database never sees an e-mail address.
--       auth_throttle_shard  exactly 16 rows; `rows` is the exact count of auth_throttle rows in that
--                            shard (= get_byte(key, 0) % 16), capped at 62500 → 1,000,000 rows in total.
--                            Also the fixed per-shard overflow window (20 attempts / 10 s).
--       auth_device_epoch    per ACCOUNT key; exists only after a verified reset (missing = epoch 0).
--       auth_email_budget    one row per UTC day (global Brevo budget), pruned to 30 days.
--   * Functions. Granted to psu_worker (SECURITY DEFINER): d32_hit, d32_success, d32_reset_identity,
--     d32_after_reset, d32_email_hit. Internal, no grants (SECURITY INVOKER, run as the owner from the
--     functions above): d32_email_budget, d32_admit, d32_overflow, d32_prune.
--   * View d32_reconcile (no grants): the shipped operator check that every shard counter equals its
--     stored-row count (§3.1); any row with rows <> actual is a defect.
--
-- Locking order (deadlock freedom): a transaction takes its own throttle row lock(s) first, then shard
-- row lock(s) (ascending when two), then budget/epoch rows; it never waits on a throttle row while it
-- holds a shard lock. Hence d32_admit INSERTs the new row before the conditional shard increment (and
-- deletes its own row if the shard is full); the observable §3.2 contract is unchanged: the counter is
-- exact at every commit, admission is conditional on rows < 62500, recovery is one bounded prune and
-- exactly one retry. Prunes take expired rows FOR UPDATE SKIP LOCKED, so they never wait on a live attempt.
--
-- Rollback: db/rollback/0012_d32_limiter.down.sql (drops every object above; limiter state is disposable).

BEGIN;

DO $$
BEGIN
    IF to_regnamespace('app_private') IS NULL OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker') THEN
        RAISE EXCEPTION 'migration 0001 not found; apply it first';
    END IF;
    IF to_regclass('neon_auth.verification') IS NULL THEN
        RAISE EXCEPTION 'neon_auth.verification not found (D32 d32_reset_identity reads it)';
    END IF;
END $$;

-- --------------------------------------------------------------------------- tables
CREATE TABLE app_private.auth_throttle (
    key            bytea       NOT NULL CHECK (octet_length(key) = 32),
    bucket         text        NOT NULL CHECK (bucket IN ('signin', 'device', 'email')),
    shard          smallint    NOT NULL CHECK (shard BETWEEN 0 AND 15),
    window_start   timestamptz NOT NULL,
    attempts       integer     NOT NULL CHECK (attempts >= 0),
    recovery_used  boolean     NOT NULL DEFAULT false,
    day_start      timestamptz NOT NULL,
    day_attempts   integer     NOT NULL DEFAULT 0 CHECK (day_attempts >= 0),
    strikes        smallint    NOT NULL DEFAULT 0 CHECK (strikes BETWEEN 0 AND 10),
    last_block_at  timestamptz,
    blocked_until  timestamptz,
    expires_at     timestamptz NOT NULL,
    PRIMARY KEY (key, bucket),
    CHECK (shard = get_byte(key, 0) % 16)
);
CREATE INDEX auth_throttle_shard_expiry ON app_private.auth_throttle (shard, expires_at);

CREATE TABLE app_private.auth_throttle_shard (
    shard                  smallint    PRIMARY KEY CHECK (shard BETWEEN 0 AND 15),
    rows                   integer     NOT NULL CHECK (rows >= 0 AND rows <= 62500),  -- 16 × 62500 = 1,000,000
    overflow_window_start  timestamptz NOT NULL DEFAULT 'epoch',
    overflow_attempts      integer     NOT NULL DEFAULT 0 CHECK (overflow_attempts >= 0)
);
INSERT INTO app_private.auth_throttle_shard (shard, rows) SELECT g, 0 FROM generate_series(0, 15) g;

CREATE TABLE app_private.auth_device_epoch (
    key    bytea   PRIMARY KEY CHECK (octet_length(key) = 32),   -- ACCOUNT key
    epoch  integer NOT NULL CHECK (epoch >= 1)
);

CREATE TABLE app_private.auth_email_budget (
    day   date    PRIMARY KEY,
    sent  integer NOT NULL CHECK (sent >= 0)
);

ALTER TABLE app_private.auth_throttle       ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.auth_throttle_shard ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.auth_device_epoch   ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.auth_email_budget   ENABLE ROW LEVEL SECURITY;

CREATE VIEW app_private.d32_reconcile AS
    SELECT s.shard, s.rows,
           (SELECT count(*) FROM app_private.auth_throttle t WHERE t.shard = s.shard)::integer AS actual
      FROM app_private.auth_throttle_shard s;

REVOKE ALL ON app_private.auth_throttle, app_private.auth_throttle_shard, app_private.auth_device_epoch,
              app_private.auth_email_budget, app_private.d32_reconcile
    FROM PUBLIC, anonymous, authenticated, psu_worker;

-- --------------------------------------------------------------------------- internal helpers
-- At most 20 expired rows of one shard, skipping rows another transaction holds; counter kept exact.
CREATE FUNCTION app_private.d32_prune(p_shard smallint)
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    n integer;
BEGIN
    WITH victims AS (
        SELECT t.key, t.bucket FROM app_private.auth_throttle t
         WHERE t.shard = p_shard AND t.expires_at < now()
         ORDER BY t.expires_at
         LIMIT 20
           FOR UPDATE SKIP LOCKED
    ), gone AS (
        DELETE FROM app_private.auth_throttle t USING victims v
         WHERE t.key = v.key AND t.bucket = v.bucket
        RETURNING 1
    )
    SELECT count(*) INTO n FROM gone;
    IF n > 0 THEN
        UPDATE app_private.auth_throttle_shard SET rows = rows - n WHERE shard = p_shard;
    END IF;
    RETURN n;
END $$;

-- Store a NEW (key, bucket) row and count it, if the shard has room. true = the row now exists and is
-- counted (by us, or by a concurrent first attempt that won); false = the shard is full (own row removed).
CREATE FUNCTION app_private.d32_admit(p_key bytea, p_bucket text, p_shard smallint)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    inserted boolean;
BEGIN
    INSERT INTO app_private.auth_throttle AS t (key, bucket, shard, window_start, attempts, day_start, expires_at)
    VALUES (p_key, p_bucket, p_shard, now(), 0, now(), now() + interval '45 minutes')
    ON CONFLICT (key, bucket) DO UPDATE SET key = EXCLUDED.key
    RETURNING (t.xmax = 0) INTO inserted;
    IF NOT inserted THEN
        RETURN true;                      -- a concurrent first attempt stored and counted it
    END IF;
    UPDATE app_private.auth_throttle_shard SET rows = rows + 1 WHERE shard = p_shard AND rows < 62500;
    IF FOUND THEN
        RETURN true;
    END IF;
    DELETE FROM app_private.auth_throttle WHERE key = p_key AND bucket = p_bucket;
    RETURN false;
END $$;

-- §3.3: the fixed per-shard overflow window, one UPDATE (serialised on the shard row).
CREATE FUNCTION app_private.d32_overflow(p_shard smallint)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    n integer;
    started timestamptz;
BEGIN
    UPDATE app_private.auth_throttle_shard
       SET overflow_window_start = CASE WHEN now() >= overflow_window_start + interval '10 seconds'
                                        THEN now() ELSE overflow_window_start END,
           overflow_attempts     = CASE WHEN now() >= overflow_window_start + interval '10 seconds'
                                        THEN 1 ELSE overflow_attempts + 1 END
     WHERE shard = p_shard
    RETURNING overflow_attempts, overflow_window_start INTO n, started;
    IF n <= 20 THEN
        RETURN QUERY SELECT true, 0;
    ELSE
        -- Bounded to the 10 s window: a caller that waited for this row lock has an older now() than
        -- the window start a concurrent caller may just have written.
        RETURN QUERY SELECT false,
            least(10, greatest(1, ceil(extract(epoch FROM started + interval '10 seconds' - now()))))::integer;
    END IF;
END $$;

-- 6.6: the global daily e-mail budget (UTC day). sign-up/verification stop at limit − reserve; reset may
-- use the reserve. Retry-After = exact seconds to the next UTC midnight, unclamped (A3).
CREATE FUNCTION app_private.d32_email_budget(p_kind text, p_daily_limit integer, p_reserve integer)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    today date := (now() AT TIME ZONE 'UTC')::date;
    lim integer;
BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('signup', 'verification', 'reset')
       OR p_daily_limit IS NULL OR p_reserve IS NULL OR p_reserve < 0 OR p_reserve > p_daily_limit THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    lim := CASE WHEN p_kind = 'reset' THEN p_daily_limit ELSE p_daily_limit - p_reserve END;
    INSERT INTO app_private.auth_email_budget (day, sent) VALUES (today, 0) ON CONFLICT (day) DO NOTHING;
    UPDATE app_private.auth_email_budget SET sent = sent + 1 WHERE day = today AND sent < lim;
    IF FOUND THEN
        RETURN QUERY SELECT true, 0;
    ELSE
        RETURN QUERY SELECT false,
            greatest(1, ceil(extract(epoch FROM ((today + 1)::timestamp AT TIME ZONE 'UTC') - now())))::integer;
    END IF;
END $$;

-- --------------------------------------------------------------------------- 6.1 d32_hit
CREATE FUNCTION app_private.d32_hit(p_account_key bytea, p_bucket text,
                                    p_device_key bytea DEFAULT NULL, p_device_epoch integer DEFAULT NULL)
RETURNS TABLE (allowed boolean, retry_after integer, device_valid boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_now     timestamptz := now();
    v_valid   boolean := false;
    v_key     bytea;
    v_bucket  text;
    v_shard   smallint;
    v_cur     integer;
    v_ok      boolean;
    v_allowed boolean;
    v_retry   integer := 0;
    r         app_private.auth_throttle;
BEGIN
    IF p_account_key IS NULL OR octet_length(p_account_key) <> 32 OR p_bucket IS DISTINCT FROM 'signin'
       OR (p_device_key IS NULL) <> (p_device_epoch IS NULL)
       OR octet_length(p_device_key) <> 32 OR p_device_epoch < 0 THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;

    -- §4: the epoch is looked up by the ACCOUNT key; a missing row means epoch 0.
    IF p_device_key IS NOT NULL THEN
        SELECT e.epoch INTO v_cur FROM app_private.auth_device_epoch e WHERE e.key = p_account_key;
        v_valid := p_device_epoch = coalesce(v_cur, 0);
    END IF;
    IF v_valid THEN
        v_key := p_device_key;  v_bucket := 'device';
    ELSE
        v_key := p_account_key; v_bucket := 'signin';
    END IF;
    v_shard := get_byte(v_key, 0) % 16;

    SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = v_key AND t.bucket = v_bucket FOR UPDATE;
    IF NOT FOUND THEN
        -- §3.2: admission → (full) one bounded prune → exactly one retry.
        v_ok := app_private.d32_admit(v_key, v_bucket, v_shard);
        IF NOT v_ok THEN
            PERFORM app_private.d32_prune(v_shard);
            v_ok := app_private.d32_admit(v_key, v_bucket, v_shard);
        END IF;
        IF NOT v_ok THEN
            IF v_valid THEN   -- A2: a valid trusted device is never downgraded to overflow or signin
                RAISE EXCEPTION 'D32_STORAGE_EXHAUSTED' USING ERRCODE = 'PSU32';
            END IF;
            SELECT o.allowed, o.retry_after INTO v_allowed, v_retry FROM app_private.d32_overflow(v_shard) o;
            PERFORM app_private.d32_prune(v_shard);
            RETURN QUERY SELECT v_allowed, v_retry, false;
            RETURN;
        END IF;
        SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = v_key AND t.bucket = v_bucket FOR UPDATE;
    END IF;

    -- §7 state machine (B = 5, W = 15 min, L = 60/120/240/480/900 s, D = 24 h).
    IF r.last_block_at IS NOT NULL AND r.last_block_at < v_now - interval '24 hours' THEN
        r.strikes := 0;                                                        -- 1: decay
    END IF;
    IF r.blocked_until IS NOT NULL AND r.blocked_until > v_now THEN            -- 2: blocked, not counted
        v_allowed := false;
        -- 1..900 (a caller that waited for the row lock has an older now() than the block it reads)
        v_retry := least(900, greatest(1, ceil(extract(epoch FROM r.blocked_until - v_now))))::integer;
    ELSE
        IF v_now >= r.window_start + interval '15 minutes' THEN               -- 3: window roll
            r.window_start := v_now; r.attempts := 0; r.recovery_used := false;
        END IF;
        IF r.attempts < 5 THEN                                                 -- 4: forwarded
            r.attempts := r.attempts + 1;
            v_allowed := true;
        ELSIF r.blocked_until IS NOT NULL AND NOT r.recovery_used THEN         -- 5: one recovery attempt
            r.recovery_used := true;
            v_allowed := true;
        ELSE                                                                   -- 6: cool-down
            r.strikes := least(r.strikes + 1, 10);
            v_retry := (ARRAY[60, 120, 240, 480, 900])[least(r.strikes, 5)];
            r.blocked_until := v_now + make_interval(secs => v_retry);
            r.last_block_at := v_now;
            r.recovery_used := false;
            v_allowed := false;
        END IF;
    END IF;
    r.expires_at := greatest(r.window_start + interval '15 minutes', coalesce(r.blocked_until, 'epoch'))
                    + interval '30 minutes';
    IF r.strikes > 0 THEN
        r.expires_at := greatest(r.expires_at, r.last_block_at + interval '24 hours');
    END IF;

    UPDATE app_private.auth_throttle t
       SET window_start = r.window_start, attempts = r.attempts, recovery_used = r.recovery_used,
           strikes = r.strikes, last_block_at = r.last_block_at, blocked_until = r.blocked_until,
           expires_at = r.expires_at
     WHERE t.key = v_key AND t.bucket = v_bucket;

    PERFORM app_private.d32_prune(v_shard);                                    -- §3.2 step 5
    RETURN QUERY SELECT v_allowed, CASE WHEN v_allowed THEN 0 ELSE v_retry END, v_valid;
END $$;

-- --------------------------------------------------------------------------- 6.2 d32_success
-- After an upstream 2xx sign-in: clears the account's signin row and, when the sign-in used a VALID trusted
-- device, that device's row (A1). Never creates an epoch row; returns coalesce(epoch, 0).
CREATE FUNCTION app_private.d32_success(p_account_key bytea, p_device_key bytea DEFAULT NULL)
RETURNS TABLE (epoch integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    s1 smallint;
    s2 smallint;
    s  smallint;
    n  integer;
BEGIN
    IF p_account_key IS NULL OR octet_length(p_account_key) <> 32 OR octet_length(p_device_key) <> 32 THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    DELETE FROM app_private.auth_throttle t WHERE t.key = p_account_key AND t.bucket = 'signin' RETURNING t.shard INTO s1;
    IF p_device_key IS NOT NULL THEN
        DELETE FROM app_private.auth_throttle t WHERE t.key = p_device_key AND t.bucket = 'device' RETURNING t.shard INTO s2;
    END IF;
    FOR s, n IN SELECT x, count(*)::integer FROM unnest(ARRAY[s1, s2]) x WHERE x IS NOT NULL GROUP BY x ORDER BY x LOOP
        UPDATE app_private.auth_throttle_shard SET rows = rows - n WHERE shard = s;
    END LOOP;
    RETURN QUERY SELECT coalesce((SELECT e.epoch FROM app_private.auth_device_epoch e WHERE e.key = p_account_key), 0);
END $$;

-- --------------------------------------------------------------------------- 6.3 d32_reset_identity
-- Normalised e-mail for a valid, unexpired Better Auth password-reset token, else NULL. Read-only.
CREATE FUNCTION app_private.d32_reset_identity(p_token text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_token IS NULL OR length(p_token) NOT BETWEEN 1 AND 512 THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    RETURN (SELECT lower(trim(u.email))
              FROM neon_auth.verification v
              JOIN neon_auth."user" u ON u.id::text = v.value
             WHERE v.identifier = 'reset-password:' || p_token
               AND v."expiresAt" > now()
             LIMIT 1);
END $$;

-- --------------------------------------------------------------------------- 6.4 d32_after_reset
-- Only after an upstream 2xx reset for a server-derived account: clears its signin row and upserts the
-- device epoch (+1; first reset → 1). Device throttle rows are left to expire naturally (§5).
CREATE FUNCTION app_private.d32_after_reset(p_account_key bytea)
RETURNS TABLE (epoch integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    s smallint;
    v integer;
BEGIN
    IF p_account_key IS NULL OR octet_length(p_account_key) <> 32 THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    DELETE FROM app_private.auth_throttle t WHERE t.key = p_account_key AND t.bucket = 'signin' RETURNING t.shard INTO s;
    IF s IS NOT NULL THEN
        UPDATE app_private.auth_throttle_shard SET rows = rows - 1 WHERE shard = s;
    END IF;
    INSERT INTO app_private.auth_device_epoch AS e (key, epoch) VALUES (p_account_key, 1)
    ON CONFLICT (key) DO UPDATE SET epoch = e.epoch + 1
    RETURNING e.epoch INTO v;
    RETURN QUERY SELECT v;
END $$;

-- --------------------------------------------------------------------------- 6.5 d32_email_hit
-- Per recipient: 3 per hour and 10 per day across sign-up, verification and reset; then the global budget
-- (6.6). The recipient is counted only if both allow. Retry-After = seconds until the LATEST of the
-- failing limits' earliest allowed moments (hourly: first counted send + 1 h; daily: day_start + 24 h;
-- global: next UTC midnight); unclamped (A3).
CREATE FUNCTION app_private.d32_email_hit(p_account_key bytea, p_kind text)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_now     timestamptz := now();
    today     date := (now() AT TIME ZONE 'UTC')::date;
    midnight  timestamptz := ((now() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC';
    v_shard   smallint;
    v_ok      boolean;
    v_allowed boolean;
    v_retry   integer := 0;
    v_until   timestamptz;
    v_sent    integer;
    r         app_private.auth_throttle;
BEGIN
    IF p_account_key IS NULL OR octet_length(p_account_key) <> 32
       OR p_kind IS NULL OR p_kind NOT IN ('signup', 'verification', 'reset') THEN
        RAISE EXCEPTION 'D32_INVALID_INPUT' USING ERRCODE = '22023';
    END IF;
    v_shard := get_byte(p_account_key, 0) % 16;

    SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = p_account_key AND t.bucket = 'email' FOR UPDATE;
    IF NOT FOUND THEN
        v_ok := app_private.d32_admit(p_account_key, 'email', v_shard);
        IF NOT v_ok THEN
            PERFORM app_private.d32_prune(v_shard);
            v_ok := app_private.d32_admit(p_account_key, 'email', v_shard);
        END IF;
        IF NOT v_ok THEN      -- §3.2 step 3: no row can be stored → shard overflow, then the global budget
            SELECT o.allowed, o.retry_after INTO v_allowed, v_retry FROM app_private.d32_overflow(v_shard) o;
            PERFORM app_private.d32_prune(v_shard);
            IF NOT v_allowed THEN
                RETURN QUERY SELECT false, v_retry;
                RETURN;
            END IF;
            RETURN QUERY SELECT * FROM app_private.d32_email_budget(p_kind, 300, 50);
            RETURN;
        END IF;
        SELECT * INTO r FROM app_private.auth_throttle t WHERE t.key = p_account_key AND t.bucket = 'email' FOR UPDATE;
    END IF;
    -- Routine prune before the global budget row is locked (see the locking order in the header).
    PERFORM app_private.d32_prune(v_shard);
    DELETE FROM app_private.auth_email_budget b
     WHERE b.day IN (SELECT x.day FROM app_private.auth_email_budget x
                      WHERE x.day < today - 30 FOR UPDATE SKIP LOCKED);

    IF v_now >= r.window_start + interval '1 hour' THEN r.attempts := 0; END IF;
    IF v_now >= r.day_start + interval '24 hours' THEN r.day_attempts := 0; END IF;
    IF r.attempts >= 3 THEN
        v_until := r.window_start + interval '1 hour';
    END IF;
    IF r.day_attempts >= 10 THEN
        v_until := greatest(v_until, r.day_start + interval '24 hours');
    END IF;

    IF v_until IS NOT NULL THEN   -- recipient refused: not counted; the global budget is only inspected
        SELECT b.sent INTO v_sent FROM app_private.auth_email_budget b WHERE b.day = today;
        IF coalesce(v_sent, 0) >= (CASE WHEN p_kind = 'reset' THEN 300 ELSE 250 END) THEN
            v_until := greatest(v_until, midnight);
        END IF;
        v_allowed := false;
        v_retry := greatest(1, ceil(extract(epoch FROM v_until - v_now)))::integer;
    ELSE
        SELECT g.allowed, g.retry_after INTO v_allowed, v_retry FROM app_private.d32_email_budget(p_kind, 300, 50) g;
        IF v_allowed THEN
            IF r.attempts = 0 THEN r.window_start := v_now; END IF;   -- the first counted send in the hour
            IF r.day_attempts = 0 THEN r.day_start := v_now; END IF;
            r.attempts := r.attempts + 1;
            r.day_attempts := r.day_attempts + 1;
        END IF;
    END IF;

    UPDATE app_private.auth_throttle t
       SET window_start = r.window_start, attempts = r.attempts, day_start = r.day_start,
           day_attempts = r.day_attempts,
           expires_at = greatest(r.window_start + interval '1 hour', r.day_start + interval '24 hours') + interval '30 minutes'
     WHERE t.key = p_account_key AND t.bucket = 'email';
    RETURN QUERY SELECT v_allowed, CASE WHEN v_allowed THEN 0 ELSE v_retry END;
END $$;

-- --------------------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION
    app_private.d32_hit(bytea, text, bytea, integer), app_private.d32_success(bytea, bytea),
    app_private.d32_reset_identity(text), app_private.d32_after_reset(bytea),
    app_private.d32_email_hit(bytea, text), app_private.d32_email_budget(text, integer, integer),
    app_private.d32_admit(bytea, text, smallint), app_private.d32_overflow(smallint),
    app_private.d32_prune(smallint)
    FROM PUBLIC, anonymous, authenticated, psu_worker;

GRANT EXECUTE ON FUNCTION
    app_private.d32_hit(bytea, text, bytea, integer), app_private.d32_success(bytea, bytea),
    app_private.d32_reset_identity(text), app_private.d32_after_reset(bytea),
    app_private.d32_email_hit(bytea, text)
    TO psu_worker;

COMMIT;
