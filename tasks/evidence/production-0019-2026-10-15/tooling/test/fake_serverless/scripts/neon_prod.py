"""TEST STUB ONLY — stands in for the release worktree's neon_prod.py inside the 01_backup_0019.sh test copy.

It supplies exactly what 01_backup_0019.sh step 1 reads (load_env + identify) and points the dump at a LOCAL
fake-production database. The real identity guard is covered by serverless/scripts/test_neon_prod.py.
    FAKE_PROD_DSN         dsn the dump/digest containers use (local cluster only)
    FAKE_IDENTIFY_REFUSE  set → identify refuses like the real tool does for the development target
"""
import os


class Refused(SystemExit):
    def __init__(self, why):
        super().__init__(f"REFUSED: {why}")


def load_env():
    dsn = os.environ["FAKE_PROD_DSN"]
    if not any(h in dsn for h in ("@172.", "@127.0.0.1", "@localhost", "@host.docker.internal")):
        raise Refused("test stub refuses a non-local database")
    return {"PRODUCTION_PROJECT_ID": "fake-project-00000000", "PRODUCTION_ENDPOINT_ID": "ep-fake-endpoint",
            "NEON_MIGRATION_DATABASE_URL": dsn}


def identify(env):
    if os.environ.get("FAKE_IDENTIFY_REFUSE"):
        raise Refused("this is the DEVELOPMENT target")
    print("target: FAKE production (test harness, local database)")
    return "ep-fake-endpoint", {"id": "br-fake", "name": "production", "default": True}
