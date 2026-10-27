-- Removes everything fixture.sql created. ISOLATED TEST BRANCH ONLY.
DROP FUNCTION IF EXISTS public.feas_admin_order_count();
DROP TABLE IF EXISTS public.feas_content, public.feas_previous_papers, public.feas_admins;
DROP FUNCTION IF EXISTS public.feas_save_answer(bigint, integer, text);
DROP FUNCTION IF EXISTS public.feas_ping();
DROP FUNCTION IF EXISTS public.feas_claim_session();
DROP TABLE IF EXISTS public.feas_attempt_answers, public.feas_attempts, public.feas_answer_key,
    public.feas_payment_anomalies, public.feas_entitlements, public.feas_orders,
    public.feas_notes, public.feas_profiles;
DROP SCHEMA IF EXISTS feas_private CASCADE;
NOTIFY pgrst, 'reload schema';
