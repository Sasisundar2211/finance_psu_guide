#!/usr/bin/env bash
# DEVELOPMENT-ONLY launcher for the local client demo (Git Bash on Windows).
#
#   devtools/demo.sh setup   create/migrate/seed the isolated finance_psu_demo database
#   devtools/demo.sh start   run the local R2 stand-in + Django at http://127.0.0.1:8000
#   devtools/demo.sh pay ... demo_simulate_payment (labelled SIMULATION, see that command)
#   devtools/demo.sh manage ...  any manage.py command against the demo database
#
# Settings come from .env.demo (git-ignored by `.env.*`). On first use it is created
# with random, local-only values; nothing here is a real credential. The dev Postgres
# container (docker-compose.dev.yml) must be running.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${DEMO_PYTHON:-/d/financepsuguide/.venv/Scripts/python.exe}"
ENV_FILE="$ROOT/.env.demo"
R2_DIR="${HOME}/.finance_psu_demo_r2"

rand() { "$PY" -c "import secrets; print(secrets.token_urlsafe(32))"; }

if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<EOF
DJANGO_SECRET_KEY=$(rand)
DJANGO_DEBUG=true
ALLOWED_HOSTS=127.0.0.1,localhost
DB_NAME=finance_psu_demo
DB_USER=finance_psu_dev_user
DB_PASSWORD=finance_psu_dev_password
DB_HOST=127.0.0.1
DB_PORT=5432
FINANCE_PSU_ALLOW_DEMO_SEED=1
R2_ENDPOINT_URL=http://127.0.0.1:9000
R2_BUCKET_NAME=finance-psu-demo
R2_ACCESS_KEY_ID=demo-local-$(rand | cut -c1-12)
R2_SECRET_ACCESS_KEY=$(rand)
RAZORPAY_WEBHOOK_SECRET=$(rand)
EOF
fi
set -a; . "$ENV_FILE"; set +a

cd "$ROOT"
manage() { "$PY" manage.py "$@"; }

start_r2() {
  mkdir -p "$R2_DIR"
  "$PY" devtools/fake_r2.py --port 9000 --allow-origin http://127.0.0.1:8000 --data-dir "$R2_DIR" &
  R2_PID=$!
  trap 'kill $R2_PID 2>/dev/null || true' EXIT
  sleep 1
}

case "${1:-}" in
  setup)
    docker exec financepsuguide-db-1 psql -U "$DB_USER" -d postgres -tAc \
      "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
      || docker exec financepsuguide-db-1 createdb -U "$DB_USER" "$DB_NAME"
    manage migrate --noinput
    start_r2
    manage seed_demo --with-pdfs
    ;;
  start)
    start_r2
    echo "Demo: http://127.0.0.1:8000   (admin: http://127.0.0.1:8000/admin/)"
    manage runserver 127.0.0.1:8000 --noreload
    ;;
  pay)
    shift; manage demo_simulate_payment "$@"
    ;;
  manage)
    shift; manage "$@"
    ;;
  *)
    sed -n '2,9p' "$0"; exit 2
    ;;
esac
