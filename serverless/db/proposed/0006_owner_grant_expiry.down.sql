-- Rollback of the PROPOSED 0006 (owner grant expiry). Restores the 0003 cms_actor body and schema.
-- Refuses while temporary grants exist (after rollback they would become permanent): prune or revoke first.
-- Audit rows with target 'owner' are kept; the widened CHECK therefore stays only if such rows exist.

BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_prune_expired_owners()') IS NULL THEN
        RAISE EXCEPTION '0006 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.owners WHERE expires_at IS NOT NULL) THEN
        RAISE EXCEPTION 'temporary owner grants exist; revoke them first (they would become permanent)';
    END IF;
END $$;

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
    IF p_owner AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = p_user) THEN
        RAISE EXCEPTION 'owner_required' USING ERRCODE = '42501';
    END IF;
    RETURN p_user;
END;
$$;

DROP FUNCTION app_private.cms_prune_expired_owners();
ALTER TABLE cms.owners DROP CONSTRAINT owners_expiry_after_grant;
ALTER TABLE cms.owners DROP COLUMN expires_at;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM cms.audit WHERE target = 'owner') THEN
        ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
        ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check
            CHECK (target IN ('course', 'subject', 'chapter', 'asset'));
    END IF;
END $$;

COMMIT;
