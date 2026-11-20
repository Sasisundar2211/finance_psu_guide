"""Offline tests for neon_prod.py (9I production migration tool). No network, no database: the Neon API and the
database session are fakes that record every statement, so each refusal can be proven to write NOTHING."""
import hashlib
import io
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import neon_prod

EP, PROJ = "ep-prod-777", "proj-prod"
URL = f"postgresql://neondb_owner:x@{EP}.c-4.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"
AUTH = f"https://{EP}.neonauth.c-4.ap-southeast-1.aws.neon.tech/neondb/auth"
ENV = {"NEON_API_KEY": "k", "NEON_PROJECT_ID": PROJ, "NEON_MIGRATION_DATABASE_URL": URL, "NEON_AUTH_BASE_URL": AUTH,
       "PRODUCTION_PROJECT_ID": PROJ, "PRODUCTION_ENDPOINT_ID": EP, "PRODUCTION_BRANCH_NAME": "production"}
DEV = {"NEON_PROJECT_ID": "proj-dev", "NEON_MIGRATION_DATABASE_URL":
       "postgresql://u:x@ep-twilight-voice-b3jjivst.c-4.ap-southeast-1.aws.neon.tech/neondb"}


def api_for(project=PROJ, branch=None, endpoint_type="read_write"):
    branch = {"id": "br-p", "name": "production", "default": True, **(branch or {})}
    calls = []

    def api(env, path, method="GET", body=None):
        calls.append((method, path))
        if "/endpoints/" in path:
            return {"endpoint": {"id": EP, "project_id": project, "branch_id": "br-p", "type": endpoint_type}}
        if "/data-api/" in path:
            return {}
        return {"branch": branch}
    api.calls = calls
    return api


class FakeDb:
    """Records statements. Reads: the ledger returns `ledger`; to_regclass says whether it exists.
    `ledger_exists=False` models a pristine database: the ledger appears only once its CREATE TABLE runs, and an
    INSERT before that fails as on Neon. `migrated=True` models 0001's objects being present (schema/role/table)."""

    def __init__(self, ledger, ledger_exists=True, migrated=False):
        self.ledger, self.sql = dict(ledger), []
        self.ledger_exists, self.migrated = ledger_exists, migrated

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, q, params=None):
        self.sql.append(q.strip().split("\n")[0][:60])
        r = mock.Mock()
        if q.startswith("SELECT to_regclass"):
            r.fetchone.return_value = ("psu_meta.applied_migrations" if self.ledger_exists else None,)
        elif q.startswith("SELECT EXISTS"):
            r.fetchone.return_value = (self.migrated,)
        elif q.startswith("SELECT name, sha256"):
            r.fetchall.return_value = sorted(self.ledger.items())
        elif q.startswith("CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations"):
            self.ledger_exists = True
        elif q.startswith("INSERT INTO psu_meta.applied_migrations"):
            if not self.ledger_exists:
                raise RuntimeError('relation "psu_meta.applied_migrations" does not exist')
            self.ledger[params[0]] = params[1]
        return r

    def writes(self):
        return [s for s in self.sql if not s.startswith(("SELECT", "SET SESSION CHARACTERISTICS"))]


def migrations(tmp, n=3):
    d = Path(tmp) / "migrations"
    d.mkdir()
    for i in range(1, n + 1):
        (d / f"000{i}_m{i}.sql").write_text(f"BEGIN; SELECT {i}; COMMIT;\n", encoding="utf-8")
    return d


def digest(p):
    return hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.mig = migrations(self.tmp)
        self.files = sorted(self.mig.glob("*.sql"))
        self.dump = Path(self.tmp) / "prod.dump.enc"
        self.dump.write_bytes(b"encrypted-bytes")
        self.manifest = Path(self.tmp) / "manifest.json"
        self.write_manifest()
        self.p = [mock.patch.object(neon_prod, "MIGRATIONS", self.mig),
                  mock.patch.object(neon_prod, "dev_identity", lambda: ("proj-dev", "ep-twilight-voice-b3jjivst")),
                  mock.patch.object(neon_prod, "REPO", Path(self.tmp).resolve() / "repo")]  # the guard resolves paths (macOS /var -> /private/var)
        for x in self.p:
            x.start()
        self.addCleanup(lambda: [x.stop() for x in self.p])

    def write_manifest(self, **over):
        m = {"project_id": PROJ, "endpoint_id": EP, "file": str(self.dump),
             "encrypted_sha256": hashlib.sha256(self.dump.read_bytes()).hexdigest(),
             "created_at": int(time.time()), "restore_verified": True, **over}
        self.manifest.write_text(json.dumps(m), encoding="utf-8")

    def run_tool(self, argv, env=ENV, api=None, db=None, answer=None):
        self.why = ""
        api = api or api_for()
        db = db if db is not None else FakeDb({})
        with mock.patch.object(neon_prod, "load_env", lambda: dict(env)), \
             mock.patch.object(neon_prod, "neon_api", api), \
             mock.patch.object(neon_prod, "connect", lambda env: db), \
             mock.patch("builtins.input", lambda prompt="": answer if answer is not None else ""), \
             mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            try:
                code = neon_prod.main(argv)
            except SystemExit as e:
                code = e.code if isinstance(e.code, int) else 1
                self.why = str(e.code)
        return code, out.getvalue(), db, api


