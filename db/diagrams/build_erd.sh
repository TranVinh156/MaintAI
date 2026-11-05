#!/usr/bin/env bash
# Tái tạo db/diagrams/maintai-erd.drawio từ migrations hiện tại.
# Dựng PostgreSQL tạm trong Docker, áp migrations, xuất catalog, sinh sơ đồ, huỷ container.
#   bash db/diagrams/build_erd.sh
#   PG_IMAGE=pgvector/pgvector:pg16 bash db/diagrams/build_erd.sh
set -euo pipefail
export PYTHONIOENCODING=utf-8

DB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${PG_IMAGE:-postgres:16}"
NAME="maintai-erd-$$"
TMP="$(mktemp -d)"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=x -e POSTGRES_DB=maintai "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$NAME" psql -U postgres -d maintai -tAc 'select 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 2

for f in "$DB_DIR"/migrations/V*.sql; do
  docker exec -i "$NAME" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d maintai < "$f"
done
docker exec -i "$NAME" psql -X -q -tA -U postgres -d maintai < "$DB_DIR/diagrams/catalog.sql" > "$TMP/catalog.json"

python "$DB_DIR/diagrams/generate_erd.py" "$TMP/catalog.json" "$DB_DIR/diagrams/maintai-erd.drawio"
