"""Neon feasibility checks for Finance PSU (Neon Postgres + Neon Auth + Data API).

Validation only, against ONE branch: the development branch named by NEON_EXPECTED_BRANCH
(default `phase9-development`) of project NEON_PROJECT_ID. Before any task the harness asks
the Neon API which branch the connection string's endpoint belongs to, and stops unless it
is exactly that branch, is not the default branch, is not protected and is not named like
production. A database name alone is never treated as proof of identity.

Secrets (database password, API key, JWTs, cookies, reset tokens) are never printed:
all output passes through `redact`; JWTs are reported by their claims only.

Configuration: environment variables, or the git-ignored file `.env.neon.development` at
the repository root (loaded automatically; see neon.env.example). Two values are secrets:
NEON_API_KEY and NEON_DATABASE_URL. Auth/JWKS/Data API URLs are discovered read-only.

Tasks (each independently executable; all but selftest-local verify the branch first):
    preflight   read-only  branch identity, TLS, Neon Auth configuration discovery
    wake        read-only  wait for scale-to-zero, then time cold reconnects
    usage       read-only  database size and Neon consumption vs. Free plan limits
    setup       writes     apply fixture.sql (feas_* objects only)
    atomic      writes     concurrent payment + exam invariants through the pooler
    auth        writes     registration, verification, login/logout, reset, Google, JWT
    session     writes     single-active-session feasibility (two approaches)
    rls         writes     RLS, purchase authorization, admin protection via the Data API
    perf        writes     representative latencies (pooled SQL + Data API)
    teardown    writes     drop feas_* objects; optionally purge test auth users
    selftest-local         harness validation against a LOCAL throwaway Postgres
                           (NOT Neon evidence)
"""

import argparse
import collections
import json
import os
import re
import secrets
import statistics
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent
DEFAULT_ENV_FILE = REPO_ROOT / ".env.neon.development"
NEON_API = "https://console.neon.tech/api/v2"
USER_AGENT = "psu-neon-feasibility/2"
PRODUCTION_LIKE_NAMES = {"main", "master", "production", "prod"}
SESSION_ID_CLAIMS = ("sid", "session_id", "sessionId", "session")
TEST_EMAIL_DOMAIN = "example.com"  # RFC 2606: never a real inbox
TEST_EMAIL_PATTERN = f"psu-feas-%@{TEST_EMAIL_DOMAIN}"

# Neon Free plan, as published on neon.com/docs/introduction/plans (read 2026-09-25).
FREE_PLAN = {"cu_hours_month": 100, "storage_gb": 0.5, "egress_gb_month": 5, "auth_mau": 60000}


class Blocked(Exception):
    """A prerequisite or configuration is missing: the check could not run."""


class Unsafe(Exception):
    """The target is not the proven development branch: refuse."""


# ------------------------------------------------------------------ redaction
_SECRETS = set()


def remember_secret(value):
    if value and len(value) >= 6:
        _SECRETS.add(value)


def redact(text):
    text = str(text)
    for value in sorted(_SECRETS, key=len, reverse=True):
        text = text.replace(value, "***")
    text = re.sub(r"(postgres(?:ql)?://[^:/@\s]+):[^@\s]+@", r"\1:***@", text)
    text = re.sub(r"(password\s*=\s*)\S+", r"\1***", text, flags=re.I)
    text = re.sub(r"eyJ[\w-]+\.[\w-]+\.[\w-]+", "<jwt>", text)
    return text


# ------------------------------------------------------------------ reporting
class Report:
    def __init__(self):
        self.rows = []

    def add(self, task, check, status, detail=""):
        row = {"task": task, "check": check, "status": status, "detail": redact(detail)}
        self.rows.append(row)
        print(f"[{status:<8}] {task:<9} {check}" + (f" - {row['detail']}" if detail else ""), flush=True)

    def summary(self):
        counts = collections.Counter(r["status"] for r in self.rows)
        print("\nSummary: " + ", ".join(f"{k}={v}" for k, v in sorted(counts.items())))
        return counts


# ------------------------------------------------------------------ configuration
ENV_NAMES = {
    "api_key": "NEON_API_KEY",
    "db_url": "NEON_DATABASE_URL",
    "migration_url": "NEON_MIGRATION_DATABASE_URL",
    "project_id": "NEON_PROJECT_ID",
    "expected_branch": "NEON_EXPECTED_BRANCH",
    "production_branch": "NEON_PRODUCTION_BRANCH_NAME",
    "test_origin": "NEON_AUTH_TEST_ORIGIN",
    "auth_url": "NEON_AUTH_URL",
    "data_api_url": "NEON_DATA_API_URL",
}
DEFAULTS = {
    "project_id": "wandering-pine-77607644",
    "expected_branch": "phase9-development",
    "production_branch": "production",
    "test_origin": "http://localhost:8788",
}


@dataclass
class Config:
    api_key: str = ""
    db_url: str = ""
    migration_url: str = ""
    project_id: str = ""
    expected_branch: str = ""
    production_branch: str = ""
    test_origin: str = ""
    auth_url: str = ""
    data_api_url: str = ""

    @classmethod
    def from_env(cls):
        values = {k: os.environ.get(v, DEFAULTS.get(k, "")).strip() for k, v in ENV_NAMES.items()}
        cfg = cls(**values)
        cfg.auth_url = cfg.auth_url.rstrip("/")
        cfg.data_api_url = cfg.data_api_url.rstrip("/")
        remember_secret(cfg.api_key)
        for url in (cfg.db_url, cfg.migration_url):
            if url:
                remember_secret(conninfo_to_dict(url).get("password", ""))
        return cfg

    def require(self, *fields):
        missing = [ENV_NAMES[f] for f in fields if not getattr(self, f)]
        if missing:
            raise Blocked("missing environment: " + ", ".join(missing))


def load_env_file(path):
    """KEY=VALUE lines; existing environment wins; values are never echoed."""
    for raw in Path(path).read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        os.environ.setdefault(key, value.strip().strip('"').strip("'"))


