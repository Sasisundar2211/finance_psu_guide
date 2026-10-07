"""Guarded PRODUCTION migration tool (DEPLOYMENT.md §10.2, open deliverable 9I).

    python serverless/scripts/neon_prod.py --production identify
    python serverless/scripts/neon_prod.py --production plan
    python serverless/scripts/neon_prod.py --production migrate --backup-manifest <manifest.json>
    python serverless/scripts/neon_prod.py --production refresh-schema

Configuration: the git-ignored `serverless/.env.neon.production` with NEON_API_KEY, NEON_PROJECT_ID,
NEON_MIGRATION_DATABASE_URL (DIRECT owner string), NEON_AUTH_BASE_URL, and the pinned identity of the intended
target: PRODUCTION_PROJECT_ID, PRODUCTION_ENDPOINT_ID, PRODUCTION_BRANCH_NAME. Every command first proves:
  - `--production` was given (no implicit mode); every key is present;
  - NEON_PROJECT_ID == PRODUCTION_PROJECT_ID and the connection host is exactly PRODUCTION_ENDPOINT_ID
    (direct, *.neon.tech, not a pooler); the Neon Auth URL belongs to the same endpoint;
  - neither the project nor the endpoint is the development target (.env.neon.development);
  - through the Neon API: the endpoint is read_write, belongs to that project, and sits on the branch named
    PRODUCTION_BRANCH_NAME which is the project's DEFAULT branch (never a preview/dev branch).
`plan` is read-only (server-enforced READ ONLY session). The ledger must be an exact, in-order prefix of the
migration files with matching digests: an unknown, changed or out-of-order applied migration stops everything.
On a pristine database (no ledger, no migration objects) `migrate` creates the ledger after the confirmation and
before the first file; migration objects without a ledger (a partial apply) refuse every command but identify.
`migrate` additionally requires a backup manifest (JSON: project_id, endpoint_id, file, encrypted_sha256,
created_at, restore_verified) for THIS target: the encrypted dump exists outside the repository, its SHA-256
matches, it is under 6 hours old and its restore was verified. Immediately before the first write the operator
must type exactly `APPLY <n> TO <project id>`. After applying, the ledger is re-read and must equal every file's
digest; then the Data API schema cache is refreshed. Secrets are never printed. Any unexpected state exits 1.
"""
import argparse
import hashlib
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

import neon_dev  # migration_digest, applied_migrations (same ledger), dev env loader

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
ENV_FILE = ROOT / ".env.neon.production"
MIGRATIONS = ROOT / "db" / "migrations"
KEYS = ("NEON_API_KEY", "NEON_PROJECT_ID", "NEON_MIGRATION_DATABASE_URL", "NEON_AUTH_BASE_URL",
        "PRODUCTION_PROJECT_ID", "PRODUCTION_ENDPOINT_ID", "PRODUCTION_BRANCH_NAME")
MAX_BACKUP_AGE = 6 * 3600
neon_api = neon_dev.neon_api


class Refused(SystemExit):
    def __init__(self, why):
        super().__init__(f"REFUSED: {why}")


def load_env():
    if not ENV_FILE.exists():
        raise Refused(f"missing {ENV_FILE.name} (git-ignored production configuration)")
    env = {}
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$", line)
        if m and not line.lstrip().startswith("#"):
            env[m[1]] = m[2].strip().strip('"').strip("'")
    return env


def dev_identity():
    """(project id, endpoint id) of the development target, or (None, None) if not configured here."""
    try:
        env = neon_dev.load_env()
    except SystemExit:
        return None, None
    host = urllib.parse.urlsplit(env["NEON_MIGRATION_DATABASE_URL"]).hostname or ""
    return env.get("NEON_PROJECT_ID"), host.split(".")[0]


def connect(env):
    import psycopg
    return psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], connect_timeout=30, autocommit=True)


