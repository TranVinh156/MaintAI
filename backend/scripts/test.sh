#!/usr/bin/env bash
# Chạy test backend trong Docker (máy dev không cần JDK/Maven).
#
#   bash backend/scripts/test.sh            # Bậc 1+2: unit + component (mvn test), không cần DB
#   bash backend/scripts/test.sh it         # Bậc 1+2+3: thêm integration với PostgreSQL thật (mvn verify)
#   bash backend/scripts/test.sh component  # chỉ component test (@Tag("component"))
#   bash backend/scripts/test.sh -- -Dtest=HotPathDecisionTest   # tham số Maven tuỳ ý sau "--"
#   bash backend/scripts/test.sh llm        # đánh giá LLM THẬT (LlmEvalTest) — cần stack chạy với COMPOSE_PROFILES=llm;
#                                           # LLM_EVAL_BASE_URL / LLM_EVAL_NETWORK để trỏ tới server khác (vd. vLLM)
#
# Báo cáo được chép ra backend/test-reports/ (surefire, failsafe, coverage JaCoCo).
#
# Ghi chú Windows: target/ đặt trong named volume vì JaCoCo khoá file .exec khi JVM tắt; trên bind mount của
# Docker Desktop thao tác khoá treo ~30 s mỗi lần fork. Testcontainers dùng Docker của máy qua socket.
set -euo pipefail
export MSYS_NO_PATHCONV=1

BACKEND="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$BACKEND/.." && pwd)"
HOST_ROOT="$ROOT"
command -v cygpath >/dev/null 2>&1 && HOST_ROOT="$(cygpath -m "$ROOT")"

mode="${1:-unit}"
[[ $# -gt 0 ]] && shift
[[ "${1:-}" == "--" ]] && shift
case "$mode" in
  unit)      goals=(test) ;;
  component) goals=(test -Dgroups=component) ;;
  it|all)    goals=(verify) ;;
  --)        goals=(test) ;;
  llm)       goals=(test -Dtest=LlmEvalTest -Dsurefire.failIfNoSpecifiedTests=false) ;;
  *) echo "Không rõ chế độ '$mode' (unit | component | it | llm)"; exit 2 ;;
esac

# Chế độ llm: container Maven vào mạng của stack để gọi service "llm" (Ollama không publish cổng ra host).
extra=()
if [[ "$mode" == "llm" ]]; then
  extra=(--network "${LLM_EVAL_NETWORK:-maintai_default}" -e "LLM_EVAL_BASE_URL=${LLM_EVAL_BASE_URL:-http://llm:11434/v1}")
  for v in LLM_EVAL_MODEL LLM_EVAL_REASONING_EFFORT LLM_EVAL_TIMEOUT_S LLM_EVAL_RUNS LLM_EVAL_MIN_ACCEPT LLM_EVAL_MAX_MEDIAN_S; do
    [[ -n "${!v:-}" ]] && extra+=(-e "$v=${!v}")
  done
fi

status=0
docker run --rm "${extra[@]}" \
  -v "$HOST_ROOT:/repo" \
  -v maintai-m2:/root/.m2 \
  -v maintai-backend-target:/repo/backend/target \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal \
  -w /repo/backend \
  maven:3.9-eclipse-temurin-21 \
  bash -c 'mvn -B "$@"; s=$?; rm -rf test-reports; mkdir -p test-reports;
           for d in surefire-reports failsafe-reports site; do [ -d target/$d ] && cp -r target/$d test-reports/; done;
           exit $s' _ "${goals[@]}" "$@" || status=$?

echo "==> báo cáo: backend/test-reports/ (coverage: test-reports/site/jacoco-merged/index.html khi chạy 'it')"
exit $status