class Refusals(Base):
    def assert_refused_no_writes(self, argv, why=None, **kw):
        code, out, db, api = self.run_tool(argv, **kw)
        self.assertNotEqual(code, 0, out)
        if why:
            self.assertIn(why, self.why)
        self.assertEqual(db.writes(), [], "a refused run must not write to the database")
        self.assertFalse([c for c in api.calls if c[0] != "GET"], "a refused run must not change Neon settings")
        return out

    def test_requires_explicit_production_mode(self):
        self.assert_refused_no_writes(["plan"])

    def test_refuses_missing_or_ambiguous_config(self):
        for k in ENV:
            with self.subTest(missing=k):
                self.assert_refused_no_writes(["--production", "plan"], env={x: v for x, v in ENV.items() if x != k})

    def test_refuses_stale_config_project_mismatch(self):
        self.assert_refused_no_writes(["--production", "plan"], why="stale or mixed", env=dict(ENV, NEON_PROJECT_ID="proj-old"))

    def test_refuses_wrong_host_endpoint(self):
        other = URL.replace(EP, "ep-other-1")
        env = dict(ENV, NEON_MIGRATION_DATABASE_URL=other, NEON_AUTH_BASE_URL=AUTH.replace(EP, "ep-other-1"))
        self.assert_refused_no_writes(["--production", "plan"], why="pinned PRODUCTION_ENDPOINT_ID", env=env)

    def test_refuses_pooler_non_neon_and_foreign_auth(self):
        pool = f"{EP}-pooler"
        for env, why in ((dict(ENV, NEON_MIGRATION_DATABASE_URL=URL.replace(f"{EP}.", f"{pool}."), PRODUCTION_ENDPOINT_ID=pool,
                               NEON_AUTH_BASE_URL=AUTH.replace(EP, pool)), "DIRECT"),
                         (dict(ENV, NEON_MIGRATION_DATABASE_URL="postgresql://u:p@db.example.com/x", PRODUCTION_ENDPOINT_ID="db",
                               NEON_AUTH_BASE_URL="https://db.neonauth.example.com/x"), "DIRECT"),
                         (dict(ENV, NEON_AUTH_BASE_URL=AUTH.replace(EP, "ep-other-1")), "different endpoint")):
            with self.subTest(why=why, env=env["NEON_MIGRATION_DATABASE_URL"][:40]):
                self.assert_refused_no_writes(["--production", "migrate", "--backup-manifest", str(self.manifest)],
                                              why=why, env=env, answer=f"APPLY 3 TO {PROJ}")

    def test_refuses_the_development_target(self):
        dev_url = URL.replace(EP, "ep-twilight-voice-b3jjivst")
        env = dict(ENV, NEON_MIGRATION_DATABASE_URL=dev_url, PRODUCTION_ENDPOINT_ID="ep-twilight-voice-b3jjivst",
                   NEON_AUTH_BASE_URL=AUTH.replace(EP, "ep-twilight-voice-b3jjivst"))
        self.assert_refused_no_writes(["--production", "plan"], why="DEVELOPMENT target", env=env)
        env2 = dict(ENV, NEON_PROJECT_ID="proj-dev", PRODUCTION_PROJECT_ID="proj-dev")
        self.assert_refused_no_writes(["--production", "plan"], why="DEVELOPMENT target", env=env2)
        env3 = dict(ENV, PRODUCTION_BRANCH_NAME="phase9-development")
        self.assert_refused_no_writes(["--production", "plan"], why="DEVELOPMENT branch", env=env3,
                                      api=api_for(branch={"name": "phase9-development"}))

    def test_refuses_preview_or_non_default_branch_and_target_mismatch(self):
        for api in (api_for(branch={"name": "phase9-development", "default": False}),
                    api_for(branch={"default": False}),
                    api_for(branch={"name": "preview"}),
                    api_for(project="proj-other"),
                    api_for(endpoint_type="read_only")):
            with self.subTest():
                self.assert_refused_no_writes(["--production", "plan"], api=api)

    def test_refuses_extra_unknown_or_changed_migration_in_ledger(self):
        for ledger, why, answer in (({"9999_unknown.sql": "x"}, "does not know", 3),
                                    ({self.files[0].name: "not-the-digest"}, "changed after it was applied", 2),
                                    ({self.files[1].name: digest(self.files[1])}, "in-order prefix", 2)):  # gap
            with self.subTest(ledger=list(ledger)):
                self.assert_refused_no_writes(["--production", "migrate", "--backup-manifest", str(self.manifest)],
                                              why=why, db=FakeDb(ledger), answer=f"APPLY {answer} TO {PROJ}")

    def test_migrate_refuses_missing_or_bad_backup(self):
        argv = ["--production", "migrate", "--backup-manifest", str(self.manifest)]
        self.assert_refused_no_writes(["--production", "migrate"], answer=f"APPLY 3 TO {PROJ}")
        self.assert_refused_no_writes(["--production", "migrate", "--backup-manifest", str(self.manifest) + ".nope"],
                                      answer=f"APPLY 3 TO {PROJ}")
        for over in ({"encrypted_sha256": "0" * 64}, {"endpoint_id": "ep-other-1"}, {"project_id": "proj-dev"},
                     {"created_at": int(time.time()) - 7 * 3600}, {"restore_verified": False},
                     {"file": str(self.dump) + ".missing"}):
            with self.subTest(over=list(over)):
                self.write_manifest(**over)
                self.assert_refused_no_writes(argv, answer=f"APPLY 3 TO {PROJ}")

    def test_missing_production_config_file(self):
        with mock.patch.object(neon_prod, "ENV_FILE", Path(self.tmp) / "absent"), self.assertRaises(SystemExit) as e:
            neon_prod.load_env()
        self.assertIn("missing", str(e.exception.code))

    def test_migrate_refuses_backup_inside_repository(self):
        repo = Path(self.tmp) / "repo"
        repo.mkdir()
        inside = repo / "prod.dump.enc"
        inside.write_bytes(b"encrypted-bytes")
        self.write_manifest(file=str(inside))
        self.assert_refused_no_writes(["--production", "migrate", "--backup-manifest", str(self.manifest)],
                                      why="inside the repository", answer=f"APPLY 3 TO {PROJ}")

    def test_post_apply_ledger_mismatch_stops_before_data_api_refresh(self):
        class LosesLedger(FakeDb):
            def execute(self, q, params=None):
                r = super().execute(q, params)
                if q.startswith("INSERT INTO psu_meta.applied_migrations"):
                    self.ledger[params[0]] = "corrupted"
                return r
        code, out, db, api = self.run_tool(["--production", "migrate", "--backup-manifest", str(self.manifest)],
                                           db=LosesLedger({}), answer=f"APPLY 3 TO {PROJ}")
        self.assertNotEqual(code, 0)
        self.assertIn("post-apply ledger", self.why)
        self.assertFalse([c for c in api.calls if c[0] == "PATCH"])

    def test_migrate_refuses_without_exact_confirmation(self):
        argv = ["--production", "migrate", "--backup-manifest", str(self.manifest)]
        for answer in ("", "yes", f"APPLY 2 TO {PROJ}", f"APPLY 3 TO proj-dev", f"apply 3 to {PROJ}"):
            with self.subTest(answer=answer):
                self.assert_refused_no_writes(argv, answer=answer)

    def test_never_echoes_secrets(self):
        _, out, _, _ = self.run_tool(["--production", "plan"])
        self.assertNotIn("neondb_owner:x@", out)
        self.assertNotIn("NEON_API_KEY", out.replace("NEON_API_KEY is", ""))


