#!/usr/bin/env bash
# Chạy toàn bộ kiểm thử tự động của MaintAI và ghi báo cáo JUnit vào qa/reports/.
#
#   bash qa/run_all.sh              # SQL suite + pytest (db, backend_unit, api nếu API đang chạy)
#   bash qa/run_all.sh db           # chỉ một nhóm: db | backend_unit | api
#   QA_API_BASE_URL=http://localhost:8080 QA_OTP_CODE=123456 bash qa/run_all.sh api
#
# Mã thoát khác 0 nếu có test thất bại (test gắn @bug vẫn tính là thất bại cho tới khi bug được sửa).
set -uo pipefail
export MSYS_NO_PATHCONV=1 PYTHONUTF8=1

QA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$QA_DIR/.." && pwd)"
mkdir -p "$QA_DIR/reports"

if [[ -x "$QA_DIR/.venv/Scripts/python.exe" ]]; then PY="$QA_DIR/.venv/Scripts/python.exe"
elif [[ -x "$QA_DIR/.venv/bin/python" ]]; then PY="$QA_DIR/.venv/bin/python"
else
  echo "==> tạo venv qa/.venv"
  python3 -m venv "$QA_DIR/.venv" 2>/dev/null || python -m venv "$QA_DIR/.venv"
  PY="$QA_DIR/.venv/bin/python"; [[ -x "$PY" ]] || PY="$QA_DIR/.venv/Scripts/python.exe"
  "$PY" -m pip install -q -r "$QA_DIR/requirements.txt"
fi

status=0
targets=("${@:-db backend_unit api}")
read -r -a targets <<<"${targets[*]}"

if [[ " ${targets[*]} " == *" db "* ]]; then
  echo "==> [1/2] Bộ test SQL gốc (db/tests/run_tests.sh)"
  bash "$ROOT/db/tests/run_tests.sh" > "$QA_DIR/reports/sql_suite.log" 2>&1 \
    && tail -3 "$QA_DIR/reports/sql_suite.log" \
    || { echo "!! SQL suite thất bại — xem qa/reports/sql_suite.log"; tail -5 "$QA_DIR/reports/sql_suite.log"; status=1; }
fi

echo "==> [2/2] pytest: ${targets[*]}"
(cd "$QA_DIR" && "$PY" -m pytest "${targets[@]}" -p no:cacheprovider \
   --junitxml="reports/junit.xml" -o junit_family=xunit2) || status=1

exit $status
