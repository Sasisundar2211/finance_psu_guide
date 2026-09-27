-- 0004 — owner CMS remediation (hosted-run findings F1 and F3, 2026-09-28)
--
-- Development slice for Neon branch `phase9-development` ONLY (scripts/neon_dev.py).
-- Additive: new objects only. The frozen 9B objects (0001/0002: claim_session,
-- request_uid, profiles policies) are not replaced; a trigger observes profiles.
--
-- F3  app_private.cms_student_readable(): ids of the published documents the CURRENT
--     session may open, so the library can say "Course access required" instead of
--     offering a button that only fails. Same rule as cms_student_asset_key (0003).
--
-- F1  D20 says a displaced session lands on ?error=session_conflict. The claim Worker
--     also revokes the other Neon Auth sessions (defense in depth), so a displaced
--     browser reaching a CMS Worker route has a dead cookie and looked "ended" (401).
--     A superseded nonce is now remembered for 30 days, and the Worker may ask whether
--     the nonce a cookie-less request carries was superseded. It answers a boolean
--     about a 122-bit random value the caller already holds: no user, no session, no
--     account existence is revealed, and it grants nothing (both answers deny access).

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_student_asset_key(uuid, uuid, uuid, uuid)') IS NULL THEN
        RAISE EXCEPTION 'migration 0003 not found; apply it first';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- F1: superseded session nonces
-- ---------------------------------------------------------------------------
CREATE TABLE app_private.superseded_nonces (
    nonce         uuid PRIMARY KEY,
    superseded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_private.superseded_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.superseded_nonces FROM PUBLIC, anonymous, authenticated, psu_worker;

-- A nonce is superseded when the profile's active session moves to another one
-- (a newer login claimed it). A same-session re-claim keeps its nonce: not recorded.
CREATE FUNCTION app_private.record_superseded_nonce()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO app_private.superseded_nonces (nonce) VALUES (OLD.active_session_nonce)
    ON CONFLICT (nonce) DO NOTHING;
    -- Bounded retention: after 30 days a displaced tab just sees "session ended".
    DELETE FROM app_private.superseded_nonces WHERE superseded_at < now() - interval '30 days';
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.record_superseded_nonce() FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE TRIGGER profiles_record_superseded_nonce
    AFTER UPDATE OF active_session_nonce ON public.profiles
    FOR EACH ROW
    WHEN (OLD.active_session_nonce IS NOT NULL
          AND NEW.active_session_nonce IS DISTINCT FROM OLD.active_session_nonce)
    EXECUTE FUNCTION app_private.record_superseded_nonce();

CREATE FUNCTION app_private.cms_nonce_superseded(p_nonce uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_nonce IS NOT NULL AND EXISTS (SELECT 1 FROM app_private.superseded_nonces n WHERE n.nonce = p_nonce)
$$;

-- ---------------------------------------------------------------------------
-- F3: which published documents may the CURRENT session open?
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_private.cms_student_readable(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, false);
BEGIN
    -- Keep in step with cms_student_asset_key (0003); the SQL tests compare the two.
    RETURN coalesce((
        SELECT jsonb_agg(a.id ORDER BY a.id)
        FROM cms.assets a
        WHERE a.state = 'published' AND a.rights_status = 'cleared' AND a.editorial_approved
          AND (a.access_policy = 'authenticated-free'
               OR (a.access_policy = 'entitled' AND EXISTS (
                       SELECT 1 FROM cms.course_assets l
                       JOIN cms.entitlements e ON e.course_id = l.course_id
                       WHERE l.asset_id = a.id AND e.user_id = actor AND e.revoked_at IS NULL)))
    ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION app_private.cms_nonce_superseded(uuid),
                       app_private.cms_student_readable(uuid, uuid, uuid)
    FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION app_private.cms_nonce_superseded(uuid),
                          app_private.cms_student_readable(uuid, uuid, uuid)
    TO psu_worker;

COMMIT;
