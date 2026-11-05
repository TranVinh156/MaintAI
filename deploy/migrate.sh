#!/usr/bin/env bash
# Container `migrate` (vai trò chủ sở hữu DB): áp migrations chưa chạy, seed idempotent,
# rồi tạo/cập nhật tài khoản đăng nhập cho api và worker (V002 chỉ tạo vai trò nhóm NOLOGIN).
set -euo pipefail

: "${PGHOST:=db}" "${PGUSER:=postgres}" "${PGDATABASE:=maintai}"
: "${API_DB_PASSWORD:?thiếu API_DB_PASSWORD}" "${WORKER_DB_PASSWORD:?thiếu WORKER_DB_PASSWORD}"
: "${SEED_DEMO:=true}"
export PGHOST PGUSER PGDATABASE

DB_DIR="${DB_DIR:-/db}"
psql_q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

for _ in $(seq 1 60); do
  psql_q -tAc 'select 1' >/dev/null 2>&1 && break
  sleep 1
done

psql_q -c "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"

for f in "$DB_DIR"/migrations/V*.sql; do
  v="$(basename "$f" .sql)"
  if [ -z "$(psql_q -tAc "SELECT 1 FROM schema_migrations WHERE version = '$v'")" ]; then
    echo "==> migrate $v"
    psql_q -f "$f"
    psql_q -c "INSERT INTO schema_migrations (version) VALUES ('$v')"
  fi
done

echo "==> seed/reference_data.sql"
psql_q -f "$DB_DIR/seed/reference_data.sql"
if [ "$SEED_DEMO" = "true" ]; then
  echo "==> seed/demo_data.sql + seed/mock_data.sql (CHỈ DEV/DEMO)"
  psql_q -f "$DB_DIR/seed/demo_data.sql"
  psql_q -f "$DB_DIR/seed/mock_data.sql"
fi

echo "==> tài khoản đăng nhập DB"
psql_q -v api_pw="$API_DB_PASSWORD" -v worker_pw="$WORKER_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE maintai_api_login LOGIN IN ROLE maintai_api')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'maintai_api_login') \gexec
SELECT format('CREATE ROLE maintai_worker_login LOGIN IN ROLE maintai_worker')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'maintai_worker_login') \gexec
ALTER ROLE maintai_api_login PASSWORD :'api_pw';
ALTER ROLE maintai_worker_login PASSWORD :'worker_pw';
SQL
echo "==> xong"
