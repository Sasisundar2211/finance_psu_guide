-- Rollback of 0017 (owner analytics, reviews, feedback, optional demographics). Removes only what 0017 added.
-- WARNING: deletes reviews, feedback, analytics counters/session-days/active marks and the optional demographic
-- answers. Run only with the guarded production procedure (backup first) and an explicit decision.
BEGIN;

DROP FUNCTION IF EXISTS
    public.my_demographics(), public.set_my_demographics(text, text, text), public.submit_review(uuid, integer, text),
    public.my_review(uuid), public.submit_feedback(text, text),
    app_private.my_demographics(), app_private.set_my_demographics(text, text, text),
    app_private.submit_review(uuid, integer, text), app_private.my_review(uuid), app_private.submit_feedback(text, text),
    app_private.cms_analytics_ingest(jsonb), app_private.cms_analytics_mark_active(uuid, uuid, uuid),
    app_private.cms_public_reviews(uuid), app_private.cms_set_review_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_set_feedback_status(uuid, uuid, uuid, uuid, bigint, text),
    app_private.cms_owner_analytics(uuid, uuid, uuid, date, date), app_private.analytics_buckets(jsonb),
    app_private.review_json(cms.reviews), app_private.review_eligible(uuid, uuid), app_private.analytics_prune(date),
    app_private.ist_day(timestamptz), app_private.analytics_today();

DROP TABLE IF EXISTS cms.analytics_budget, cms.analytics_active_users, cms.analytics_sessions, cms.analytics_daily,
                     cms.feedback, cms.reviews;

DROP INDEX IF EXISTS cms.mock_attempts_by_started, cms.mock_attempts_by_submitted, cms.orders_by_created;

DELETE FROM cms.audit WHERE target IN ('review', 'feedback');
ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog', 'order', 'announcement'));

ALTER TABLE public.profiles DROP COLUMN IF EXISTS age_bracket, DROP COLUMN IF EXISTS employment_status,
                            DROP COLUMN IF EXISTS exam_interest, DROP COLUMN IF EXISTS demographics_updated_at;

COMMIT;
