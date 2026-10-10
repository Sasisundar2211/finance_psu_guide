"""Operator tool for the Phase 9B slice on Neon branch `phase9-development` ONLY.

Every command first proves, through the Neon API, that the connection string's
endpoint belongs to exactly `phase9-development`, and that this branch is neither
the project default nor protected. Otherwise it prints UNSAFE and exits before
any query. This is the same rule set as spikes/neon_feasibility/neon_check.py.
Secrets are read from the git-ignored `serverless/.env.neon.development` and
are never printed.

    python serverless/scripts/neon_dev.py verify
    python serverless/scripts/neon_dev.py migrate --dry-run
    python serverless/scripts/neon_dev.py migrate
    python serverless/scripts/neon_dev.py migrate --upto 0012   # only through 0012 (later files stay pending)
    python serverless/scripts/neon_dev.py worker-login   # (re)sets psu_worker's password, writes .dev.vars
    python serverless/scripts/neon_dev.py refresh-schema # refreshes the Data API schema cache (no settings change)
    python serverless/scripts/neon_dev.py d38-collection-on   # D38: students may submit About-you/reviews/feedback
    python serverless/scripts/neon_dev.py d38-collection-off  # D38: the database refuses them again (0018 state)

Required in serverless/.env.neon.development:
    NEON_API_KEY, NEON_PROJECT_ID, NEON_MIGRATION_DATABASE_URL (owner, DIRECT string),
    NEON_AUTH_BASE_URL
"""
import argparse
import hashlib
import json
import re
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env.neon.development"
DEV_VARS = ROOT / ".dev.vars"
MIGRATIONS = ROOT / "db" / "migrations"
ACTIVATION = ROOT / "db" / "activation"
EXPECTED_BRANCH = "phase9-development"
PRODUCTION_LIKE = {"main", "production", "prod", "master"}
NEON_API = "https://console.neon.tech/api/v2"


class Unsafe(SystemExit):
    def __init__(self, why):
        super().__init__(f"UNSAFE: {why}")


def load_env():
    if not ENV_FILE.exists():
        raise SystemExit(f"missing {ENV_FILE.name} (git-ignored); see serverless/README.md")
    env = {}
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$", line)
        if m and not line.lstrip().startswith("#"):
            env[m[1]] = m[2].strip().strip('"').strip("'")
    missing = [k for k in ("NEON_API_KEY", "NEON_PROJECT_ID", "NEON_MIGRATION_DATABASE_URL", "NEON_AUTH_BASE_URL")
               if not env.get(k)]
    if missing:
        raise SystemExit(f"{ENV_FILE.name} is missing: {', '.join(missing)}")
    return env


def neon_api(env, path, method="GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{NEON_API}{path}", data=data, method=method, headers={
        "Authorization": f"Bearer {env['NEON_API_KEY']}", "Accept": "application/json",
        **({"Content-Type": "application/json"} if data is not None else {})})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"Neon API {path} -> HTTP {exc.code}") from None


def endpoint_id(host):
    label = host.split(".")[0].removesuffix("-pooler")
    if not label.startswith("ep-") or not host.endswith(".neon.tech"):
        raise Unsafe(f"host is not a Neon endpoint host")
    return label


def verify_branch(env):
    host = conninfo_to_dict(env["NEON_MIGRATION_DATABASE_URL"]).get("host", "")
    ep = endpoint_id(host)
    if host.split(".")[0].endswith("-pooler"):
        raise Unsafe("NEON_MIGRATION_DATABASE_URL must be the DIRECT (non-pooler) string")
    auth_host = urllib.parse.urlsplit(env["NEON_AUTH_BASE_URL"]).hostname or ""
    if auth_host.split(".")[0] != ep or auth_host.split(".")[1:2] != ["neonauth"]:
        raise Unsafe("NEON_AUTH_BASE_URL belongs to a different endpoint than the database")
    endpoint = neon_api(env, f"/projects/{env['NEON_PROJECT_ID']}/endpoints/{ep}")["endpoint"]
    branch = neon_api(env, f"/projects/{env['NEON_PROJECT_ID']}/branches/{endpoint['branch_id']}")["branch"]
    name = branch.get("name", "")
    problems = []
    if name != EXPECTED_BRANCH:
        problems.append(f"branch is {name!r}, not {EXPECTED_BRANCH!r}")
    if branch.get("default") or branch.get("primary"):
        problems.append("it is the project's default branch")
    if branch.get("protected"):
        problems.append("it is protected")
    if name.lower() in PRODUCTION_LIKE:
        problems.append("its name is production-like")
    if problems:
        raise Unsafe("; ".join(problems))
    return ep, branch


def connect(env):
    return psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], connect_timeout=30, autocommit=True)