def identify(env):
    missing = [k for k in KEYS if not env.get(k)]
    if missing:
        raise Refused(f"configuration is missing {', '.join(missing)}")
    if env["NEON_PROJECT_ID"] != env["PRODUCTION_PROJECT_ID"]:
        raise Refused("NEON_PROJECT_ID is not the pinned PRODUCTION_PROJECT_ID (stale or mixed configuration)")
    try:
        host = urllib.parse.urlsplit(env["NEON_MIGRATION_DATABASE_URL"]).hostname or ""
    except ValueError:
        host = ""
    ep = host.split(".")[0]
    if not host.endswith(".neon.tech") or ep.endswith("-pooler"):
        raise Refused("the migration connection must be a DIRECT *.neon.tech endpoint (not a pooler, not another host)")
    if ep != env["PRODUCTION_ENDPOINT_ID"]:
        raise Refused("the connection host is not the pinned PRODUCTION_ENDPOINT_ID")
    auth_host = (urllib.parse.urlsplit(env["NEON_AUTH_BASE_URL"]).hostname or "").split(".")
    if auth_host[:1] != [ep] or auth_host[1:2] != ["neonauth"]:
        raise Refused("NEON_AUTH_BASE_URL belongs to a different endpoint")
    dev_project, dev_ep = dev_identity()
    if env["PRODUCTION_PROJECT_ID"] == dev_project or ep == dev_ep:
        raise Refused("this is the DEVELOPMENT target")
    endpoint = neon_api(env, f"/projects/{env['PRODUCTION_PROJECT_ID']}/endpoints/{ep}")["endpoint"]
    if endpoint.get("project_id") != env["PRODUCTION_PROJECT_ID"] or endpoint.get("type") != "read_write":
        raise Refused("the Neon API does not confirm a read_write endpoint in the production project")
    branch = neon_api(env, f"/projects/{env['PRODUCTION_PROJECT_ID']}/branches/{endpoint['branch_id']}")["branch"]
    if branch.get("name") != env["PRODUCTION_BRANCH_NAME"] or not branch.get("default"):
        raise Refused("the endpoint is not on the production project's default branch "
                      f"{env['PRODUCTION_BRANCH_NAME']!r} (preview/dev branch?)")
    if branch.get("name") == neon_dev.EXPECTED_BRANCH:
        raise Refused("this is the DEVELOPMENT branch")
    print(f"target: project {env['PRODUCTION_PROJECT_ID']} endpoint {ep} branch {branch['name']} (default)")
    return ep, branch


def pending(c):
    """Pending migration files, in order, after proving the ledger is an exact in-order prefix of the files."""
    files = sorted(MIGRATIONS.glob("*.sql"))
    if c.execute("SELECT to_regclass('psu_meta.applied_migrations')").fetchone()[0] is None and c.execute(
            "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname IN ('app_private', 'cms')) "
            "OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker') "
            "OR to_regclass('public.profiles') IS NOT NULL").fetchone()[0]:
        raise Refused("migration objects exist but there is no migration ledger (partially migrated): "
                      "restore the pre-migration state; do not apply or record by hand")
    applied = neon_dev.applied_migrations(c)
    names = [f.name for f in files]
    unknown = sorted(set(applied) - set(names))
    if unknown:
        raise Refused(f"the ledger has migrations this release does not know: {unknown}")
    prefix = names[:len(applied)]
    if set(prefix) != set(applied):
        raise Refused("the ledger is not an in-order prefix of the migration files (gap or out-of-order apply)")
    for f in files[:len(applied)]:
        if applied[f.name] != neon_dev.migration_digest(f):
            raise Refused(f"{f.name} changed after it was applied")
    return files[len(applied):], len(applied)


def ensure_ledger(c):
    """Create the ledger on a pristine database before the first migration (as neon_dev.py does); no-op when present."""
    c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta")
    c.execute("REVOKE ALL ON SCHEMA psu_meta FROM PUBLIC")
    c.execute("CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations ("
              "name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())")


