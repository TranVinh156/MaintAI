#!/usr/bin/env bash
# Bậc 5–6: dựng stack docker compose riêng cho E2E, chạy Playwright qua nginx, rồi dỡ stack.
#
#   bash qa/e2e/run.sh                      # system + acceptance
#   bash qa/e2e/run.sh system               # chỉ một project: system | acceptance
#   bash qa/e2e/run.sh acceptance -- -g "AC-01" --headed
#   E2E_REUSE=1 bash qa/e2e/run.sh          # dùng stack đang chạy ở QA_API_BASE_URL (mặc định :8080), không dựng/dỡ
#   E2E_KEEP=1 bash qa/e2e/run.sh           # giữ stack sau khi chạy để điều tra (mở http://localhost:8090)
#
# Stack E2E là compose project "maintai-e2e" (volume DB riêng, cổng 8090/5435/8010), nên không đụng stack dev.
set -euo pipefail

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"

projects=()
while [[ $# -gt 0 && "$1" != "--" ]]; do projects+=("--project=$1"); shift; done
[[ "${1:-}" == "--" ]] && shift

if [[ -z "${E2E_REUSE:-}" ]]; then
  PROJECT="${E2E_COMPOSE_PROJECT:-maintai-e2e}"
  export HTTP_PORT="${E2E_HTTP_PORT:-8090}" DB_PORT="${E2E_DB_PORT:-5435}" API_PORT="${E2E_API_PORT:-8010}"
  export APP_ENV=dev OTP_DEV_CODE="${QA_OTP_CODE:-123456}" SEED_DEMO=true
  # Kill switch về mặc định (docs/ops/runbook.md), bất kể .env của máy dev đang tắt gì: E2E kiểm luồng chuẩn.
  export INFERENCE_MODE=http INGEST_PAUSED=false COPILOT_ENABLED=true ALERT_AUTO_ESCALATE=false
  # .env của máy dev có thể bật COMPOSE_PROFILES=llm (Ollama trên GPU): E2E dùng LLM offline (docker-compose.e2e.yml),
  # không được dựng thêm một Ollama và tải lại model vào volume riêng của stack E2E.
  export COMPOSE_PROFILES=""
  export QA_API_BASE_URL="http://localhost:$HTTP_PORT"
  ENV_FILE="$ROOT/.env"; [[ -f "$ENV_FILE" ]] || ENV_FILE="$ROOT/.env.example"
  compose=(docker compose -p "$PROJECT" --project-directory "$ROOT" --env-file "$ENV_FILE"
           -f "$ROOT/docker-compose.yml" -f "$E2E_DIR/docker-compose.e2e.yml")

  down() {
    local code=$?
    if [[ -n "${E2E_KEEP:-}" ]]; then
      echo "==> giữ stack $PROJECT ở $QA_API_BASE_URL (dỡ: ${compose[*]} down -v)"
    else
      [[ $code -ne 0 ]] && "${compose[@]}" logs --no-color --tail=200 api worker > "$E2E_DIR/reports/compose.log" 2>&1 || true
      echo "==> dỡ stack $PROJECT"
      "${compose[@]}" down -v --remove-orphans > /dev/null 2>&1 || true
    fi
    exit $code
  }
  mkdir -p "$E2E_DIR/reports"
  trap down EXIT
  echo "==> dựng stack $PROJECT ở $QA_API_BASE_URL"
  "${compose[@]}" up -d --build
  # seed chạy hot path cho SEED_HOURS giờ lịch sử: chờ xong để dữ liệu ổn định trước khi test.
  echo "==> chờ seed lịch sử hoàn tất"
  for _ in $(seq 1 120); do
    state="$("${compose[@]}" ps -a --format '{{.Service}} {{.State}} {{.ExitCode}}' 2>/dev/null | awk '$1=="seed"{print $2" "$3}')"
    [[ "$state" == "exited 0" ]] && break
    [[ "$state" == exited* ]] && { echo "!! seed thất bại: $state"; "${compose[@]}" logs --tail=50 seed; exit 1; }
    sleep 3
  done
fi

cd "$E2E_DIR"
[[ -d node_modules/@playwright/test ]] || npm ci
npx playwright install chromium > /dev/null
npx playwright test "${projects[@]}" "$@"