def cmd_verify(env):
    ep, branch = verify_branch(env)
    with connect(env) as c:
        who = c.execute("SELECT current_user, current_database(), split_part(version(), ' ', 2)").fetchone()
        data_api = c.execute("SELECT to_regprocedure('auth.user_id()') IS NOT NULL").fetchone()[0]
    print(f"OK branch={branch['name']} ({branch['id']}) endpoint={ep} user={who[0]} db={who[1]} pg={who[2]}")
    print(f"Data API enabled (auth.user_id present): {data_api}")


def migration_digest(path):
    """SHA-256 of the migration with line endings normalised, so a CRLF checkout
    (Windows) and an LF checkout (CI) agree on whether a file changed."""
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def applied_migrations(c):
    """Read-only: {name: sha256} of applied migrations ({} if the ledger doesn't exist yet)."""
    if c.execute("SELECT to_regclass('psu_meta.applied_migrations')").fetchone()[0] is None:
        return {}
    return dict(c.execute("SELECT name, sha256 FROM psu_meta.applied_migrations").fetchall())


def cmd_migrate(env, dry_run, upto=None):
    files = sorted(MIGRATIONS.glob("*.sql"))
    if upto is not None:
        # Apply only through this migration: an approved apply (with its own backup and rehearsal) never
        # carries a later, unrehearsed migration along with it.
        if not any(f.name.startswith(f"{upto}_") for f in files):
            raise SystemExit(f"--upto {upto}: no such migration")
        files = [f for f in files if f.name[:4] <= upto]
    verify_branch(env)
    with connect(env) as c:
        if dry_run:
            # Strictly read-only: the server rejects any write in this session.
            c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        else:
            c.execute("CREATE SCHEMA IF NOT EXISTS psu_meta")
            c.execute("REVOKE ALL ON SCHEMA psu_meta FROM PUBLIC")
            c.execute("CREATE TABLE IF NOT EXISTS psu_meta.applied_migrations ("
                      "name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())")
        applied = applied_migrations(c)
        for f in files:
            digest = migration_digest(f)
            if f.name in applied:
                if applied[f.name] != digest:
                    raise SystemExit(f"{f.name} changed after it was applied; write a new migration instead")
                print(f"= {f.name} (already applied)")
                continue
            if dry_run:
                print(f"+ {f.name} (pending, sha256 {digest[:12]})")
                continue
            c.execute(f.read_text(encoding="utf-8"))  # the file wraps itself in BEGIN/COMMIT
            c.execute("INSERT INTO psu_meta.applied_migrations (name, sha256) VALUES (%s, %s)", (f.name, digest))
            print(f"+ {f.name} applied")


def cmd_worker_login(env):
    verify_branch(env)
    password = secrets.token_urlsafe(32)
    with connect(env) as c:
        if not c.execute("SELECT 1 FROM pg_roles WHERE rolname = 'psu_worker'").fetchone():
            raise SystemExit("role psu_worker does not exist yet: run `migrate` first")
        c.execute(sql.SQL("ALTER ROLE psu_worker LOGIN PASSWORD {}").format(sql.Literal(password)))
    params = conninfo_to_dict(env["NEON_MIGRATION_DATABASE_URL"])
    first, _, rest = params["host"].partition(".")
    worker_url = "postgresql://{u}:{p}@{h}/{d}?sslmode=require".format(
        u="psu_worker", p=urllib.parse.quote(password, safe=""), h=f"{first}-pooler.{rest}", d=params["dbname"])
    # Verify the new login works and is least-privilege before writing it anywhere.
    with psycopg.connect(worker_url, connect_timeout=30) as w:
        w.execute("SELECT 1")
        try:
            w.execute("SELECT 1 FROM public.profiles LIMIT 1")
            raise SystemExit("psu_worker can read public.profiles directly: grants are wrong, refusing")
        except psycopg.errors.InsufficientPrivilege:
            pass
    lines = [l for l in (DEV_VARS.read_text(encoding="utf-8").splitlines() if DEV_VARS.exists() else [])
             if not l.startswith(("NEON_WORKER_DATABASE_URL=", "NEON_AUTH_BASE_URL="))]
    lines += [f"NEON_WORKER_DATABASE_URL={worker_url}", f"NEON_AUTH_BASE_URL={env['NEON_AUTH_BASE_URL']}"]
    DEV_VARS.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"psu_worker login set; connection string written to {DEV_VARS.name} (git-ignored, not printed)")
    print("For the Pages preview: add it as a *Preview* secret in the Cloudflare dashboard (see serverless/README.md)")


