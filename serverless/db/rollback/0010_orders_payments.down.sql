-- Rollback of 0010_orders_payments.sql (Razorpay orders, verified-webhook grant).
--
-- Only for a fresh apply: it REFUSES once any order, payment anomaly, order-linked entitlement or
-- 'order' audit row exists — payment records are never discarded. 0010 changed no earlier function
-- body; it added order_id to both entitlement tables and widened cms.audit's targets (restored here).

BEGIN;

DO $$
BEGIN
    IF to_regclass('cms.orders') IS NULL THEN
        RAISE EXCEPTION '0010 is not applied here; nothing to roll back';
    END IF;
    IF EXISTS (SELECT 1 FROM cms.orders) OR EXISTS (SELECT 1 FROM cms.payment_anomalies)
       OR EXISTS (SELECT 1 FROM cms.entitlements WHERE order_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM cms.mock_entitlements WHERE order_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM cms.audit WHERE target = 'order') THEN
        RAISE EXCEPTION 'refusing: 0010 data exists; this rollback is only for a fresh apply';
    END IF;
END $$;

DROP FUNCTION public.my_order(uuid), app_private.my_order(uuid),
    app_private.cms_payment_captured(text, text, bigint, text), app_private.cms_grant_payment(cms.orders),
    app_private.cms_fail_order(uuid, uuid, uuid, uuid), app_private.cms_attach_razorpay_order(uuid, uuid, uuid, uuid, text),
    app_private.cms_lock_own_order(uuid, uuid), app_private.cms_create_order(uuid, uuid, uuid, text, uuid),
    app_private.cms_order_json(cms.orders);

ALTER TABLE cms.entitlements DROP COLUMN order_id;
ALTER TABLE cms.mock_entitlements DROP COLUMN order_id;
DROP TABLE cms.payment_anomalies;
DROP TRIGGER orders_immutable ON cms.orders;
DROP TABLE cms.orders;
DROP FUNCTION app_private.cms_orders_immutable();

ALTER TABLE cms.audit DROP CONSTRAINT audit_target_check;
ALTER TABLE cms.audit ADD CONSTRAINT audit_target_check CHECK (target IN (
    'course', 'subject', 'chapter', 'asset', 'plan', 'entitlement', 'image',
    'practice', 'mock', 'mock_question', 'mock_plan', 'mock_entitlement', 'blog'));

COMMIT;