class HappyPath(Base):
    def test_plan_is_read_only_and_lists_pending_in_order(self):
        db = FakeDb({self.files[0].name: digest(self.files[0])})
        code, out, db, api = self.run_tool(["--production", "plan"], db=db)
        self.assertEqual(code, 0, out)
        self.assertEqual(db.writes(), [])
        self.assertIn("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY", db.sql)
        self.assertLess(out.index("0002_m2.sql"), out.index("0003_m3.sql"))
        self.assertIn("pending: 2", out)

    def test_migrate_applies_in_order_verifies_ledger_and_refreshes_data_api(self):
        db = FakeDb({self.files[0].name: digest(self.files[0])})
        code, out, db, api = self.run_tool(["--production", "migrate", "--backup-manifest", str(self.manifest)],
                                           db=db, answer=f"APPLY 2 TO {PROJ}")
        self.assertEqual(code, 0, out)
        self.assertEqual(db.ledger, {f.name: digest(f) for f in self.files})
        applied = [s for s in db.sql if s.startswith("BEGIN; SELECT")]
        self.assertEqual(applied, ["BEGIN; SELECT 2; COMMIT;", "BEGIN; SELECT 3; COMMIT;"])
        self.assertIn(("PATCH", f"/projects/{PROJ}/branches/br-p/data-api/neondb"), api.calls)
        self.assertIn("ledger verified: 3/3", out)

    def test_migrate_with_nothing_pending_writes_nothing(self):
        db = FakeDb({f.name: digest(f) for f in self.files})
        code, out, db, _ = self.run_tool(["--production", "migrate", "--backup-manifest", str(self.manifest)], db=db)
        self.assertEqual(code, 0, out)
        self.assertEqual(db.writes(), [])



