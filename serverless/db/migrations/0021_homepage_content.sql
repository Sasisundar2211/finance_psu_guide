-- 0021 — Owner-managed homepage hero image and the four module cards (DECISIONS.md D48; client decision 2026-10-22).
--
-- ADDITIVE ONLY. Nothing existing is renamed, removed or rewritten, except:
--   * cms.audit target list gains 'homepage';
--   * app_private.cms_public_image also serves an image that a homepage slot currently uses (previously: only a
--     published course's thumbnail). CREATE OR REPLACE keeps its grants.
-- cms.homepage_slots: exactly five fixed rows, seeded here; never created or deleted by the owner (Read / Update /
--   restore-default only). NULL in any column = the built-in default in public/index.html, so an untouched table
--   renders today's homepage unchanged. The hero slot carries an image only; the cards carry title, short text,
--   Coming Soon / Available and artwork. Links are fixed per card in the page (D42/D43 targets), never owner-entered.
--   RLS on, no policies: reachable only through the functions below (owner: cms_actor + current session nonce,
--   optimistic version lock PSU09, cms_audit row per change).
-- Images: the Worker validates the bytes (signature, type, ≤ 2 MB) and stores them in private R2 under
--   <env>/images/<uuid>.<ext> before cms_set_homepage_image records the row (same path as course thumbnails, 0008).
--   Superseded images stay in cms.images (no hard delete, so a change can be traced in the audit trail).
-- Independent of 0020 (D46): neither touches the other's objects. Rollback: db/rollback/0021_homepage_content.down.sql.
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('app_private.cms_student_detail(uuid, uuid, uuid, uuid)') IS NULL
       OR to_regclass('cms.images') IS NULL THEN
        RAISE EXCEPTION '0021 requires 0019 (latest audit targets) and 0008 (cms.images)';
    END IF;
END;
$$;

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement',
    'review', 'feedback', 'student', 'homepage'));

CREATE TABLE cms.homepage_slots (
    slot         text PRIMARY KEY
                 CHECK (slot IN ('hero', 'previous-papers', 'study-material', 'model-question-sets', 'mock-tests')),
    id           uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),   -- audit target id
    sort_order   integer NOT NULL,
    title        text CHECK (title IS NULL OR length(trim(title)) BETWEEN 1 AND 60),
    subtitle     text CHECK (subtitle IS NULL OR length(trim(subtitle)) BETWEEN 1 AND 200),
    availability text CHECK (availability IS NULL OR availability IN ('coming-soon', 'available')),
    image_id     uuid REFERENCES cms.images (id) ON DELETE RESTRICT,
    image_alt    text CHECK (image_alt IS NULL OR length(trim(image_alt)) BETWEEN 1 AND 250),
    version      bigint NOT NULL DEFAULT 1,
    updated_by   uuid,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    -- The hero is an image only: its text is part of the artwork and the page heading.
    CONSTRAINT hero_image_only CHECK (slot <> 'hero' OR (title IS NULL AND subtitle IS NULL AND availability IS NULL)),
    -- An owner image always has its own description; the default artwork keeps the page's own.
    CONSTRAINT image_has_alt CHECK ((image_id IS NULL) = (image_alt IS NULL))
);
INSERT INTO cms.homepage_slots (slot, sort_order) VALUES
    ('hero', 0), ('previous-papers', 1), ('study-material', 2), ('model-question-sets', 3), ('mock-tests', 4);

ALTER TABLE cms.homepage_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cms.homepage_slots FROM PUBLIC, anonymous, authenticated, psu_worker;

CREATE FUNCTION app_private.cms_homepage_json(h cms.homepage_slots)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('slot', h.slot, 'title', h.title, 'subtitle', h.subtitle,
        'availability', h.availability, 'imageId', h.image_id, 'imageAlt', h.image_alt,
        'version', h.version, 'updatedAt', h.updated_at)
$$;

CREATE FUNCTION app_private.cms_lock_homepage(p_slot text, p_version bigint)
RETURNS cms.homepage_slots
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE h cms.homepage_slots;
BEGIN
    SELECT * INTO h FROM cms.homepage_slots WHERE slot = p_slot FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'PSU04';
    END IF;
    IF p_version IS NULL OR h.version <> p_version THEN
        RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'PSU09';
    END IF;
    RETURN h;
END;
$$;

CREATE FUNCTION app_private.cms_homepage_list(p_user uuid, p_session uuid, p_nonce uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM app_private.cms_actor(p_user, p_session, p_nonce, true);
    RETURN coalesce((SELECT jsonb_agg(app_private.cms_homepage_json(h) ORDER BY h.sort_order)
                     FROM cms.homepage_slots h), '[]'::jsonb);
END;
$$;

-- Text / availability edits and "restore default artwork" ({"image": null}). A key present with null = default.
CREATE FUNCTION app_private.cms_update_homepage(p_user uuid, p_session uuid, p_nonce uuid,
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

CREATE FUNCTION app_private.cms_set_homepage_image(p_user uuid, p_session uuid, p_nonce uuid,
                                                  p_slot text, p_version bigint, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    actor uuid := app_private.cms_actor(p_user, p_session, p_nonce, true);
    h cms.homepage_slots := app_private.cms_lock_homepage(p_slot, p_version);
    img uuid := (p ->> 'imageId')::uuid;
    previous uuid := h.image_id;
BEGIN
    INSERT INTO cms.images (id, storage_key, content_type, byte_size, uploaded_by)
    VALUES (img, p ->> 'storageKey', p ->> 'contentType', (p ->> 'byteSize')::bigint, actor);
    UPDATE cms.homepage_slots
       SET image_id = img, image_alt = nullif(trim(coalesce(p ->> 'imageAlt', '')), ''),
           version = version + 1, updated_by = actor, updated_at = now()
     WHERE slot = p_slot
    RETURNING * INTO h;
    PERFORM app_private.cms_audit(actor, 'image', 'homepage', h.id,
                                  jsonb_build_object('slot', h.slot, 'image', img, 'previous', previous));
    RETURN app_private.cms_homepage_json(h);
END;
$$;

-- Public: only what the owner changed, keyed by slot ({} = the static homepage exactly as shipped).
CREATE FUNCTION app_private.cms_public_homepage()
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

CREATE OR REPLACE FUNCTION app_private.cms_public_image(p_image uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('storageKey', i.storage_key, 'contentType', i.content_type)
    FROM cms.images i
    WHERE i.id = p_image
      AND (EXISTS (SELECT 1 FROM cms.courses c WHERE c.thumbnail_image_id = i.id AND c.status = 'published')
           OR EXISTS (SELECT 1 FROM cms.homepage_slots h WHERE h.image_id = i.id))
$$;

REVOKE ALL ON FUNCTION
    app_private.cms_homepage_json(cms.homepage_slots),
    app_private.cms_lock_homepage(text, bigint),
    app_private.cms_homepage_list(uuid, uuid, uuid),
    app_private.cms_update_homepage(uuid, uuid, uuid, text, bigint, jsonb),
    app_private.cms_set_homepage_image(uuid, uuid, uuid, text, bigint, jsonb),
    app_private.cms_public_homepage()
FROM PUBLIC, anonymous, authenticated, psu_worker;
GRANT EXECUTE ON FUNCTION
    app_private.cms_homepage_list(uuid, uuid, uuid),
    app_private.cms_update_homepage(uuid, uuid, uuid, text, bigint, jsonb),
    app_private.cms_set_homepage_image(uuid, uuid, uuid, text, bigint, jsonb),
    app_private.cms_public_homepage()
TO psu_worker;

COMMIT;