# ------------------------------------------------------------------ Neon API + branch safety
def neon_api(cfg, path):
    request = urllib.request.Request(
        f"{NEON_API}{path}",
        headers={"Authorization": f"Bearer {cfg.api_key}", "Accept": "application/json",
                 "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as exc:
        raise Blocked(f"Neon API {path} -> HTTP {exc.code}") from None
    except urllib.error.URLError as exc:
        raise Blocked(f"Neon API unreachable: {exc.reason}") from None


def endpoint_id(host):
    label = host.split(".")[0].removesuffix("-pooler")
    if not label.startswith("ep-"):
        raise Unsafe(f"host {host!r} is not a Neon endpoint host")
    return label


def pooled_host(host):
    first, _, rest = host.partition(".")
    return host if first.endswith("-pooler") else f"{first}-pooler.{rest}"


def direct_host(host):
    first, _, rest = host.partition(".")
    return f"{first.removesuffix('-pooler')}.{rest}"


def check_service_url(url, ep, service):
    """Auth / Data API URLs must belong to the SAME endpoint (therefore branch) as the DB."""
    host = urllib.parse.urlsplit(url).hostname or ""
    labels = host.split(".")
    if len(labels) < 2 or labels[0] != ep or labels[1] != service:
        raise Unsafe(f"{service} URL host {host!r} does not belong to endpoint {ep}")


def data_api_from_auth(auth_url):
    """Neon convention: same host with .apirest instead of .neonauth, /rest/v1 instead of /auth."""
    parts = urllib.parse.urlsplit(auth_url)
    host = parts.netloc.replace(".neonauth.", ".apirest.", 1)
    path = re.sub(r"/auth$", "/rest/v1", parts.path)
    return urllib.parse.urlunsplit((parts.scheme, host, path, "", ""))


@dataclass
class Branch:
    ep: str
    endpoint: dict
    branch: dict
    auth: dict = field(default_factory=dict)


def verify_branch(cfg):
    """Resolve NEON_DATABASE_URL's endpoint -> branch via the Neon API and apply every rule."""
    cfg.require("api_key", "db_url", "project_id", "expected_branch", "production_branch")
    host = conninfo_to_dict(cfg.db_url).get("host", "")
    if not host.endswith(".neon.tech"):
        raise Unsafe("NEON_DATABASE_URL does not point at a Neon host")
    ep = endpoint_id(host)
    if cfg.migration_url:
        m_host = conninfo_to_dict(cfg.migration_url).get("host", "")
        if endpoint_id(m_host) != ep:
            raise Unsafe("NEON_MIGRATION_DATABASE_URL points at a different endpoint than NEON_DATABASE_URL")
    endpoint = neon_api(cfg, f"/projects/{cfg.project_id}/endpoints/{ep}")["endpoint"]
    branch = neon_api(cfg, f"/projects/{cfg.project_id}/branches/{endpoint['branch_id']}")["branch"]
    name = branch.get("name", "")
    refuse = []
    if name != cfg.expected_branch:
        refuse.append(f"it is {name!r}, not the expected {cfg.expected_branch!r}")
    if branch.get("default") or branch.get("primary"):
        refuse.append("it is the project's default branch")
    if branch.get("protected"):
        refuse.append("it is protected")
    if name.lower() in PRODUCTION_LIKE_NAMES | {cfg.production_branch.lower()}:
        refuse.append(f"its name {name!r} is production-like")
    if refuse:
        raise Unsafe(f"refusing branch {name!r} ({branch.get('id')}): " + "; ".join(refuse))
    return Branch(ep=ep, endpoint=endpoint, branch=branch)


def discover_auth(cfg, target_branch):
    """Read-only: the branch's Neon Auth URLs and settings. Fills cfg.auth_url / data_api_url."""
    base = f"/projects/{cfg.project_id}/branches/{target_branch.branch['id']}/auth"
    auth = neon_api(cfg, base)
    target_branch.auth = auth
    if not cfg.auth_url:
        cfg.auth_url = (auth.get("base_url") or "").rstrip("/")
    if not cfg.data_api_url and cfg.auth_url:
        cfg.data_api_url = data_api_from_auth(cfg.auth_url)
    for url, service in ((cfg.auth_url, "neonauth"), (cfg.data_api_url, "apirest")):
        if url:
            check_service_url(url, target_branch.ep, service)
    extras = {}
    for name in ("email_and_password", "domains", "oauth_providers", "email_provider"):
        try:
            extras[name] = neon_api(cfg, f"{base}/{name}")
        except Blocked as exc:
            extras[name] = {"_unavailable": str(exc)}
    auth["_settings"] = extras
    return auth


def preflight(cfg, report, task="preflight", discover=True):
    target_branch = verify_branch(cfg)
    endpoint = target_branch.endpoint
    report.add(task, "branch identity verified through the Neon API", "PASS",
               f"branch={target_branch.branch['name']} id={target_branch.branch['id']} default=False "
               f"protected=False endpoint={target_branch.ep} region={endpoint.get('region_id')} "
               f"state={endpoint.get('current_state')} suspend_timeout={endpoint.get('suspend_timeout_seconds')}s")
    if discover:
        discover_auth(cfg, target_branch)
    return target_branch


# ------------------------------------------------------------------ database targets
class NeonTarget:
    label = "neon"

    def __init__(self, cfg):
        self.cfg = cfg
        self.host = conninfo_to_dict(cfg.db_url)["host"]

    def conninfo(self, pooled=True, **overrides):
        base = self.cfg.db_url if pooled or not self.cfg.migration_url else self.cfg.migration_url
        params = dict(
            host=pooled_host(self.host) if pooled else direct_host(self.host),
            sslmode="verify-full", sslrootcert="system", channel_binding="require",
            connect_timeout=20, application_name="psu-neon-feasibility",
        )
        params.update(overrides)
        return make_conninfo(base, **params)

    def connect(self, pooled=True, **overrides):
        return psycopg.connect(self.conninfo(pooled, **overrides), autocommit=True)


class LocalTarget:
    label = "local"

    def __init__(self, dsn):
        self.dsn = dsn

    def connect(self, pooled=True, **overrides):
        return psycopg.connect(make_conninfo(self.dsn, **overrides), autocommit=True)


def scalar(conn, sql, params=None):
    return conn.execute(sql, params).fetchone()[0]


# ------------------------------------------------------------------ task: preflight (read-only)
def tls_checks(cfg, report, task):
    target = NeonTarget(cfg)
    report.add(task, "client libpq", "INFO", f"libpq {psycopg.pq.version()}")
    for label, pooled in (("pooled (runtime)", True), ("direct (migrations)", False)):
        t0 = time.perf_counter()
        try:
            with target.connect(pooled=pooled) as conn:
                ms = (time.perf_counter() - t0) * 1000
                pg = conn.pgconn
                protocol = (pg.ssl_attribute(b"protocol") or b"").decode()
                cipher = (pg.ssl_attribute(b"cipher") or b"").decode()
                version = scalar(conn, "SHOW server_version")
                read_only = scalar(conn, "SELECT count(*) FROM pg_namespace")  # harmless read
                ok = pg.ssl_in_use and protocol in ("TLSv1.2", "TLSv1.3") and read_only > 0
                report.add(task, f"{label}: read-only query over verified TLS", "PASS" if ok else "FAIL",
                           f"{protocol} {cipher}, verify-full + channel_binding=require, "
                           f"PostgreSQL {version}, connect {ms:.0f} ms")
        except psycopg.OperationalError as exc:
            report.add(task, f"{label}: read-only query over verified TLS", "FAIL", str(exc).strip())
    try:
        with target.connect(sslmode="disable", channel_binding="disable", sslrootcert=""):
            report.add(task, "plaintext connection refused", "FAIL", "a non-TLS connection was accepted")
    except psycopg.OperationalError:
        report.add(task, "plaintext connection refused", "PASS", "sslmode=disable was rejected by Neon")


def task_preflight(cfg, report):
    target_branch = preflight(cfg, report)
    tls_checks(cfg, report, "preflight")
    auth = target_branch.auth
    settings = auth.get("_settings", {})
    report.add("preflight", "Neon Auth enabled on this branch",
               "PASS" if auth.get("base_url") else "FAIL",
               f"provider={auth.get('auth_provider')} base_url={bool(cfg.auth_url)} jwks_url={bool(auth.get('jwks_url'))}")
    ep_settings = settings.get("email_and_password", {})
    report.add("preflight", "email/password settings", "INFO", json.dumps(ep_settings)[:300])
    domains = json.dumps(settings.get("domains", {}))
    origin_ok = cfg.test_origin and urllib.parse.urlsplit(cfg.test_origin).netloc in domains
    report.add("preflight", f"test origin {cfg.test_origin} is a trusted domain",
               "PASS" if origin_ok else "BLOCKED",
               "" if origin_ok else "add it under Auth > Domains on phase9-development (not production)")
    report.add("preflight", "OAuth providers", "INFO", json.dumps(settings.get("oauth_providers", {}))[:300])
    report.add("preflight", "email provider", "INFO", json.dumps(settings.get("email_provider", {}))[:200])
    status, _, _ = http("GET", f"{cfg.data_api_url}/")
    report.add("preflight", "Data API reachable", "PASS" if status in (200, 401, 403) else "BLOCKED",
               f"HTTP {status}" + ("" if status in (200, 401, 403) else " - enable the Data API on this branch"))


# ------------------------------------------------------------------ task: wake (read-only)
def wait_for_idle(cfg, ep, max_wait):
    start = time.monotonic()
    while time.monotonic() - start < max_wait:
        state = neon_api(cfg, f"/projects/{cfg.project_id}/endpoints/{ep}")["endpoint"].get("current_state")
        if state == "idle":
            return time.monotonic() - start
        time.sleep(20)
    return None


def timed_connect_with_retry(target, pooled=True, attempts=3):
    tries = []
    for n in range(1, attempts + 1):
        t0 = time.perf_counter()
        try:
            with target.connect(pooled=pooled) as conn:
                scalar(conn, "SELECT 1")
            tries.append(f"attempt {n}: ok in {(time.perf_counter() - t0) * 1000:.0f} ms")
            return True, tries
        except psycopg.OperationalError as exc:
            tries.append(f"attempt {n}: failed after {(time.perf_counter() - t0) * 1000:.0f} ms "
                         f"({str(exc).strip()[:80]})")
            time.sleep(2 * n)
    return False, tries


def task_wake(cfg, report, held=False):
    target_branch = preflight(cfg, report, "wake", discover=False)
    target = NeonTarget(cfg)
    suspend = target_branch.endpoint.get("suspend_timeout_seconds") or 300
    max_wait = suspend + 300
    report.add("wake", "waiting for scale-to-zero", "INFO", f"no queries; polling the Neon API up to {max_wait} s")
    waited = wait_for_idle(cfg, target_branch.ep, max_wait)
    if waited is None:
        report.add("wake", "compute suspended when idle", "FAIL", f"still active after {max_wait} s")
        return
    report.add("wake", "compute suspended when idle", "PASS", f"idle after {waited:.0f} s without traffic")
    ok, tries = timed_connect_with_retry(target)
    report.add("wake", "cold reconnect through the pooler (with retry)", "PASS" if ok else "FAIL", "; ".join(tries))
    ok, tries = timed_connect_with_retry(target, attempts=1)
    report.add("wake", "warm reconnect", "PASS" if ok else "FAIL", "; ".join(tries))
    if not held:
        return
    conn = target.connect()
    scalar(conn, "SELECT 1")
    report.add("wake", "holding one idle pooled connection", "INFO", f"up to {max_wait} s")
    waited = wait_for_idle(cfg, target_branch.ep, max_wait)
    if waited is None:
        report.add("wake", "suspend with an open idle connection", "INFO", "compute stayed active while held")
        conn.close()
        return
    try:
        scalar(conn, "SELECT 1")
        report.add("wake", "held connection after suspend", "INFO", "still usable")
    except psycopg.Error as exc:
        report.add("wake", "held connection after suspend", "INFO", f"broken ({type(exc).__name__}): clients must retry")
    finally:
        conn.close()
    ok, tries = timed_connect_with_retry(target)
    report.add("wake", "connection recovery after suspend", "PASS" if ok else "FAIL", "; ".join(tries))


# ------------------------------------------------------------------ task: usage (read-only)
def task_usage(cfg, report):
    preflight(cfg, report, "usage", discover=False)
    project = neon_api(cfg, f"/projects/{cfg.project_id}")["project"]
    with NeonTarget(cfg).connect() as conn:
        db_bytes = scalar(conn, "SELECT pg_database_size(current_database())")
        auth_bytes = scalar(conn, "SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0) FROM pg_class c "
                                  "JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'neon_auth'")
    storage = project.get("synthetic_storage_size") or 0
    active_s = project.get("active_time") or project.get("active_time_seconds") or 0
    compute_s = project.get("compute_time_seconds") or project.get("cpu_used_sec") or 0
    transfer = project.get("data_transfer_bytes") or 0
    report.add("usage", "this branch's database size", "INFO",
               f"{db_bytes / 1e6:.1f} MB (neon_auth schema {auth_bytes / 1e6:.2f} MB)")
    report.add("usage", "project storage vs Free limit", "INFO",
               f"{storage / 1e9:.3f} GB of {FREE_PLAN['storage_gb']} GB (all branches)")
    report.add("usage", "project compute this period", "INFO",
               f"active {active_s / 3600:.2f} h, compute_time {compute_s / 3600:.2f} h; "
               f"Free allowance {FREE_PLAN['cu_hours_month']} CU-hours/month for the whole project "
               f"(= {FREE_PLAN['cu_hours_month'] / 0.25:.0f} h at 0.25 CU)")
    report.add("usage", "project network transfer this period", "INFO",
               f"{transfer / 1e9:.3f} GB of {FREE_PLAN['egress_gb_month']} GB/month")
    report.add("usage", "raw consumption fields from the Neon API", "INFO",
               json.dumps({k: v for k, v in project.items() if any(s in k for s in ("time", "size", "transfer", "quota", "consumption"))})[:400])


# ------------------------------------------------------------------ tasks: setup / teardown
def apply_fixture(conn):
    missing = []
    for role in ("authenticated", "anonymous"):
        if not scalar(conn, "SELECT count(*) FROM pg_roles WHERE rolname = %s", (role,)):
            missing.append(f"role {role}")
    if not scalar(conn, "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
                        "WHERE n.nspname = 'auth' AND p.proname = 'user_id'"):
        missing.append("function auth.user_id()")
    if missing:
        raise Blocked("enable the Data API (Neon Auth provider) on phase9-development first (missing: "
                      + ", ".join(missing) + ")")
    if scalar(conn, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'feas\\_%'"):
        raise Blocked("feas_* objects already exist: run `teardown` first")
    with conn.transaction():
        conn.execute((HERE / "fixture.sql").read_text(encoding="utf-8"))


def task_setup(cfg, report):
    preflight(cfg, report, "setup", discover=False)
    with NeonTarget(cfg).connect(pooled=False) as conn:  # DDL over the direct (migration) connection
        apply_fixture(conn)
    report.add("setup", "fixture applied (feas_* objects only)", "PASS",
               "if the Data API later returns 404 for feas_*, refresh its schema cache in the Console")


def task_teardown(cfg, report, purge_auth_users=False):
    preflight(cfg, report, "teardown", discover=False)
    with NeonTarget(cfg).connect(pooled=False) as conn:
        with conn.transaction():
            conn.execute((HERE / "teardown.sql").read_text(encoding="utf-8"))
        report.add("teardown", "feas_* objects dropped", "PASS")
        if purge_auth_users:
            with conn.transaction():
                ids = [r[0] for r in conn.execute(
                    'SELECT id FROM neon_auth."user" WHERE email LIKE %s', (TEST_EMAIL_PATTERN,)).fetchall()]
                for table in ("session", "account"):
                    conn.execute(f'DELETE FROM neon_auth."{table}" WHERE "userId" = ANY(%s)', (ids,))
                conn.execute('DELETE FROM neon_auth."user" WHERE id = ANY(%s)', (ids,))
            report.add("teardown", "synthetic auth users purged", "PASS", f"{len(ids)} users matching {TEST_EMAIL_PATTERN}")


# ------------------------------------------------------------------ task: atomic
def run_parallel(target, n, sql, params):
    """Run the same statement on n separate pooled connections released together."""
    barrier = threading.Barrier(n)
    results, errors = [], []
    lock = threading.Lock()

    def worker():
        try:
            with target.connect() as conn:
                barrier.wait(timeout=60)
                value = scalar(conn, sql, params)
            with lock:
                results.append(value)
        except Exception as exc:  # recorded, never swallowed
            with lock:
                errors.append(f"{type(exc).__name__}: {exc}")

    threads = [threading.Thread(target=worker) for _ in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(120)
    return results, errors


NEW_ATTEMPT = "INSERT INTO feas_attempts (user_id, deadline) VALUES (%s, now() + %s::interval) RETURNING id"


def atomic_checks(target, report, task="atomic"):
    run = secrets.token_hex(4)
    u1 = f"feas-{run}-u1"
    with target.connect() as owner:
        # ---------- purchase: parallel duplicate webhooks -> exactly one entitlement
        order = f"order_feas_{run}"
        order_id = scalar(owner, "INSERT INTO feas_orders (user_id, razorpay_order_id, amount_paise) "
                                 "VALUES (%s, %s, 149900) RETURNING id", (u1, order))
        results, errors = run_parallel(
            target, 8, "SELECT feas_private.verify_and_grant(%s, %s, 149900, 'INR')", (order, f"pay_{run}_1"))
        counts = collections.Counter(results)
        grants = scalar(owner, "SELECT count(*) FROM feas_entitlements WHERE order_id = %s", (order_id,))
        status_row = owner.execute("SELECT status, razorpay_payment_id IS NOT NULL FROM feas_orders WHERE id = %s",
                                   (order_id,)).fetchone()
        ok = counts == {"verified": 1, "duplicate": 7} and grants == 1 and status_row == ("verified", True) and not errors
        report.add(task, "8 concurrent identical webhooks -> exactly one grant, order verified atomically",
                   "PASS" if ok else "FAIL",
                   f"outcomes={dict(counts)} entitlements={grants} order={status_row} errors={errors[:2]}")

        outcome = scalar(owner, "SELECT feas_private.verify_and_grant(%s, %s, 149900, 'INR')", (order, f"pay_{run}_2"))
        anomalies = scalar(owner, "SELECT count(*) FROM feas_payment_anomalies WHERE order_id = %s", (order_id,))
        report.add(task, "second payment on a verified order -> conflict + audit row, no second grant",
                   "PASS" if outcome == "conflict" and anomalies == 1 else "FAIL",
                   f"outcome={outcome} anomalies={anomalies}")

        order2 = f"order_feas_{run}_b"
        order2_id = scalar(owner, "INSERT INTO feas_orders (user_id, razorpay_order_id, amount_paise) "
                                  "VALUES (%s, %s, 9900) RETURNING id", (u1, order2))
        wrong = scalar(owner, "SELECT feas_private.verify_and_grant(%s, %s, 100, 'INR')", (order2, f"pay_{run}_3"))
        currency = scalar(owner, "SELECT feas_private.verify_and_grant(%s, %s, 9900, 'USD')", (order2, f"pay_{run}_4"))
        unknown = scalar(owner, "SELECT feas_private.verify_and_grant(%s, %s, 100, 'INR')", ("order_missing", "pay_x"))
        grants2 = scalar(owner, "SELECT count(*) FROM feas_entitlements WHERE order_id = %s", (order2_id,))
        ok = (wrong, currency, unknown, grants2) == ("amount_mismatch", "currency_mismatch", "unknown_order", 0)
        report.add(task, "wrong amount / wrong currency / unknown order grant nothing", "PASS" if ok else "FAIL",
                   f"amount={wrong} currency={currency} unknown={unknown} entitlements={grants2}")

        # ---------- exam: autosave arriving while submit holds the row lock
        race = scalar(owner, NEW_ATTEMPT, (u1, "10 minutes"))
        holder = target.connect()
        saver_result = {}
        try:
            with holder.transaction():
                holder.execute("SELECT id FROM feas_attempts WHERE id = %s FOR UPDATE", (race,))

                def autosave():
                    with target.connect() as conn:
                        saver_result["value"] = scalar(
                            conn, "SELECT feas_private.save_answer_core(%s, %s, 1, 'A')", (u1, race))

                saver = threading.Thread(target=autosave)
                saver.start()
                waited = False
                for _ in range(50):
                    if scalar(owner, "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
                                     "AND query ILIKE %s AND pid <> pg_backend_pid()", ("%save_answer_core%",)):
                        waited = True
                        break
                    time.sleep(0.1)
                holder.execute("SELECT feas_private.submit_core(%s, %s)", (u1, race))
            saver.join(60)
        finally:
            holder.close()
        stored = scalar(owner, "SELECT count(*) FROM feas_attempt_answers WHERE attempt_id = %s", (race,))
        ok = waited and saver_result.get("value") == "already_submitted" and stored == 0
        report.add(task, "autosave waits for submit's row lock, then is refused", "PASS" if ok else "FAIL",
                   f"observed_lock_wait={waited} autosave={saver_result.get('value')} answers_stored={stored}")

        # ---------- exam: authoritative deadline (server clock, under the lock)
        late = scalar(owner, NEW_ATTEMPT, (u1, "-1 second"))
        first = scalar(owner, "SELECT feas_private.save_answer_core(%s, %s, 1, 'A')", (u1, late))
        second = scalar(owner, "SELECT feas_private.save_answer_core(%s, %s, 2, 'B')", (u1, late))
        finalized = scalar(owner, "SELECT submitted_at IS NOT NULL FROM feas_attempts WHERE id = %s", (late,))
        ok = (first, second, finalized) == ("deadline_passed", "already_submitted", True)
        report.add(task, "save after the deadline finalizes; later saves refused", "PASS" if ok else "FAIL",
                   f"first={first} second={second} finalized={finalized}")

        # ---------- exam: concurrent double submit -> one stored score
        twice = scalar(owner, NEW_ATTEMPT, (u1, "10 minutes"))
        scalar(owner, "SELECT feas_private.save_answer_core(%s, %s, 1, 'A')", (u1, twice))  # correct
        scalar(owner, "SELECT feas_private.save_answer_core(%s, %s, 3, 'A')", (u1, twice))  # wrong
        results, errors = run_parallel(target, 2, "SELECT feas_private.submit_core(%s, %s)", (u1, twice))
        again = scalar(owner, "SELECT feas_private.submit_core(%s, %s)", (u1, twice))
        ok = results == [1, 1] and again == 1 and not errors
        report.add(task, "two concurrent submits -> identical stored score", "PASS" if ok else "FAIL",
                   f"scores={results} resubmit={again} errors={errors[:2]}")


def task_atomic(cfg, report):
    preflight(cfg, report, "atomic", discover=False)
    atomic_checks(NeonTarget(cfg), report)


# ------------------------------------------------------------------ HTTP helpers
def http(method, url, body=None, headers=None, timeout=25):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method,
                                     headers={"User-Agent": USER_AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.headers, _json(response.read())
    except urllib.error.HTTPError as exc:
        return exc.code, exc.headers, _json(exc.read())
    except urllib.error.URLError as exc:
        return 0, {}, {"_error": str(exc.reason)}


def _json(raw):
    try:
        return json.loads(raw or b"null")
    except ValueError:
        return {"_raw": raw[:200].decode("utf-8", "replace")}


class AuthBrowser:
    """One cookie jar = one 'browser'. Talks to the branch's Neon Auth REST API."""

    def __init__(self, cfg):
        self.base = cfg.auth_url
        self.origin = cfg.test_origin
        self.cookies = {}

    def call(self, method, path, body=None):
        headers = {"Accept": "application/json", "Origin": self.origin}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if self.cookies:
            headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
        status, response_headers, data = http(method, f"{self.base}{path}", body, headers)
        for cookie in (response_headers.get_all("Set-Cookie") if hasattr(response_headers, "get_all") else None) or []:
            name, _, rest = cookie.partition("=")
            value = rest.split(";", 1)[0]
            remember_secret(value)
            if value:
                self.cookies[name.strip()] = value
            else:
                self.cookies.pop(name.strip(), None)
        return status, response_headers, data

    def session(self):
        status, _, data = self.call("GET", "/get-session")
        return data.get("session") if status == 200 and isinstance(data, dict) else None

    def jwt(self):
        _, headers, _ = self.call("GET", "/get-session")
        token = headers.get("set-auth-jwt") if hasattr(headers, "get") else None
        if not token:
            _, _, data = self.call("GET", "/token")
            token = data.get("token") if isinstance(data, dict) else None
        if token:
            remember_secret(token)
        return token


@dataclass
class TestUser:
    browser: AuthBrowser
    id: str
    email: str
    password: str  # in memory only; registered with redact()
    token: str = ""
    nonce: str = ""


def mark_verified_for_test(cfg, email):
    """TEST FIXTURE SHORTCUT on phase9-development only: the verification e-mail goes to an
    undeliverable @example.com inbox, so downstream tests mark the synthetic user verified in SQL.
    Verification itself is tested separately (unverified sign-in must be refused)."""
    with NeonTarget(cfg).connect() as conn:
        conn.execute('UPDATE neon_auth."user" SET "emailVerified" = true WHERE email = %s AND email LIKE %s',
                     (email, TEST_EMAIL_PATTERN))


def sign_in(cfg, email, password):
    browser = AuthBrowser(cfg)
    status, _, data = browser.call("POST", "/sign-in/email", {"email": email, "password": password})
    return browser, status, data


def new_test_user(cfg, report, task, label, verify_via_sql=True):
    """Register a synthetic @example.com user and return a signed-in TestUser."""
    run = secrets.token_hex(4)
    email = f"psu-feas-{run}-{label}@{TEST_EMAIL_DOMAIN}"
    password = "Feas-" + secrets.token_urlsafe(18)
    remember_secret(password)
    browser = AuthBrowser(cfg)
    status, _, data = browser.call("POST", "/sign-up/email",
                                   {"email": email, "password": password, "name": f"Feasibility {label}"})
    if status == 0:
        raise Blocked(f"Neon Auth unreachable: {data}")
    if status == 404:
        raise Blocked("Neon Auth sign-up endpoint not found: check the discovered NEON_AUTH_URL")
    if status == 403 and "origin" in json.dumps(data).lower():
        raise Blocked(f"Neon Auth rejected Origin {cfg.test_origin!r}: add it as a trusted domain on phase9-development")
    if status >= 400:
        raise Blocked(f"sign-up failed: HTTP {status} {json.dumps(data)[:160]}")
    browser, status, data = sign_in(cfg, email, password)
    if status == 403 and verify_via_sql:
        mark_verified_for_test(cfg, email)
        browser, status, data = sign_in(cfg, email, password)
    if status >= 400:
        raise Blocked(f"sign-in failed: HTTP {status} {json.dumps(data)[:160]}")
    user_id = ((data or {}).get("user") or {}).get("id")
    return TestUser(browser=browser, id=user_id, email=email, password=password)


def verify_jwt(cfg, token):
    import jwt as pyjwt

    header = pyjwt.get_unverified_header(token)
    client = pyjwt.PyJWKClient(f"{cfg.auth_url}/.well-known/jwks.json", headers={"User-Agent": USER_AGENT})
    key = client.get_signing_key_from_jwt(token)
    claims = pyjwt.decode(token, key.key, algorithms=[header["alg"]], options={"verify_aud": False})
    return header, claims


# ------------------------------------------------------------------ task: auth
def task_auth(cfg, report):
    target_branch = preflight(cfg, report, "auth")
    cfg.require("auth_url", "test_origin")
    ep_settings = target_branch.auth.get("_settings", {}).get("email_and_password", {})
    verification_required = bool(re.search(r'"require_email_verification":\s*true|"email_verification[^"]*":\s*true',
                                            json.dumps(ep_settings)))
    report.add("auth", "email verification setting", "INFO",
               f"required={verification_required} (from Neon API email_and_password: {json.dumps(ep_settings)[:160]})")

    # 1. Registration + verification gate
    run = secrets.token_hex(4)
    email = f"psu-feas-{run}-reg@{TEST_EMAIL_DOMAIN}"
    password = "Feas-" + secrets.token_urlsafe(18)
    remember_secret(password)
    reg = AuthBrowser(cfg)
    status, _, data = reg.call("POST", "/sign-up/email", {"email": email, "password": password, "name": "Feasibility reg"})
    if status >= 400:
        raise Blocked(f"sign-up failed: HTTP {status} {json.dumps(data)[:160]}")
    report.add("auth", "email registration", "PASS", f"HTTP {status} for {email}")
    _, status, data = sign_in(cfg, email, password)
    if verification_required:
        report.add("auth", "unverified e-mail cannot sign in", "PASS" if status >= 400 else "FAIL",
                   f"HTTP {status} {json.dumps(data)[:100]}")
        with NeonTarget(cfg).connect() as conn:
            rows = conn.execute('SELECT identifier FROM neon_auth."verification" WHERE identifier ILIKE %s '
                                'OR value ILIKE %s', (f"%{email}%", f"%{email}%")).fetchall()
        report.add("auth", "verification link completion", "BLOCKED",
                   f"needs a real inbox (verification e-mail to {TEST_EMAIL_DOMAIN}); "
                   f"stored verification rows for this e-mail: {len(rows)}")
        mark_verified_for_test(cfg, email)
    else:
        report.add("auth", "unverified e-mail cannot sign in", "FAIL",
                   "email verification is OFF on this branch: D19 requires it; enable it (the harness copes)")
    browser, status, data = sign_in(cfg, email, password)
    user_id = ((data or {}).get("user") or {}).get("id")
    report.add("auth", "login with e-mail + password", "PASS" if status == 200 and user_id else "FAIL", f"HTTP {status}")
    _, status, _ = sign_in(cfg, email, password + "x")
    report.add("auth", "wrong password refused", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")

    # 2. Session + JWT
    session = browser.session()
    report.add("auth", "http-only cookie session established", "PASS" if session else "FAIL",
               f"session fields: {sorted((session or {}).keys())}")
    token = browser.jwt()
    if token:
        header, claims = verify_jwt(cfg, token)
        report.add("auth", "JWT signature verified against the branch JWKS", "PASS",
                   f"alg={header.get('alg')} claims={sorted(claims)} lifetime={claims.get('exp', 0) - claims.get('iat', 0)} s")
        report.add("auth", "JWT sub == signed-in user", "PASS" if claims.get("sub") == user_id else "FAIL")
        sid = [c for c in SESSION_ID_CLAIMS if c in claims]
        report.add("auth", "session-id claim in JWT", "INFO",
                   f"found {sid}" if sid else "none: single-session must use the app nonce (see `session`)")
    else:
        report.add("auth", "JWT issued", "FAIL", "neither set-auth-jwt nor /token returned a JWT")
    with NeonTarget(cfg).connect() as conn:
        n = scalar(conn, 'SELECT count(*) FROM neon_auth."session" WHERE "userId" = %s', (user_id,))
    report.add("auth", "session stored server-side in neon_auth.session", "PASS" if n >= 1 else "FAIL", f"{n} row(s)")

    # 3. Logout
    status, _, _ = browser.call("POST", "/sign-out", {})
    report.add("auth", "logout ends the session", "PASS" if status == 200 and not browser.session() else "FAIL",
               f"HTTP {status}")

    # 4. Password recovery
    status, _, data = AuthBrowser(cfg).call("POST", "/request-password-reset",
                                            {"email": email, "redirectTo": f"{cfg.test_origin}/reset"})
    report.add("auth", "password reset request accepted", "PASS" if status == 200 else "FAIL",
               f"HTTP {status} {json.dumps(data)[:100]}")
    with NeonTarget(cfg).connect() as conn:
        row = conn.execute('SELECT identifier FROM neon_auth."verification" WHERE value = %s '
                           'AND identifier LIKE %s ORDER BY "createdAt" DESC LIMIT 1',
                           (user_id, "reset-password:%")).fetchone()
    if not row:
        report.add("auth", "password reset completion", "BLOCKED",
                   "reset token not readable on the branch; needs a real inbox to complete")
    else:
        reset_token = row[0].split(":", 1)[1]
        remember_secret(reset_token)
        new_password = "Feas-" + secrets.token_urlsafe(18)
        remember_secret(new_password)
        status, _, _ = AuthBrowser(cfg).call("POST", "/reset-password", {"newPassword": new_password, "token": reset_token})
        _, old_status, _ = sign_in(cfg, email, password)
        _, new_status, _ = sign_in(cfg, email, new_password)
        ok = status == 200 and old_status >= 400 and new_status == 200
        report.add("auth", "password reset completes; old password stops working", "PASS" if ok else "FAIL",
                   f"reset HTTP {status}, old password HTTP {old_status}, new password HTTP {new_status} "
                   "(token read from the branch DB instead of an inbox)")

    # 5. Google OAuth
    providers = json.dumps(target_branch.auth.get("_settings", {}).get("oauth_providers", {}))
    status, _, data = AuthBrowser(cfg).call("POST", "/sign-in/social",
                                            {"provider": "google", "callbackURL": f"{cfg.test_origin}/auth/callback",
                                             "disableRedirect": True})
    url = data.get("url", "") if isinstance(data, dict) else ""
    host = urllib.parse.urlsplit(url).hostname or ""
    if status == 200 and host.endswith("accounts.google.com"):
        client = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).get("client_id", [""])[0]
        report.add("auth", "Google OAuth initiation", "PASS",
                   f"redirects to Google (client_id present={bool(client)}); providers={providers[:120]}")
    else:
        report.add("auth", "Google OAuth initiation", "BLOCKED",
                   f"HTTP {status}; providers={providers[:120]}: configure Google on phase9-development")
    report.add("auth", "Google OAuth completion + account linking", "UNTESTED",
               "needs the client's Google OAuth client and an interactive Google login")


# ------------------------------------------------------------------ Data API
class DataAPI:
    def __init__(self, cfg):
        self.base = cfg.data_api_url

    def call(self, method, path, token=None, nonce=None, body=None):
        headers = {"Accept": "application/json", "Prefer": "return=representation"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if nonce:
            headers["x-psu-session"] = str(nonce)
        status, _, data = http(method, f"{self.base}{path}", body, headers)
        if status == 404 and isinstance(data, dict) and str(data.get("code", "")).startswith("PGRST2"):
            raise Blocked("Data API cannot see feas_* objects: run `setup`, then refresh the schema cache")
        return status, data


def claim(api, user):
    """App sign-in step 2: claim the single active session; the newest claim wins."""
    if not user.token:
        user.token = user.browser.jwt()
        if not user.token:
            raise Blocked("no JWT from Neon Auth")
    status, nonce = api.call("POST", "/rpc/feas_claim_session", user.token, body={})
    if status != 200:
        raise Blocked(f"feas_claim_session failed: HTTP {status} {json.dumps(nonce)[:160]}")
    user.nonce = nonce
    return nonce


# ------------------------------------------------------------------ task: session
def task_session(cfg, report):
    preflight(cfg, report, "session")
    cfg.require("auth_url", "data_api_url", "test_origin")
    api = DataAPI(cfg)
    old = new_test_user(cfg, report, "session", "s")
    claim(api, old)
    status, _ = api.call("POST", "/rpc/feas_ping", old.token, old.nonce, body={})
    report.add("session", "first browser: protected call works", "PASS" if status == 200 else "FAIL", f"HTTP {status}")

    new_browser, status, data = sign_in(cfg, old.email, old.password)
    if status >= 400:
        raise Blocked(f"second sign-in failed: HTTP {status}")
    new = TestUser(browser=new_browser, id=old.id, email=old.email, password=old.password)
    claim(api, new)

    status, body = api.call("POST", "/rpc/feas_ping", old.token, old.nonce, body={})
    report.add("session", "app nonce: displaced browser refused on its next request",
               "PASS" if status >= 400 else "FAIL", f"HTTP {status} {json.dumps(body)[:100]}")
    status, rows = api.call("GET", "/feas_notes?select=id", old.token, old.nonce)
    report.add("session", "app nonce: displaced browser reads no protected rows",
               "PASS" if status >= 400 or rows == [] else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/rpc/feas_ping", new.token, new.nonce, body={})
    report.add("session", "app nonce: newest browser keeps working", "PASS" if status == 200 else "FAIL", f"HTTP {status}")

    status, _, _ = new.browser.call("POST", "/revoke-other-sessions", {})
    report.add("session", "Neon Auth revoke-other-sessions", "PASS" if status == 200 else "INFO", f"HTTP {status}")
    revoked = old.browser.session() is None
    report.add("session", "revoked cookie session no longer valid", "PASS" if revoked else "FAIL")
    try:
        _, claims = verify_jwt(cfg, old.token)
        report.add("session", "already-issued JWT after revocation", "INFO",
                   f"still valid ~{int(claims['exp'] - time.time())} s; the app nonce closes this window")
    except Exception as exc:
        report.add("session", "already-issued JWT after revocation", "INFO", f"no longer verifies ({type(exc).__name__})")


# ------------------------------------------------------------------ task: rls
def task_rls(cfg, report):
    preflight(cfg, report, "rls")
    cfg.require("auth_url", "data_api_url", "test_origin")
    api = DataAPI(cfg)
    alice = new_test_user(cfg, report, "rls", "alice")
    bob = new_test_user(cfg, report, "rls", "bob")
    claim(api, alice)
    claim(api, bob)
    ok = lambda s, rows=None: s >= 400 or rows == []  # noqa: E731  refused or empty

    status, rows = api.call("GET", "/feas_notes?select=*")
    report.add("rls", "anonymous read refused", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/feas_notes", body={"user_id": alice.id, "body": "anon"})
    report.add("rls", "anonymous write refused", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")

    status, _ = api.call("POST", "/feas_notes", alice.token, alice.nonce, {"user_id": alice.id, "body": "alice note"})
    report.add("rls", "student inserts own row", "PASS" if status == 201 else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/feas_notes", bob.token, bob.nonce, {"user_id": alice.id, "body": "forged"})
    report.add("rls", "student cannot write a row for another student", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")
    status, rows = api.call("GET", "/feas_notes?select=user_id,body", bob.token, bob.nonce)
    report.add("rls", "student-to-student isolation (read)", "PASS" if status == 200 and rows == [] else "FAIL",
               f"HTTP {status}")
    status, rows = api.call("PATCH", f"/feas_notes?user_id=eq.{alice.id}", bob.token, bob.nonce, {"body": "hijack"})
    report.add("rls", "student-to-student isolation (update)", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")
    status, rows = api.call("GET", "/feas_notes?select=body", alice.token, alice.nonce)
    report.add("rls", "owner's row intact", "PASS" if rows == [{"body": "alice note"}] else "FAIL", f"HTTP {status}")

    # Purchase authorization: premium content only with an active entitlement.
    status, rows = api.call("GET", "/feas_content?select=body", alice.token, alice.nonce)
    report.add("rls", "no purchase -> no premium content", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/feas_entitlements", alice.token, alice.nonce,
                         {"user_id": alice.id, "course_code": "COURSE-A", "expires_at": "2099-01-01T00:00:00Z", "order_id": 1})
    report.add("rls", "student cannot self-grant an entitlement", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/rpc/verify_and_grant", alice.token, alice.nonce,
                         {"p_order": "x", "p_payment": "y", "p_amount": 1, "p_currency": "INR"})
    report.add("rls", "server-only payment function not callable", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")
    with NeonTarget(cfg).connect() as conn:
        order = f"order_feas_rls_{secrets.token_hex(4)}"
        conn.execute("INSERT INTO feas_orders (user_id, course_code, razorpay_order_id, amount_paise) "
                     "VALUES (%s, 'COURSE-A', %s, 149900)", (alice.id, order))
        granted = scalar(conn, "SELECT feas_private.verify_and_grant(%s, %s, 149900, 'INR')", (order, order + "_pay"))
    status, rows = api.call("GET", "/feas_content?select=body", alice.token, alice.nonce)
    report.add("rls", "after verified payment: only the purchased course's content",
               "PASS" if granted == "verified" and rows == [{"body": "premium chapter A"}] else "FAIL",
               f"grant={granted} HTTP {status} rows={rows}")
    status, rows = api.call("GET", "/feas_content?select=body", bob.token, bob.nonce)
    report.add("rls", "another student still sees no premium content", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")
    with NeonTarget(cfg).connect() as conn:
        conn.execute("UPDATE feas_entitlements SET expires_at = now() - interval '1 second' WHERE user_id = %s", (alice.id,))
    status, rows = api.call("GET", "/feas_content?select=body", alice.token, alice.nonce)
    report.add("rls", "expired entitlement -> content refused", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")

    # Previous Papers: fail closed until the eligible-course mapping is decided.
    status, rows = api.call("GET", "/feas_previous_papers?select=title", alice.token, alice.nonce)
    report.add("rls", "Previous Papers fail closed (no approved mapping)", "PASS" if ok(status, rows) else "FAIL",
               f"HTTP {status}")

    # Examination data protection.
    status, rows = api.call("GET", "/feas_answer_key?select=*", alice.token, alice.nonce)
    report.add("rls", "answer key unreadable by students", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")
    with NeonTarget(cfg).connect() as conn:
        attempt = scalar(conn, NEW_ATTEMPT, (alice.id, "10 minutes"))
    args = {"p_attempt": attempt, "p_question": 1, "p_selected": "A"}
    status, result = api.call("POST", "/rpc/feas_save_answer", alice.token, alice.nonce, args)
    report.add("rls", "owner autosave through RPC", "PASS" if result == "saved" else "FAIL", f"HTTP {status} {result}")
    status, result = api.call("POST", "/rpc/feas_save_answer", bob.token, bob.nonce, args)
    report.add("rls", "another student cannot write to the attempt", "PASS" if result == "not_found" else "FAIL",
               f"HTTP {status} {result}")
    status, rows = api.call("GET", f"/feas_attempts?id=eq.{attempt}&select=id", bob.token, bob.nonce)
    report.add("rls", "another student cannot read the attempt", "PASS" if ok(status, rows) else "FAIL", f"HTTP {status}")

    # Administrator protection: a server-side list, not a client claim.
    status, _ = api.call("POST", "/rpc/feas_admin_order_count", bob.token, bob.nonce, body={})
    report.add("rls", "student refused by admin function", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")
    status, _ = api.call("POST", "/feas_admins", bob.token, bob.nonce, {"user_id": bob.id})
    report.add("rls", "student cannot add themself as admin", "PASS" if status >= 400 else "FAIL", f"HTTP {status}")
    with NeonTarget(cfg).connect() as conn:
        conn.execute("INSERT INTO feas_admins (user_id) VALUES (%s)", (alice.id,))
    status, count = api.call("POST", "/rpc/feas_admin_order_count", alice.token, alice.nonce, body={})
    report.add("rls", "listed admin allowed", "PASS" if status == 200 and isinstance(count, int) else "FAIL",
               f"HTTP {status}")


# ------------------------------------------------------------------ task: perf
def percentile(values, p):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(round(p / 100 * (len(ordered) - 1))))]


def timed(fn, n):
    samples = []
    for _ in range(n):
        t0 = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - t0) * 1000)
    return samples


def task_perf(cfg, report, n=30):
    preflight(cfg, report, "perf")
    target = NeonTarget(cfg)
    run = secrets.token_hex(4)
    user = f"feas-{run}-perf"
    report.add("perf", "method", "INFO",
               f"{n} sequential samples per operation from this machine to the branch region; warm compute")
    with target.connect() as conn:
        attempt = scalar(conn, NEW_ATTEMPT, (user, "1 hour"))
        counter = iter(range(10**6))
        ops = {
            "SELECT 1 (round trip)": lambda: scalar(conn, "SELECT 1"),
            "indexed read (entitlement lookup)": lambda: conn.execute(
                "SELECT 1 FROM feas_entitlements WHERE user_id = %s AND course_code = 'COURSE-A' AND expires_at > now()",
                (user,)).fetchall(),
            "autosave (locked upsert)": lambda: scalar(
                conn, "SELECT feas_private.save_answer_core(%s, %s, 1, 'B')", (user, attempt)),
            "payment grant (order + locked verify)": lambda: (
                lambda o: (conn.execute("INSERT INTO feas_orders (user_id, razorpay_order_id, amount_paise) "
                                        "VALUES (%s, %s, 100)", (user, o)),
                           scalar(conn, "SELECT feas_private.verify_and_grant(%s, %s, 100, 'INR')", (o, o + "p"))))(
                f"order_perf_{run}_{next(counter)}"),
        }
        for label, fn in ops.items():
            s = timed(fn, n)
            report.add("perf", label, "INFO",
                       f"p50 {statistics.median(s):.0f} ms, p95 {percentile(s, 95):.0f} ms, max {max(s):.0f} ms")
    s = timed(lambda: target.connect().close(), 10)
    report.add("perf", "new pooled TLS connection", "INFO", f"p50 {statistics.median(s):.0f} ms, max {max(s):.0f} ms")
    try:
        api = DataAPI(cfg)
        u = new_test_user(cfg, report, "perf", "p")
        claim(api, u)
        s = timed(lambda: api.call("POST", "/rpc/feas_ping", u.token, u.nonce, body={}), n)
        report.add("perf", "Data API RPC (JWT + RLS + nonce)", "INFO",
                   f"p50 {statistics.median(s):.0f} ms, p95 {percentile(s, 95):.0f} ms")
    except Blocked as exc:
        report.add("perf", "Data API RPC", "BLOCKED", str(exc))


# ------------------------------------------------------------------ local self-test (NOT Neon evidence)
LOCAL_STUBS = """
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('feas.user_id', true), '') $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anonymous;
GRANT EXECUTE ON FUNCTION auth.user_id() TO authenticated, anonymous;
"""


def sql_rls_checks(conn, report):
    """RLS emulation for the self-test: SET ROLE authenticated + stubbed identity/header."""

    def as_user(user, nonce):
        conn.execute("SET ROLE authenticated")
        conn.execute("SELECT set_config('feas.user_id', %s, false)", (user,))
        conn.execute("SELECT set_config('request.headers', %s, false)", (json.dumps({"x-psu-session": nonce or ""}),))

    def refused(sql, params=None):
        try:
            with conn.transaction():
                rows = conn.execute(sql, params).fetchall() if sql.lstrip().upper().startswith("SELECT") else conn.execute(sql, params)
            return rows == [] if isinstance(rows, list) else False
        except psycopg.Error:
            return True

    as_user("alice", None)
    nonce_a1 = str(scalar(conn, "SELECT feas_claim_session()"))
    as_user("alice", nonce_a1)
    conn.execute("INSERT INTO feas_notes (user_id, body) VALUES ('alice', 'a1')")
    as_user("bob", None)
    nonce_b = str(scalar(conn, "SELECT feas_claim_session()"))
    as_user("bob", nonce_b)
    report.add("selftest", "RLS: student-to-student isolation", "PASS" if scalar(conn, "SELECT count(*) FROM feas_notes") == 0 else "FAIL")
    report.add("selftest", "RLS: forged owner insert refused",
               "PASS" if refused("INSERT INTO feas_notes (user_id, body) VALUES ('alice', 'forged')") else "FAIL")
    report.add("selftest", "answer key unreadable", "PASS" if refused("SELECT * FROM feas_answer_key") else "FAIL")
    report.add("selftest", "payment function not executable by students",
               "PASS" if refused("SELECT feas_private.verify_and_grant('x', 'y', 1, 'INR')") else "FAIL")
    report.add("selftest", "no purchase -> no premium content", "PASS" if refused("SELECT * FROM feas_content") else "FAIL")
    report.add("selftest", "Previous Papers fail closed", "PASS" if refused("SELECT * FROM feas_previous_papers") else "FAIL")
    report.add("selftest", "student refused by admin function",
               "PASS" if refused("SELECT feas_admin_order_count()") else "FAIL")
    report.add("selftest", "student cannot add themself as admin",
               "PASS" if refused("INSERT INTO feas_admins (user_id) VALUES ('bob')") else "FAIL")
    conn.execute("RESET ROLE")
    order = f"order_self_{secrets.token_hex(3)}"
    conn.execute("INSERT INTO feas_orders (user_id, course_code, razorpay_order_id, amount_paise) "
                 "VALUES ('bob', 'COURSE-B', %s, 500)", (order,))
    scalar(conn, "SELECT feas_private.verify_and_grant(%s, %s, 500, 'INR')", (order, order + "p"))
    conn.execute("INSERT INTO feas_admins (user_id) VALUES ('alice')")
    as_user("bob", nonce_b)
    bodies = [r[0] for r in conn.execute("SELECT body FROM feas_content").fetchall()]
    report.add("selftest", "after verified payment: only the purchased course's content",
               "PASS" if bodies == ["premium chapter B"] else "FAIL", f"rows={bodies}")
    report.add("selftest", "Previous Papers still fail closed for a paying student",
               "PASS" if refused("SELECT * FROM feas_previous_papers") else "FAIL")
    conn.execute("RESET ROLE")
    conn.execute("UPDATE feas_entitlements SET expires_at = now() - interval '1 second' WHERE user_id = 'bob'")
    as_user("bob", nonce_b)
    report.add("selftest", "expired entitlement -> content refused", "PASS" if refused("SELECT * FROM feas_content") else "FAIL")

    as_user("alice", None)
    nonce_a2 = str(scalar(conn, "SELECT feas_claim_session()"))
    as_user("alice", nonce_a2)
    admin_ok = not refused("SELECT feas_admin_order_count()")
    report.add("selftest", "listed admin allowed", "PASS" if admin_ok else "FAIL")
    as_user("alice", nonce_a1)
    stale_rows = scalar(conn, "SELECT count(*) FROM feas_notes")
    stale_ping = "refused" if refused("SELECT feas_ping()") else "allowed"
    as_user("alice", nonce_a2)
    fresh = scalar(conn, "SELECT count(*) FROM feas_notes")
    ok = stale_rows == 0 and stale_ping == "refused" and fresh == 1
    report.add("selftest", "session nonce: newest wins, old tab refused", "PASS" if ok else "FAIL",
               f"old tab rows={stale_rows} ping={stale_ping}; new tab rows={fresh}")
    conn.execute("RESET ROLE")


def task_selftest_local(dsn, report):
    host = conninfo_to_dict(dsn).get("host", "")
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise Unsafe("selftest-local only runs against a local Postgres (127.0.0.1/localhost)")
    remember_secret(conninfo_to_dict(dsn).get("password", ""))
    report.add("selftest", "LOCAL HARNESS SELF-TEST", "INFO", "validates this harness only; it is NOT Neon evidence")
    dbname = f"feas_selftest_{secrets.token_hex(4)}"
    created_roles = []
    with psycopg.connect(dsn, autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{dbname}"')
        for role in ("authenticated", "anonymous"):
            if not scalar(admin, "SELECT count(*) FROM pg_roles WHERE rolname = %s", (role,)):
                admin.execute(f'CREATE ROLE "{role}" NOLOGIN')
                created_roles.append(role)
    try:
        target = LocalTarget(make_conninfo(dsn, dbname=dbname))
        with target.connect() as conn:
            conn.execute(LOCAL_STUBS)
            apply_fixture(conn)
            report.add("selftest", "fixture applies cleanly", "PASS", "Postgres " + scalar(conn, "SHOW server_version"))
        atomic_checks(target, report, task="selftest")
        with target.connect() as conn:
            sql_rls_checks(conn, report)
            conn.execute((HERE / "teardown.sql").read_text(encoding="utf-8"))
            left = scalar(conn, "SELECT count(*) FROM pg_class WHERE relname LIKE 'feas\\_%'")
            report.add("selftest", "teardown removes every feas_* object", "PASS" if left == 0 else "FAIL", f"{left} left")
    finally:
        with psycopg.connect(dsn, autocommit=True) as admin:
            admin.execute(f'DROP DATABASE IF EXISTS "{dbname}" WITH (FORCE)')
            for role in created_roles:
                admin.execute(f'DROP ROLE IF EXISTS "{role}"')


# ------------------------------------------------------------------ CLI
TASKS = ("preflight", "wake", "usage", "setup", "atomic", "auth", "session", "rls", "perf", "teardown",
         "selftest-local")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", choices=TASKS)
    parser.add_argument("--env-file", help=f"KEY=VALUE file (default: {DEFAULT_ENV_FILE.name} if present)")
    parser.add_argument("--held", action="store_true", help="wake: also hold a connection across a suspend")
    parser.add_argument("--purge-auth-test-users", action="store_true",
                        help=f"teardown: delete {TEST_EMAIL_PATTERN} users from neon_auth")
    parser.add_argument("--local-dsn", help="selftest-local: local Postgres admin DSN (127.0.0.1 only)")
    parser.add_argument("--json-out", help="also write the results as JSON to this path")
    args = parser.parse_args(argv)

    env_file = args.env_file or (DEFAULT_ENV_FILE if DEFAULT_ENV_FILE.exists() else None)
    if env_file:
        load_env_file(env_file)
    report = Report()
    try:
        if args.task == "selftest-local":
            if not args.local_dsn:
                raise Blocked("--local-dsn is required")
            task_selftest_local(args.local_dsn, report)
        else:
            cfg = Config.from_env()
            {
                "preflight": lambda: task_preflight(cfg, report),
                "wake": lambda: task_wake(cfg, report, held=args.held),
                "usage": lambda: task_usage(cfg, report),
                "setup": lambda: task_setup(cfg, report),
                "atomic": lambda: task_atomic(cfg, report),
                "auth": lambda: task_auth(cfg, report),
                "session": lambda: task_session(cfg, report),
                "rls": lambda: task_rls(cfg, report),
                "perf": lambda: task_perf(cfg, report),
                "teardown": lambda: task_teardown(cfg, report, args.purge_auth_test_users),
            }[args.task]()
    except Unsafe as exc:
        report.add(args.task, "REFUSED", "UNSAFE", str(exc))
    except Blocked as exc:
        report.add(args.task, "could not run", "BLOCKED", str(exc))
    except Exception as exc:  # reported, redacted
        report.add(args.task, "unexpected error", "ERROR", f"{type(exc).__name__}: {exc}")
    counts = report.summary()
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(report.rows, indent=2), encoding="utf-8")
    return 0 if counts and set(counts) <= {"PASS", "INFO"} else 1


if __name__ == "__main__":
    sys.exit(main())
