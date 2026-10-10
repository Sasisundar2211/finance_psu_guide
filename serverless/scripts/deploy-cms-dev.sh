#!/usr/bin/env bash
# Local deploy of the CURRENT COMMIT to the cms-dev Pages preview alias — development only.
# Enforces: branch guard → clean tree → tests → build → deploy. Any failure stops before deploy.
#
#   bash serverless/scripts/deploy-cms-dev.sh
#
# Needs: Docker PG 18 on 127.0.0.1:55432 (SQL suite), the venv python (PY, default ../.venv),
# wrangler logged in, and PUBLIC_NEON_DATA_API_URL in the git-ignored serverless/.env.neon.development
# (a public URL, not a secret). Only that one key is read from the file here.
set -euo pipefail
cd "$(dirname "$0")/.."
PY=${PY:-/d/financepsuguide/.venv/Scripts/python.exe}
step() { echo "== $*"; }

step "branch guard (phase9-development only)"
"$PY" scripts/neon_dev.py verify
ep=$("$PY" -c "import sys; sys.path.insert(0,'scripts'); import neon_dev as n; print(n.verify_branch(n.load_env())[0])")

step "clean tree (the deployed commit must be exactly what was tested)"
if [ -n "$(git status --porcelain -- . ':!public/static/js/config.js' ':!public/_headers')" ]; then
  git status --short -- .; echo "refusing: uncommitted changes under serverless/"; exit 1
fi
commit=$(git rev-parse --short HEAD)

url=$(sed -n 's/^PUBLIC_NEON_DATA_API_URL=//p' .env.neon.development | tr -d '\r"'"'" | head -1)
case "$url" in
  "https://$ep.apirest."*) ;;
  *) echo "refusing: PUBLIC_NEON_DATA_API_URL must be the Data API of the guarded endpoint $ep"; exit 1 ;;
esac

step "Preview secrets present (names only; D32 fails every covered sign-in closed without them)"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env preview 2>/dev/null | sed -n 's/^  - \([A-Z0-9_]*\):.*/\1/p')
for s in NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL D32_KEY_SECRET D32_DEVICE_SECRET; do
  echo "$names" | grep -qx "$s" || { echo "refusing: Preview secret $s is not set (the owner creates it, D30)"; exit 1; }
done

step "tests: vitest"
npm test
step "tests: SQL (throwaway local PG 18)"
PSU_TEST_PG_DSN=${PSU_TEST_PG_DSN:-postgresql://postgres:postgres@127.0.0.1:55432/postgres} "$PY" -m unittest discover -s db/tests
step "tests: branch-guard offline"
"$PY" -m unittest discover -s scripts -p "test_*.py"

step "build"
PUBLIC_NEON_DATA_API_URL="$url" PUBLIC_ANALYTICS_COLLECTION=on npm run build   # D38-3: preview collects (development DB)

step "deploy $commit → cms-dev"
npx wrangler pages deploy public --project-name finance-psu-guide --branch cms-dev --commit-hash "$commit"
