-- Rollback of 0021: the homepage returns to its built-in content (public/index.html) as soon as the public API stops
-- answering overrides. Restores the 0008 body of cms_public_image verbatim, then drops the homepage functions and
-- cms.homepage_slots. The audit target 'homepage' is deliberately KEPT in audit_target_check (audit history is never
-- deleted by a rollback), and images the owner uploaded stay in cms.images and private R2 (no file bytes are lost).
BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.homepage_slots') IS NULL THEN
        RAISE EXCEPTION '0021 is not applied here; nothing to roll back';
    END IF;
    IF to_regprocedure('app_private.cms_valid_hero_text(jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION '0022 is applied; roll it back first (0021 would drop the banner text)';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.cms_public_image(p_image uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('storageKey', i.storage_key, 'contentType', i.content_type)
    FROM cms.images i
    WHERE i.id = p_image
      AND EXISTS (SELECT 1 FROM cms.courses c WHERE c.thumbnail_image_id = i.id AND c.status = 'published')
$$;

DROP FUNCTION app_private.cms_public_homepage();
DROP FUNCTION app_private.cms_set_homepage_image(uuid, uuid, uuid, text, bigint, jsonb);
DROP FUNCTION app_private.cms_update_homepage(uuid, uuid, uuid, text, bigint, jsonb);
DROP FUNCTION app_private.cms_homepage_list(uuid, uuid, uuid);
DROP FUNCTION app_private.cms_lock_homepage(text, bigint);
DROP FUNCTION app_private.cms_homepage_json(cms.homepage_slots);
DROP TABLE cms.homepage_slots;

COMMIT;
