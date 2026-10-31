-- Rollback of 0022: the hero returns to its shipped wording as soon as the public API stops answering heroText. Restores
-- the 0021 function bodies verbatim, then drops the column. The audit rows of earlier text edits are kept (cms.audit).
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_valid_hero_text(jsonb)') IS NULL THEN
        RAISE EXCEPTION '0022 is not applied here; nothing to roll back';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.cms_homepage_json(h cms.homepage_slots)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slot', h.slot, 'title', h.title, 'subtitle', h.subtitle,
        'availability', h.availability, 'imageId', h.image_id, 'imageAlt', h.image_alt,
        'version', h.version, 'updatedAt', h.updated_at)
$$;

CREATE OR REPLACE FUNCTION app_private.cms_update_homepage(p_user uuid, p_session uuid, p_nonce uuid,
                                                           p_slot text, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    h cms.homepage_slots := app_private.cms_lock_homepage(p_slot, p_version);
    before jsonb := app_private.cms_homepage_json(h);
BEGIN
    IF p ? 'image' AND jsonb_typeof(p -> 'image') <> 'null' THEN
        RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = 'PSU09';   -- images are set by cms_set_homepage_image only
    END IF;
    UPDATE cms.homepage_slots
       SET title = CASE WHEN p ? 'title' THEN nullif(trim(coalesce(p ->> 'title', '')), '') ELSE title END,
           subtitle = CASE WHEN p ? 'subtitle' THEN nullif(trim(coalesce(p ->> 'subtitle', '')), '') ELSE subtitle END,
           availability = CASE WHEN p ? 'availability' THEN p ->> 'availability' ELSE availability END,
           image_id = CASE WHEN p ? 'image' THEN NULL ELSE image_id END,
           image_alt = CASE WHEN p ? 'image' THEN NULL
                            WHEN p ? 'imageAlt' THEN nullif(trim(coalesce(p ->> 'imageAlt', '')), '')
                            ELSE image_alt END,
           version = version + 1, updated_by = actor, updated_at = now()
     WHERE slot = p_slot
    RETURNING * INTO h;
    PERFORM app_private.cms_audit(actor, CASE WHEN p ? 'image' THEN 'image:default' ELSE 'edit' END, 'homepage', h.id,
                                  jsonb_build_object('slot', h.slot, 'before', before, 'after', app_private.cms_homepage_json(h)));
    RETURN app_private.cms_homepage_json(h);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.cms_public_homepage()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_object_agg(h.slot, jsonb_strip_nulls(jsonb_build_object(
               'title', h.title, 'subtitle', h.subtitle, 'availability', h.availability,
               'imageId', h.image_id, 'imageAlt', h.image_alt))), '{}'::jsonb)
    FROM cms.homepage_slots h
    WHERE coalesce(h.title, h.subtitle, h.availability, h.image_alt) IS NOT NULL OR h.image_id IS NOT NULL
$$;

ALTER TABLE cms.homepage_slots
    DROP CONSTRAINT hero_text_valid,
    DROP CONSTRAINT hero_text_on_hero_only,
    DROP COLUMN hero_text;
DROP FUNCTION app_private.cms_valid_hero_text(jsonb);

-- Ledger: lets the release tool see 0022 as pending and re-apply it later (same file, same digest).
DO $$
BEGIN
    IF to_regclass('psu_meta.applied_migrations') IS NOT NULL THEN
        DELETE FROM psu_meta.applied_migrations WHERE name = '0022_homepage_hero_text.sql';
    END IF;
END $$;

COMMIT;
