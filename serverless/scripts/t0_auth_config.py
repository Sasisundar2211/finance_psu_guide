"""T0 step 1 (read-only): dump the managed Neon Auth configuration of the dev branch.

Uses neon_dev.py's branch guard (phase9-development only), then GETs the documented
read endpoints (neon.com/docs/auth/guides/manage-auth-api) and prints them with every
value whose key looks secret replaced by "<redacted>". Nothing is changed.

    python serverless/scripts/t0_auth_config.py > tasks/evidence/t0-2026-09-29/auth-config.json
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

SECRET = re.compile(r"secret|password|token|key|credential|smtp_pass|client_id|username|project_id", re.I)
READ_ENDPOINTS = ["", "/email_and_password", "/email_provider", "/plugins", "/allow_localhost"]


def redact(value):
    if isinstance(value, dict):
        return {k: ("<redacted>" if SECRET.search(k) and not isinstance(v, (bool, dict, list)) else redact(v))
                for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v) for v in value]
    return value


def main():
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)  # exits UNSAFE unless phase9-development
    base = f"/projects/{env['NEON_PROJECT_ID']}/branches/{branch['id']}/auth"
    out = {"branch": branch["name"]}
    for suffix in READ_ENDPOINTS:
        try:
            out[f"GET auth{suffix}"] = redact(neon_dev.neon_api(env, base + suffix))
        except SystemExit as exc:  # neon_api raises SystemExit on HTTP errors
            out[f"GET auth{suffix}"] = {"error": str(exc)}
    print(json.dumps(out, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
