"""T0: how does managed Neon Auth attribute sign-in requests for rate limiting? (dev only)

Small, stop-early probe approved 2026-09-29. It sends wrong-password `sign-in/email`
POSTs for throwaway, never-registered addresses (`t0-<run>-<role>@example.com`, a
reserved domain: no account is touched and no e-mail is sent) and records status and
retry headers.

- It sends at most --max requests per series and stops at the first 429.
- It never sets X-Forwarded-For, X-Real-IP or any other client-IP header.
- A second network is used only as a genuine second interface. Requests are bound to
  that interface's local address (e.g. phone USB tethering on mobile data), which is
  how the OS routes them; nothing is spoofed.

Paths:
  direct  POST <NEON_AUTH_BASE_URL>/sign-in/email (Neon Auth sees the client's own IP)
  proxy   POST <app>/api/auth/sign-in/email       (Neon Auth sees our Worker's egress IP)

Scenarios (run one per invocation; the script refuses to start within --cooldown s of
its previous run, so windows from earlier series cannot leak into the next one):
  s1           A direct until first 429
  s2           A proxy until first 429
  attribution  A direct until first 429, then immediately B direct x1, A proxy x1, B proxy x1

Evidence (sanitized: public IPs masked to the first two IPv4 octets) is appended to
tasks/evidence/t0-2026-09-29/probe.jsonl.

    python serverless/scripts/t0_probe.py s1 --a-bind 192.168.1.3
    python serverless/scripts/t0_probe.py attribution --a-bind 192.168.1.3 --b-bind 192.168.42.10
"""
import argparse
import http.client
import json
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "tasks" / "evidence" / "t0-2026-09-29"
LOG = EVIDENCE / "probe.jsonl"
APP = "https://cms-dev.finance-psu-guide.pages.dev"
# Header names worth keeping; values are not secret. Cookies are never recorded.
KEEP = ("x-retry-after", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset",
        "ratelimit", "ratelimit-policy", "server", "cf-ray", "x-neon-ret-request-id", "content-type")


def neon_auth_base():
    sys.path.insert(0, str(Path(__file__).parent))
    import neon_dev
    return neon_dev.load_env()["NEON_AUTH_BASE_URL"].rstrip("/")


def conn(url, bind):
    u = urlsplit(url)
    return http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=20, source_address=(bind, 0)), u


def masked_public_ip(bind):
    c, _ = conn("https://www.cloudflare.com/cdn-cgi/trace", bind)
    c.request("GET", "/cdn-cgi/trace")
    trace = dict(line.split("=", 1) for line in c.getresponse().read().decode().splitlines() if "=" in line)
    ip = trace.get("ip", "?")
    return {"public_ip_masked": ".".join(ip.split(".")[:2]) + ".x.x" if "." in ip else "ipv6-masked",
            "colo": trace.get("colo"), "loc": trace.get("loc")}


def sign_in(url, bind, email):
    c, u = conn(url, bind)
    body = json.dumps({"email": email, "password": "t0-wrong-password"})
    t0 = time.monotonic()
    c.request("POST", u.path, body=body, headers={
        "content-type": "application/json", "origin": APP, "user-agent": "psu-t0-probe/1"})
    r = c.getresponse()
    raw = r.read()[:300]
    try:
        err = json.loads(raw).get("code") or json.loads(raw).get("error")
    except (ValueError, AttributeError):
        err = "non-json"
    return {"status": r.status, "ms": round((time.monotonic() - t0) * 1000),
            "headers": {k: r.getheader(k) for k in KEEP if r.getheader(k) is not None}, "error": err}


def write(rec):
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))


def series(run, label, url, bind, email, maximum, start):
    """Send up to `maximum` sequential requests; stop at the first 429 (or non-401)."""
    for i in range(1, maximum + 1):
        res = sign_in(url, bind, email)
        write({"run": run, "series": label, "n": i, "t_ms": round((time.monotonic() - start) * 1000), **res})
        if res["status"] != 401:
            return res["status"]
    return 401


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("scenario", choices=["s1", "s2", "attribution"])
    ap.add_argument("--a-bind", required=True, help="local IPv4 of network A's interface")
    ap.add_argument("--b-bind", help="local IPv4 of network B's interface (attribution only)")
    ap.add_argument("--max", type=int, default=6)
    ap.add_argument("--cooldown", type=int, default=90)
    a = ap.parse_args()
    if a.scenario == "attribution" and not a.b_bind:
        ap.error("attribution needs --b-bind")
    if a.max > 8:
        ap.error("--max is capped at 8 (small probe, not a load test)")

    if LOG.exists():
        last = [json.loads(line) for line in LOG.read_text(encoding="utf-8").splitlines() if line.strip()]
        ends = [r["wall"] for r in last if "wall" in r]
        if ends and time.time() - max(ends) < a.cooldown:
            sys.exit(f"cooldown: wait {int(a.cooldown - (time.time() - max(ends)))} s more")

    base = neon_auth_base()
    direct, proxy = f"{base}/sign-in/email", f"{APP}/api/auth/sign-in/email"
    run = f"{a.scenario}-{uuid.uuid4().hex[:6]}"
    nets = {"A": masked_public_ip(a.a_bind)}
    if a.b_bind:
        nets["B"] = masked_public_ip(a.b_bind)
        if nets["A"]["public_ip_masked"] == nets["B"]["public_ip_masked"]:
            sys.exit(f"A and B look like the same network {nets}; not a genuine second network")
    write({"run": run, "event": "start", "networks": nets, "wall": time.time()})
    em = lambda role: f"t0-{run}-{role.lower()}@example.com"  # noqa: E731
    start = time.monotonic()

    if a.scenario == "s1":
        series(run, "A-direct", direct, a.a_bind, em("A"), a.max, start)
    elif a.scenario == "s2":
        series(run, "A-proxy", proxy, a.a_bind, em("A"), a.max, start)
    else:
        # s2 showed the proxied path does not reach a 429 within 8, so the limit is
        # reached on the direct path (A's own IP) and the other keys are probed once each.
        if series(run, "A-direct", direct, a.a_bind, em("A"), a.max, start) == 429:
            series(run, "B-direct", direct, a.b_bind, em("B"), 1, start)
            series(run, "A-proxy", proxy, a.a_bind, em("A2"), 1, start)
            series(run, "B-proxy", proxy, a.b_bind, em("B2"), 1, start)
        else:
            write({"run": run, "event": "no-429-within-max", "note": "B series skipped"})
    write({"run": run, "event": "end", "wall": time.time()})


if __name__ == "__main__":
    main()
