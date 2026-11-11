-- Rollback of PROPOSED 0026. Refused while any principal has no Neon Auth user (a phone-only student would lose the
-- account its data hangs on); otherwise restores every saved foreign key and cms_actor exactly, and drops the rest.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.principal p WHERE NOT EXISTS (SELECT 1 FROM neon_auth."user" u WHERE u.id = p.id)) THEN
        RAISE EXCEPTION '0026 rollback refused: some principals have no Neon Auth user (Auth0-only students exist)';
    END IF;
END;
$$;

DO $$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT def FROM app_private.d62_saved WHERE kind = 'function' LOOP
        EXECUTE r.def;   -- cms_actor and every function the D62 build replaced (CREATE OR REPLACE, same signature)
    END LOOP;
    FOR r IN SELECT tbl, name, def FROM app_private.d62_saved WHERE kind = 'fk' LOOP
        EXECUTE format('DROP TRIGGER %I ON %s', 'd62_principal_' || r.name, r.tbl);
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.name);
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.name, r.def);
    END LOOP;
END;
$$;

DROP FUNCTION app_private.cms_student_suspend(uuid, uuid, uuid, uuid, text);
DROP FUNCTION app_private.cms_student_unsuspend(uuid, uuid, uuid, uuid, text);
DROP FUNCTION app_private.cms_student_unlink_phone(uuid, uuid, uuid, uuid, text);
DROP FUNCTION public.request_account_deletion(text);
DROP FUNCTION app_private.request_account_deletion(text);
DROP FUNCTION public.my_identity();
DROP FUNCTION app_private.my_identity();
DROP FUNCTION app_private.d62_check_target(uuid, text);
DROP FUNCTION app_private.d62_lock_out(uuid, text, text, uuid);
DROP FUNCTION app_private.d62_students();
DROP TABLE app_private.suspension;
DROP FUNCTION app_private.a0_sign_in(text, text, bytea);
DROP FUNCTION app_private.a0_session(bytea);
DROP FUNCTION app_private.a0_sign_out(bytea);
DROP TABLE app_private.ext_session;
DROP TABLE app_private.identity_link;
DROP FUNCTION app_private.principal_autofill();
DROP TABLE app_private.d62_saved;
DROP TABLE public.principal;

COMMIT;
