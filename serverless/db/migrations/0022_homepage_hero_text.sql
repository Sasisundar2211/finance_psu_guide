-- 0022 — Owner-editable hero text (DECISIONS.md D51; owner directive 2026-10-31).
--
-- ADDITIVE ONLY. The hero is now real HTML, so its words live in the page instead of the artwork. cms.homepage_slots
-- gains hero_text: only what the owner changed, keyed by a fixed list of places; NULL or an absent key = the shipped
-- wording in public/index.html. hero_image_only from 0021 stays: title, subtitle and availability still belong to the
-- cards, and the five fixed slots are unchanged. Only the hero slot can carry hero_text.
-- Rollback: db/rollback/0022_homepage_hero_text.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.homepage_slots') IS NULL THEN
        RAISE EXCEPTION '0022 requires 0021 (cms.homepage_slots)';
    END IF;
END;
$$;

CREATE FUNCTION app_private.cms_valid_hero_text(t jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_typeof(t) = 'object' AND t <> '{}'::jsonb AND NOT EXISTS (
        SELECT 1 FROM jsonb_each(t) e
        WHERE e.key NOT IN ('line1', 'line2', 'tag1', 'tag2', 'tag3', 'feature1', 'feature2', 'feature3', 'feature4')
           OR jsonb_typeof(e.value) <> 'string'
           OR length(trim(e.value #>> '{}')) NOT BETWEEN 1 AND 40)
$$;

ALTER TABLE cms.homepage_slots
    ADD COLUMN hero_text jsonb,
    ADD CONSTRAINT hero_text_on_hero_only CHECK (hero_text IS NULL OR slot = 'hero'),
    ADD CONSTRAINT hero_text_valid CHECK (hero_text IS NULL OR app_private.cms_valid_hero_text(hero_text));

CREATE OR REPLACE FUNCTION app_private.cms_homepage_json(h cms.homepage_slots)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slot', h.slot, 'title', h.title, 'subtitle', h.subtitle,
        'availability', h.availability, 'imageId', h.image_id, 'imageAlt', h.image_alt, 'heroText', h.hero_text,
        'version', h.version, 'updatedAt', h.updated_at)
$$;

-- As 0021, plus the heroText key: an object replaces the hero's text, null restores the shipped wording.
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
           hero_text = CASE WHEN p ? 'heroText' THEN nullif(p -> 'heroText', 'null'::jsonb) ELSE hero_text END,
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
               'imageId', h.image_id, 'imageAlt', h.image_alt, 'heroText', h.hero_text))), '{}'::jsonb)
    FROM cms.homepage_slots h
    WHERE coalesce(h.title, h.subtitle, h.availability, h.image_alt) IS NOT NULL OR h.image_id IS NOT NULL
       OR h.hero_text IS NOT NULL
$$;

REVOKE ALL ON FUNCTION app_private.cms_valid_hero_text(jsonb) FROM PUBLIC, anonymous, authenticated, psu_worker;

COMMIT;
