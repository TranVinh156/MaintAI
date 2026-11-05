#!/usr/bin/env bash
# Dựng PostgreSQL 16 tạm trong Docker, áp migrations + seed, chạy test, rồi huỷ container.
#   bash db/tests/run_tests.sh               # mặc định image postgres:16
#   PG_IMAGE=pgvector/pgvector:pg16 bash db/tests/run_tests.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1

DB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${PG_IMAGE:-postgres:16}"
NAME="maintai-db-test-$$"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test -e POSTGRES_DB=maintai "$IMAGE" >/dev/null
for _ in $(seq 1 60); do
  # pg_isready qua socket có thể báo sẵn sàng trong lúc initdb chạy server tạm; thử truy vấn thật.
  if docker exec "$NAME" psql -U postgres -d maintai -tAc 'select 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 2
docker exec "$NAME" psql -U postgres -d maintai -tAc 'select 1' >/dev/null

run() {
  echo "==> $1"
  docker exec -i "$NAME" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d maintai < "$DB_DIR/$1"
}

for f in "$DB_DIR"/migrations/V*.sql; do run "migrations/$(basename "$f")"; done
run seed/reference_data.sql
run seed/demo_data.sql
run seed/mock_data.sql
echo "==> chạy lại seed (kiểm tra idempotent)"
run seed/reference_data.sql
run seed/demo_data.sql
run seed/mock_data.sql
run tests/test_schema.sql
run tests/test_management.sql