class PristineDatabase(Base):
    """2026-10-07 production incident: on a brand-new database the ledger did not exist, 0001 committed and the
    ledger INSERT failed. The tool must create the ledger after confirmation and before the first migration."""
    MIGRATE = ["--production", "migrate", "--backup-manifest"]

    def test_pristine_plan_is_read_only_and_lists_everything(self):
        code, out, db, _ = self.run_tool(["--production", "plan"], db=FakeDb({}, ledger_exists=False))
        self.assertEqual(code, 0, out)
        self.assertEqual(db.writes(), [])
        self.assertIn("applied: 0; pending: 3", out)

    def test_pristine_migrate_bootstraps_ledger_before_first_migration(self):
        db = FakeDb({}, ledger_exists=False)
        code, out, db, api = self.run_tool(self.MIGRATE + [str(self.manifest)], db=db, answer=f"APPLY 3 TO {PROJ}")
        self.assertEqual(code, 0, out)
        w = db.writes()
        self.assertEqual(w[:2], ["CREATE SCHEMA IF NOT EXISTS psu_meta", "REVOKE ALL ON SCHEMA psu_meta FROM PUBLIC"])
        self.assertTrue(w[2].startswith("CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations"), w[2])
        self.assertEqual(w[3], "BEGIN; SELECT 1; COMMIT;")
        self.assertTrue(w[4].startswith("INSERT INTO psu_meta.applied_migrations"), w[4])
        self.assertEqual(db.ledger, {f.name: digest(f) for f in self.files})
        self.assertIn("ledger verified: 3/3", out)
        self.assertIn(("PATCH", f"/projects/{PROJ}/branches/br-p/data-api/neondb"), api.calls)
        # Rerun on the same database: nothing pending, nothing written.
        db.sql.clear()
        code, out, db, _ = self.run_tool(["--production", "plan"], db=db)
        self.assertIn("applied: 3; pending: 0", out)
        code, out, db, _ = self.run_tool(self.MIGRATE + [str(self.manifest)], db=db)
        self.assertEqual(code, 0, out)
        self.assertIn("nothing pending", out)
        self.assertEqual(db.writes(), [])

    def test_pristine_migrate_with_wrong_confirmation_creates_no_ledger(self):
        db = FakeDb({}, ledger_exists=False)
        code, out, db, _ = self.run_tool(self.MIGRATE + [str(self.manifest)], db=db, answer="APPLY 3 TO someone-else")
        self.assertNotEqual(code, 0)
        self.assertEqual(db.writes(), [])

    def test_existing_ledger_is_left_as_is(self):
        db = FakeDb({self.files[0].name: digest(self.files[0])})
        code, out, db, _ = self.run_tool(self.MIGRATE + [str(self.manifest)], db=db, answer=f"APPLY 2 TO {PROJ}")
        self.assertEqual(code, 0, out)
        self.assertEqual(db.ledger, {f.name: digest(f) for f in self.files})
        self.assertNotIn("DROP", " ".join(db.sql))

    def test_objects_without_ledger_refuse_plan_and_migrate(self):
        for argv, answer in ((["--production", "plan"], None), (self.MIGRATE + [str(self.manifest)], f"APPLY 3 TO {PROJ}")):
            with self.subTest(argv=argv[1]):
                db = FakeDb({}, ledger_exists=False, migrated=True)
                code, out, db, _ = self.run_tool(argv, db=db, answer=answer)
                self.assertNotEqual(code, 0, out)
                self.assertIn("no migration ledger", self.why)
                self.assertEqual(db.writes(), [])


if __name__ == "__main__":
    unittest.main()