def check_backup(path, env, ep):
    if path is None:
        raise Refused("migrate needs --backup-manifest (verified encrypted backup of THIS target)")
    try:
        m = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refused("backup manifest unreadable")
    if m.get("project_id") != env["PRODUCTION_PROJECT_ID"] or m.get("endpoint_id") != ep:
        raise Refused("the backup manifest is for a different target")
    dump = Path(str(m.get("file", "")))
    if not dump.is_file():
        raise Refused("the backup file named by the manifest does not exist")
    if REPO in dump.resolve().parents:
        raise Refused("the backup file is inside the repository")
    if hashlib.sha256(dump.read_bytes()).hexdigest() != m.get("encrypted_sha256"):
        raise Refused("the backup file does not match its manifest digest")
    if not isinstance(m.get("created_at"), (int, float)) or time.time() - m["created_at"] > MAX_BACKUP_AGE:
        raise Refused("the backup is older than 6 hours (take a fresh one)")
    if m.get("restore_verified") is not True:
        raise Refused("the backup's restore has not been verified")
    print(f"backup precondition OK: {dump.name} (sha256 {m['encrypted_sha256'][:12]}…, restore verified)")


def cmd_plan(env):
    identify(env)
    with connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        todo, done = pending(c)
    print(f"applied: {done}; pending: {len(todo)}")
    for f in todo:
        print(f"+ {f.name} (sha256 {neon_dev.migration_digest(f)[:12]})")


def cmd_migrate(env, manifest):
    ep, branch = identify(env)
    with connect(env) as c:
        todo, done = pending(c)
        if not todo:
            print(f"applied: {done}; nothing pending")
            return
        check_backup(manifest, env, ep)
        for f in todo:
            print(f"+ {f.name} (pending)")
        expected = f"APPLY {len(todo)} TO {env['PRODUCTION_PROJECT_ID']}"
        if input(f"Type exactly `{expected}` to apply: ").strip() != expected:
            raise Refused("confirmation did not match; nothing applied")
        ensure_ledger(c)
        for f in todo:
            c.execute(f.read_text(encoding="utf-8"))  # each file wraps itself in BEGIN/COMMIT
            c.execute("INSERT INTO psu_meta.applied_migrations (name, sha256) VALUES (%s, %s)",
                      (f.name, neon_dev.migration_digest(f)))
            print(f"+ {f.name} applied")
        files = sorted(MIGRATIONS.glob("*.sql"))
        ledger = neon_dev.applied_migrations(c)
        if ledger != {f.name: neon_dev.migration_digest(f) for f in files}:
            raise Refused("post-apply ledger does not match the migration files: STOP and investigate")
        print(f"ledger verified: {len(ledger)}/{len(files)}")
    refresh(env, branch)


def refresh(env, branch):
    dbname = urllib.parse.urlsplit(env["NEON_MIGRATION_DATABASE_URL"]).path.lstrip("/") or "neondb"
    neon_api(env, f"/projects/{env['PRODUCTION_PROJECT_ID']}/branches/{branch['id']}/data-api/{dbname}", "PATCH", {})
    print(f"Data API schema cache refresh requested ({branch['name']}/{dbname})")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--production", action="store_true", help="required: this tool only targets production")
    ap.add_argument("command", choices=["identify", "plan", "migrate", "refresh-schema"])
    ap.add_argument("--backup-manifest")
    a = ap.parse_args(argv)
    if not a.production:
        raise Refused("pass --production explicitly")
    env = load_env()
    if a.command == "identify":
        identify(env)
    elif a.command == "plan":
        cmd_plan(env)
    elif a.command == "migrate":
        cmd_migrate(env, a.backup_manifest)
    else:
        _, branch = identify(env)
        refresh(env, branch)
    return 0


if __name__ == "__main__":
    sys.exit(main())
