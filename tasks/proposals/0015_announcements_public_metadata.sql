-- DRAFT — NOT APPLIED, NOT IN db/migrations/. Proposed migration 0015 for RC6 (client request 2026-10-08,
-- proposed DECISIONS D36). Additive only: one new table, nullable columns, new functions, and CREATE OR REPLACE of
-- existing public/owner functions that only ADD output keys / accept extra optional input keys.
-- Conventions follow 0008/0009: cms.* tables have RLS with no policies (functions only); SECURITY DEFINER functions in
-- app_private with pinned search_path; owner writes via app_private.cms_actor(p_user, p_session, p_nonce, true),
-- optimistic version locks (PSU09), cms_audit rows; EXECUTE revoked from PUBLIC/anonymous/authenticated/psu_worker,
-- then granted to psu_worker only where the Worker calls it.

BEGIN;

-- 1. Announcements ---------------------------------------------------------------------------------------------
CREATE TABLE cms.announcements (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title         text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
    kind          text NOT NULL CHECK (kind IN ('exam_update', 'course', 'mock_test', 'result', 'important', 'general')),
    short_message text NOT NULL CHECK (length(trim(short_message)) BETWEEN 1 AND 280),
    -- Optional link: a site path (/courses/…) or an absolute https URL. No javascript:, data:, http:.
    link_url      text CHECK (link_url IS NULL OR link_url ~ '^(/[A-Za-z0-9._~/?#&=%+-]*|https://[^\s<>"]{1,500})$'),
    priority      integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
    starts_at     timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz,
    status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    version       bigint NOT NULL DEFAULT 1,
    created_by    uuid NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    published_at  timestamptz,
    first_published_at timestamptz,
    CONSTRAINT announcement_window CHECK (expires_at IS NULL OR expires_at > starts_at)
);
CREATE INDEX announcements_active ON cms.announcements (status, priority DESC, starts_at DESC);
ALTER TABLE cms.announcements ENABLE ROW LEVEL SECURITY;   -- no policies: reachable only through the functions below
REVOKE ALL ON cms.announcements FROM PUBLIC, anonymous, authenticated, psu_worker;

-- Owner functions (bodies follow cms_create_blog / cms_lock_blog / cms_update_blog / cms_set_blog_status /
-- cms_delete_blog exactly; written in full in the real migration):
--   app_private.cms_announcement_list(p_user, p_session, p_nonce)                       -> jsonb (all, newest first)
--   app_private.cms_create_announcement(p_user, p_session, p_nonce, p jsonb)            -> jsonb (status draft)
--   app_private.cms_lock_announcement(p_id, p_version)                                  -> row FOR UPDATE, PSU04/PSU09
--   app_private.cms_update_announcement(p_user, p_session, p_nonce, p_id, p_version, p) -> jsonb (version + 1)
--   app_private.cms_set_announcement_status(p_user, p_session, p_nonce, p_id, p_version, p_status) -> publish/unpublish
--   app_private.cms_delete_announcement(p_user, p_session, p_nonce, p_id, p_version)    -> only if never published
-- Every write: cms_actor(..., true) first, then cms_audit(actor, '<action>', 'announcement', id, details).

-- Public: the currently active published announcements (display fields only; no ids of drafts, no actor).
CREATE FUNCTION app_private.cms_public_announcements()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', a.id, 'title', a.title, 'kind', a.kind, 'shortMessage', a.short_message,
               'linkUrl', a.link_url, 'priority', a.priority, 'startsAt', a.starts_at, 'expiresAt', a.expires_at)
           ORDER BY a.priority DESC, a.starts_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM cms.announcements
           WHERE status = 'published' AND starts_at <= now() AND (expires_at IS NULL OR now() < expires_at)
           ORDER BY priority DESC, starts_at DESC
           LIMIT 5) a
$$;

-- 2. Optional, owner-entered metadata (NULL = not configured = not shown) --------------------------------------
ALTER TABLE cms.blog_posts       ADD COLUMN category text
    CHECK (category IS NULL OR length(trim(category)) BETWEEN 1 AND 40);
ALTER TABLE cms.price_plans      ADD COLUMN original_price_paise integer
    CHECK (original_price_paise IS NULL OR original_price_paise > price_paise);
ALTER TABLE cms.mock_price_plans ADD COLUMN original_price_paise integer
    CHECK (original_price_paise IS NULL OR original_price_paise > price_paise);
ALTER TABLE cms.mock_tests       ADD COLUMN exam_pattern text CHECK (exam_pattern IS NULL OR length(exam_pattern) <= 4000),
                                 ADD COLUMN highlights   text CHECK (highlights   IS NULL OR length(highlights)   <= 2000);

-- 3. CREATE OR REPLACE (added keys only; existing keys/semantics unchanged) -------------------------------------
--   app_private.cms_public_catalog():
--       course.counts += studyPdfs (published STUDY_PDF in the course's chapters), practiceQuestions (published
--       practice questions in those chapters), mocks (published mocks linked via cms.course_mocks);
--       chapter += practiceQuestions; plan += originalPricePaise.
--   app_private.cms_public_mocks(): mock += examPattern, highlights; plan += originalPricePaise.
--   app_private.cms_public_blog_list(), app_private.cms_public_blog_post(): += category.
--   Owner json/update functions (cms_blog_json, cms_create_blog, cms_update_blog, cms_plan json/create/update,
--   cms_mock_plan_json, cms_create_mock_plan, cms_update_mock_plan, cms_admin_mock_json, cms_create_mock,
--   cms_update_mock): accept/return the new optional keys.

-- 4. Grants ------------------------------------------------------------------------------------------------------
-- REVOKE ALL ... FROM PUBLIC, anonymous, authenticated, psu_worker on every new function;
-- GRANT EXECUTE to psu_worker on: cms_public_announcements(), cms_announcement_list, cms_create_announcement,
-- cms_update_announcement, cms_set_announcement_status, cms_delete_announcement (lock helper not granted).

COMMIT;

-- Rollback (db/rollback/0015_announcements_public_metadata.down.sql): restore the 0008/0009 function bodies, drop the
-- new functions, DROP COLUMN the five nullable columns, DROP TABLE cms.announcements. Safe while unused; once
-- announcements exist, roll forward instead (DEPLOYMENT.md §10.2).