def cmd_refresh_schema(env):
    """Refresh the Data API schema cache (Neon docs: PATCH .../data-api/{database} with an
    empty body refreshes the cache without changing settings). The branch id comes from
    the verified endpoint, so only phase9-development can be targeted."""
    _, branch = verify_branch(env)
    dbname = conninfo_to_dict(env["NEON_MIGRATION_DATABASE_URL"])["dbname"]
    neon_api(env, f"/projects/{env['NEON_PROJECT_ID']}/branches/{branch['id']}/data-api/{dbname}", "PATCH", {})
    print(f"Data API schema cache refresh requested for branch {branch['name']} database {dbname}")


def cmd_d38_collection(env, on):
    """D38-3/13: grant or revoke the three student collection RPCs on the dev branch (preview acceptance)."""
    verify_branch(env)
    path = ACTIVATION / ("d38_collection_on.sql" if on else "d38_collection_off.sql")
    with connect(env) as c:
        c.execute(path.read_text(encoding="utf-8"))
    print(f"D38 student collection RPCs {'GRANTED' if on else 'REVOKED'} on phase9-development ({path.name})")


def _verified_user(c, email):
    row = c.execute('SELECT id, "emailVerified" FROM neon_auth."user" WHERE lower(email) = lower(%s)', (email,)).fetchone()
    if not row:
        raise Unsafe(f"no Neon Auth account for {email!r}: the person must sign up first")
    if row[1] is not True:
        raise Unsafe(f"{email!r} has not verified the email address; refusing")
    return row[0]


def cmd_grant_owner(env, email, by):
    """Explicit, audited owner provisioning (CMS, migration 0003). Never automatic:
    the app itself has no path that grants owner rights."""
    verify_branch(env)
    if not by or not by.strip():
        raise Unsafe("--by is required: who approved this owner grant")
    with connect(env) as c, c.transaction():
        uid = _verified_user(c, email)
        c.execute("INSERT INTO cms.owners (user_id, granted_by) VALUES (%s, %s) ON CONFLICT (user_id) DO NOTHING",
                  (uid, by.strip()))
    print(f"owner granted on phase9-development: user {uid} (approved by {by.strip()!r})")


def cmd_revoke_owner(env, email):
    verify_branch(env)
    with connect(env) as c:
        n = c.execute('DELETE FROM cms.owners WHERE user_id = (SELECT id FROM neon_auth."user" WHERE lower(email) = lower(%s))',
                      (email,)).rowcount
    print(f"owner rows removed: {n}")


def cmd_grant_entitlement(env, email, course_id, revoke=False):
    """Development-only course access (`dev-grant`) until Razorpay test mode (9G)."""
    verify_branch(env)
    with connect(env) as c, c.transaction():
        uid = _verified_user(c, email)
        if revoke:
            n = c.execute("UPDATE cms.entitlements SET revoked_at = now() WHERE user_id=%s AND course_id=%s AND revoked_at IS NULL",
                          (uid, course_id)).rowcount
            print(f"entitlements revoked: {n}")
            return
        c.execute("INSERT INTO cms.entitlements (user_id, course_id, source) VALUES (%s, %s, 'dev-grant') "
                  "ON CONFLICT (user_id, course_id) DO UPDATE SET revoked_at = NULL, granted_at = now()", (uid, course_id))
    print(f"dev course access granted: user {uid} → course {course_id}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["verify", "migrate", "worker-login", "refresh-schema",
                                        "grant-owner", "revoke-owner", "grant-entitlement", "revoke-entitlement",
                                        "d38-collection-on", "d38-collection-off"])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--upto", help="migrate: apply pending migrations only through this number (e.g. 0012)")
    ap.add_argument("--email", help="Neon Auth account email (grant-/revoke- commands)")
    ap.add_argument("--by", help="grant-owner: who approved the grant (recorded)")
    ap.add_argument("--course", help="grant-/revoke-entitlement: cms.courses id")
    args = ap.parse_args()
    env = load_env()
    {"verify": lambda: cmd_verify(env),
     "migrate": lambda: cmd_migrate(env, args.dry_run, args.upto),
     "worker-login": lambda: cmd_worker_login(env),
     "refresh-schema": lambda: cmd_refresh_schema(env),
     "grant-owner": lambda: cmd_grant_owner(env, args.email, args.by),
     "revoke-owner": lambda: cmd_revoke_owner(env, args.email),
     "grant-entitlement": lambda: cmd_grant_entitlement(env, args.email, args.course),
     "revoke-entitlement": lambda: cmd_grant_entitlement(env, args.email, args.course, revoke=True),
     "d38-collection-on": lambda: cmd_d38_collection(env, True),
     "d38-collection-off": lambda: cmd_d38_collection(env, False)}[args.command]()


if __name__ == "__main__":
    sys.exit(main())
