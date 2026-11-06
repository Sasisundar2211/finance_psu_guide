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
    EXECUTE (SELECT def FROM app_private.d62_saved WHERE kind = 'function' AND name = 'cms_actor');
    FOR r IN SELECT tbl, name, def FROM app_private.d62_saved WHERE kind = 'fk' LOOP
        EXECUTE format('DROP TRIGGER %I ON %s', 'd62_principal_' || r.name, r.tbl);
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.name);
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.name, r.def);
    END LOOP;
END;
$$;

DROP FUNCTION app_private.a0_sign_in(text, text, text, boolean, bytea);
DROP FUNCTION app_private.a0_session(bytea);
DROP FUNCTION app_private.a0_sign_out(bytea);
DROP TABLE app_private.ext_session;
DROP TABLE app_private.identity_link;
DROP FUNCTION app_private.principal_autofill();
DROP TABLE app_private.d62_saved;
DROP TABLE public.principal;

COMMIT;
