#!/usr/bin/env bash
# Đo p95 ingest → cảnh báo hiển thị (Chủ đề 3, System latency) trên stack E2E đang chạy, ở từng nhịp simulator.
#
#   IMAGE_TAG=e2e E2E_KEEP=1 bash qa/e2e/run.sh system -- --list   # 1. dựng và giữ stack E2E ở :8090
#   bash qa/e2e/perf/run.sh                                         # 2. đo ở nhịp 30 s (demo) rồi 600 s (cấu hình triển khai)
#   PERF_INTERVALS="600" PERF_SAMPLES=50 bash qa/e2e/perf/run.sh     #    một nhịp, ít mẫu hơn
#   PERF_TAG=fe-ngay bash qa/e2e/perf/run.sh                        #    gắn nhãn phiên đo vào tên file kết quả
#
# Với mỗi nhịp, script thay simulator của stack E2E (lớp phủ E2E đặt 3600 s, gần như im lặng) bằng một simulator chạy
# đúng nhịp đó với tỉ lệ hỏng và lỗi dữ liệu mặc định của docker-compose.yml, chạy perf/alert-latency.perf.ts, rồi trả
# simulator cũ lại. Chạy 30 s trước: Watchdog mở cảnh báo mất kết nối cho máy không có dữ liệu quá 25 phút trong ca
# (STALE_AFTER_S), còn simulator mới chỉ gửi lượt đầu sau một chu kỳ. Chỉ chạy trong giờ ca (xem QA-E2E-01).
# Kết quả: qa/e2e/perf/results/alert-latency-sim-<nhịp>s[-<PERF_TAG>]-<thời điểm>.json.
set -euo pipefail

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"
PROJECT="${E2E_COMPOSE_PROJECT:-maintai-e2e}"
export QA_API_BASE_URL="${QA_API_BASE_URL:-http://localhost:${E2E_HTTP_PORT:-8090}}"
ENV_FILE="$ROOT/.env"; [[ -f "$ENV_FILE" ]] || ENV_FILE="$ROOT/.env.example"

# compose run phải dùng đúng image của stack đang chạy, không build lại.
image="$(docker inspect "$PROJECT-api-1" --format '{{.Config.Image}}' 2>/dev/null)" \
  || { echo "!! chưa có stack $PROJECT; dựng bằng: IMAGE_TAG=e2e E2E_KEEP=1 bash qa/e2e/run.sh system -- --list"; exit 1; }
export IMAGE_TAG="${image##*:}" COMPOSE_PROFILES=""
compose=(docker compose -p "$PROJECT" --project-directory "$ROOT" --env-file "$ENV_FILE"
         -f "$ROOT/docker-compose.yml" -f "$E2E_DIR/docker-compose.e2e.yml")
SIM="$PROJECT-perf-simulator"

restore() {
  docker rm -f "$SIM" > /dev/null 2>&1 || true
  "${compose[@]}" start simulator > /dev/null 2>&1 || true
}
trap restore EXIT

cd "$E2E_DIR"
[[ -d node_modules/@playwright/test ]] || npm ci
status=0
for interval in ${PERF_INTERVALS:-30 600}; do
  echo "==> simulator $interval s/chu kỳ"
  "${compose[@]}" stop simulator > /dev/null 2>&1
  docker rm -f "$SIM" > /dev/null 2>&1 || true
  "${compose[@]}" run -d --no-deps --name "$SIM" \
    -e SIM_INTERVAL_S="$interval" \
    -e SIM_FAILURE_RATE="${PERF_SIM_FAILURE_RATE:-0.02}" \
    -e SIM_FAULT_RATE="${PERF_SIM_FAULT_RATE:-0.01}" \
    simulator > /dev/null
  PERF_LABEL="sim-${interval}s${PERF_TAG:+-$PERF_TAG}" PERF_SIM_INTERVAL_S="$interval" \
    npx playwright test -c playwright.perf.config.ts || status=$?
done
exit $status
