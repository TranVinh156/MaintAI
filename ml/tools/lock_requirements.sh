#!/usr/bin/env sh
# Sinh file khóa môi trường (Ch. 24: cố định đủ mọi thư viện, không chỉ scikit-learn).
# Chạy trong Docker python:3.11-slim, cùng nền với ml/Dockerfile và runner CI, để Windows và Linux không lệch.
#   requirements-serve.lock  <- requirements-serve.txt   dùng cho image dịch vụ
#   requirements-test.lock   <- requirements-test.txt    dùng cho CI và môi trường ảo ở máy dev
# Chạy lại sau mỗi lần sửa requirements*.txt:   cd ml && sh tools/lock_requirements.sh
set -eu
cd "$(dirname "$0")/.."
for target in serve test; do
  docker run --rm -v "$(pwd):/ml" -w /ml python:3.11-slim sh -c "
    pip install -q --disable-pip-version-check --root-user-action=ignore -r requirements-$target.txt &&
    { echo '# Sinh tự động bởi tools/lock_requirements.sh từ requirements-$target.txt trên python:3.11-slim. Không sửa tay.';
      pip freeze --disable-pip-version-check | sort -f; } > requirements-$target.lock"
  echo "đã ghi requirements-$target.lock"
done
