FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /ml
# Cài từ file khóa: đúng từng phiên bản thư viện như lúc kiểm thử (tools/lock_requirements.sh)
COPY requirements-serve.lock .
RUN pip install --no-cache-dir -r requirements-serve.lock
COPY src ./src
COPY models ./models
COPY data ./data
COPY serve.py .
# Phiên bản mô hình phục vụ; để trống thì dùng models/registry.json hoặc models/ (src/registry.py)
ENV MODEL_VERSION=""
RUN useradd --uid 10001 --no-create-home maintai
# Commit đã build image (docker compose build truyền GIT_SHA); /health trả lại giá trị này. Đặt cuối để đổi commit
# không làm mất cache của bước cài thư viện.
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.revision=$GIT_SHA
ENV GIT_SHA=$GIT_SHA
USER maintai
EXPOSE 8001
CMD ["uvicorn", "serve:app", "--host", "0.0.0.0", "--port", "8001"]
