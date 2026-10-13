#!/usr/bin/env bash
# Deploy the D40 help site (separate origin) — static files ONLY. Runs wrangler from inside this folder: run from
# serverless/ it would bundle the main site's functions/ (/api/*) into the help project.
#   bash serverless/help-site/deploy.sh [branch]     (default main → https://finance-psu-help.pages.dev)
set -euo pipefail
cd "$(dirname "$0")"
[ ! -e functions ] && [ ! -e wrangler.toml ] || { echo "refusing: help-site must contain no functions/ or wrangler.toml"; exit 1; }
npx --prefix .. wrangler pages deploy . --project-name finance-psu-help --branch "${1:-main}" \
  --commit-hash "$(git rev-parse HEAD)" --commit-message "help-site $(git rev-parse --short HEAD)"
