"""READ ONLY post-deploy check (security audit R1, 2026-10-26): what Cloudflare bound for PRODUCTION.

    python check_live_flag.py [expected-commit-sha]

Prints only: the plain-text RAZORPAY_ALLOW_LIVE value of the Pages project's production config, the commit of the
current production deployment, and the variable NAMES/TYPES (secret values are never requested or printed).
Exit 0 only when RAZORPAY_ALLOW_LIVE == "false" (and, if given, the deployment commit starts with the expected SHA).
Uses the local wrangler OAuth token (read from wrangler's config file, never printed).
"""
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.request

PROJECT = "finance-psu-guide"


def api(path, token):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4" + path,
                                 headers={"Authorization": "Bearer " + token, "User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)["result"]


def main(argv):
    expected = argv[1] if len(argv) > 1 else ""
    cfg = pathlib.Path.home() / "Library/Preferences/.wrangler/config/default.toml"
    # whoami first: it refreshes an expired OAuth token and rewrites the config file, which is read afterwards.
    who = subprocess.run("npx wrangler whoami", shell=True, capture_output=True, text=True, timeout=90).stdout
    account = re.search(r"\b[0-9a-f]{32}\b", who).group(0)
    token = re.search(r'oauth_token\s*=\s*"([^"]+)"', cfg.read_text()).group(1)
    project = api(f"/accounts/{account}/pages/projects/{PROJECT}", token)
    deps = api(f"/accounts/{account}/pages/projects/{PROJECT}/deployments?env=production&per_page=1", token)
    token = None
    env = (project.get("deployment_configs", {}).get("production", {}) or {}).get("env_vars") or {}
    flag = env.get("RAZORPAY_ALLOW_LIVE", {})
    value = flag.get("value") if flag.get("type") == "plain_text" else None
    commit = (deps[0].get("deployment_trigger") or {}).get("metadata", {}).get("commit_hash", "") if deps else ""
    print("production variables:", ", ".join(f"{k}({v.get('type')})" for k, v in sorted(env.items())))
    print(f"current production deployment: {deps[0]['id'] if deps else '-'} commit {commit or '-'}")
    print(f"RAZORPAY_ALLOW_LIVE = {json.dumps(value)}")
    # A full 40-character expectation must match exactly; a 7-character one is a prefix check, as before.
    ok = value == "false" and (not expected or (commit == expected if len(expected) == 40 else commit.startswith(expected)))
    print("OK: LIVE keys refused in production" if ok else "FAIL: production does not bind RAZORPAY_ALLOW_LIVE=\"false\""
          + (f" for commit {expected}" if expected else ""))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
