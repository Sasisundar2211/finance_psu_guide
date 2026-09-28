-- 0006 — PROPOSED, NOT APPLIED ANYWHERE (N6: tasks/reviews/owner-grant-expiry-proposal.md).
-- Lives in db/proposed/ so neon_dev.py `migrate` cannot pick it up.
--
-- Temporary owner grants expire by themselves:
--   1. cms.owners.expires_at: NULL = standing owner (the client, after an explicit decision);
--      a timestamp = temporary grant (development tests).
--   2. app_private.cms_actor() — the single owner check used by every CMS owner function — ignores
--      expired rows. An expired grant stops working at the expiry instant, with no job, script or
--      person involved (fail closed).
--   3. app_private.cms_prune_expired_owners(): deletes expired rows and writes an audit row per
--      removal (hygiene; called by neon_dev.py on every run). Not granted to any API/Worker role.
-- cms_actor is replaced with the 0003 body plus one condition; CREATE OR REPLACE keeps its grants.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_actor(uuid, uuid, uuid, boolean)') IS NULL THEN
        RAISE EXCEPTION 'migration 0003 not found; apply it first';
    END IF;
END $$;

ALTER TABLE cms.owners ADD COLUMN expires_at timestamptz;
ALTER TABLE cms.owners ADD CONSTRAINT owners_expiry_after_grant CHECK (expires_at IS NULL OR expires_at > granted_at);

-- Audit rows for grant expiry (target 'owner'; the actor is the removed user, details say why).
ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check
    CHECK (target IN ('course', 'subject', 'chapter', 'asset', 'owner'));

CREATE OR REPLACE FUNCTION app_private.cms_actor(p_user uuid, p_session uuid, p_nonce uuid, p_owner boolean)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_user IS NULL OR p_session IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM neon_auth.session s
     WHERE s.id = p_session AND s."userId" = p_user AND s."expiresAt" > now();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    PERFORM 1 FROM public.profiles p
     WHERE p.user_id = p_user AND p.active_session_id = p_session
       AND p.active_session_nonce IS NOT NULL AND p.active_session_nonce = p_nonce;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'session_conflict' USING ERRCODE = 'PSU01';
    END IF;
    IF p_owner AND NOT EXISTS (SELECT 1 FROM cms.owners o
                               WHERE o.user_id = p_user
                                 AND (o.expires_at IS NULL OR o.expires_at > now())) THEN
        RAISE EXCEPTION 'owner_required' USING ERRCODE = '42501';
    END IF;
    RETURN p_user;
END;
$$;

CREATE FUNCTION app_private.cms_prune_expired_owners()
RETURNS integer
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH gone AS (
        DELETE FROM cms.owners WHERE expires_at IS NOT NULL AND expires_at <= now()
        RETURNING user_id, granted_by, granted_at, expires_at
    ), logged AS (
        INSERT INTO cms.audit (actor, action, target, target_id, details)
        SELECT user_id, 'owner_grant_expired', 'owner', user_id,
               jsonb_build_object('granted_by', granted_by, 'granted_at', granted_at, 'expires_at', expires_at)
        FROM gone
        RETURNING 1
    )
    SELECT count(*)::integer FROM logged
$$;
REVOKE ALL ON FUNCTION app_private.cms_prune_expired_owners() FROM PUBLIC, anonymous, authenticated, psu_worker;

COMMIT;
