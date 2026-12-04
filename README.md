<div align="center">

# MaintAI

**Predictive Maintenance & Technician Copilot cho xưởng CNC**

Phát hiện sớm nguy cơ hỏng máy từ dữ liệu cảm biến và tạo hướng dẫn bảo trì có trích nguồn cho kỹ thuật viên.

[Quick start](#quick-start) ·
[Kiến trúc](#architecture) ·
[Tái lập kết quả](#reproducing-results) ·
[Báo cáo](docs/bao-cao/build/main.pdf) ·
[Model card](ml/MODEL_CARD.md)

</div>

---

## Overview

MaintAI nhận dữ liệu cảm biến của máy CNC theo thời gian thực. Mô hình học máy chấm điểm rủi ro cho từng bản ghi, và trưởng ca thấy cảnh báo trên màn hình sau chưa tới một giây. Mỗi cảnh báo đi kèm một bản hướng dẫn kiểm tra do LLM soạn từ sổ tay bảo trì. Mỗi bước trong bản hướng dẫn phải trích đúng đoạn tài liệu làm căn cứ, nếu không sẽ bị loại.

Dự án là bài tập lớn môn *Thiết kế và Triển khai các Hệ thống Ứng dụng Học máy* (INT3417), Trường Đại học Công nghệ, ĐHQGHN.

## Features

- **Cảnh báo thời gian thực.** Mô hình Gradient Boosting huấn luyện trên AI4I 2020, kết hợp luật vật lý làm lưới an toàn. Cảnh báo đẩy tới trình duyệt qua SSE.
- **Copilot có kiểm soát.** RAG trên sổ tay bảo trì và một Guard lọc mọi bước không bám nguồn. Hệ thống tự chuyển sang checklist chuẩn khi LLM lỗi hoặc tài liệu không đủ căn cứ.
- **Cảnh báo không phụ thuộc LLM.** Luồng cảnh báo và luồng LLM tách rời qua transactional outbox, nên LLM lỗi không làm mất cảnh báo.
- **Data contract.** Dữ liệu sai bị gắn cờ và không được đưa vào mô hình.
- **Truy vết đầy đủ.** Mỗi dự đoán ghi phiên bản model, policy, bảng quyết định. Mỗi brief ghi phiên bản KB, prompt và digest của model LLM.
- **MLOps.** Pipeline một lệnh đi từ kiểm dữ liệu đến đóng gói, có cổng chất lượng, kho mô hình niêm phong bằng manifest, rollback bằng một biến môi trường, và kiểm tra drift.
- **Ứng dụng web cho 3 vai trò.** Trưởng ca, kỹ thuật viên (đăng nhập bằng OTP, giao diện cho điện thoại) và admin. Có quản lý máy, công việc, nhân sự, ca trực.

## Architecture

```mermaid
flowchart LR
    S[Sensor / Simulator] -->|X-API-Key| N[Nginx]
    B[Trình duyệt] <-->|REST + SSE| N
    N --> A[API<br/>Spring Boot]
    A -->|/predict| M[ML service<br/>FastAPI]
    A --> D[(PostgreSQL)]
    D -->|outbox| W[Worker]
    W -->|BM25| K[Knowledge base]
    W --> L[LLM]
    L --> G[Guard]
    G --> D
```

| Thành phần | Công nghệ | Mô tả |
|---|---|---|
| [`backend/`](backend) | Java 21, Spring Boot 3 | Một jar, chọn vai trò `api`, `worker`, `simulator` hoặc `seed` bằng Spring profile |
| [`ml/`](ml) | Python 3.11, scikit-learn, FastAPI | Pipeline huấn luyện, dịch vụ suy luận, kho mô hình |
| [`db/`](db) | PostgreSQL 16 | Migrations V001–V012, phân quyền theo vai trò, outbox |
| [`fe/`](fe) | React 19, TypeScript, Tailwind v4, shadcn/ui | SPA cho trưởng ca, kỹ thuật viên, admin |
| [`kb/`](kb) | Markdown | Sổ tay bảo trì có phiên bản và bộ đánh giá truy xuất |
| [`qa/`](qa) | pytest, Playwright | Kiểm thử DB, API black-box, E2E, đo độ trễ |

Chi tiết thiết kế: [`docs/Thiết-kế-kiến-trúc.pdf`](docs/Thiết-kế-kiến-trúc.pdf).

## Quick start

**Yêu cầu:** Docker và Docker Compose v2, khoảng 8 GB RAM cho Docker.

```bash
git clone -b vinhtran/dev https://github.com/TranVinh156/MaintAI.git
cd MaintAI

cp .env.example .env
cp .env.worker.example .env.worker

docker compose up -d --build
```

> [!NOTE]
> Muốn chạy thử không cần GPU, sửa dòng `LLM_PROVIDER` trong `.env.worker` thành `LLM_PROVIDER=offline`. Cách dùng LLM thật xem ở mục [Configuration](#configuration).

Mở **http://localhost:8080** sau khi `docker compose ps` báo `api` và `nginx` ở trạng thái healthy.

| Vai trò | Tài khoản |
|---|---|
| Trưởng ca | `truongca.a` / `maintai123` |
| Kỹ thuật viên | SĐT `0900000001`, OTP `123456` |
| Admin | `admin` / `maintai123` |

> [!TIP]
> Simulator gửi một bản ghi mỗi 600 giây, đúng nhịp máy CNC thật. Khi demo, đặt `SIM_INTERVAL_S=30` trong `.env` để cảnh báo xuất hiện nhanh hơn.

API docs (Swagger UI): http://localhost:8080/api/docs/swagger-ui.html

## Configuration

Toàn bộ cấu hình nằm trong `.env` (dùng chung) và `.env.worker` (chỉ container worker đọc, chứa khóa LLM). Hai file này không được commit.

**Chọn LLM** (`.env.worker`):

| `LLM_PROVIDER` | Biến cần thiết | Ghi chú |
|---|---|---|
| `offline` | — | Tất định, không gọi mạng. Dùng cho demo và test |
| `openai_compat` | `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL` | Ollama hoặc vLLM. Cấu hình đã đánh giá: `qwen3.5:9b` |
| `anthropic` | `ANTHROPIC_API_KEY`, `LLM_MODEL` | Claude API |

Để chạy Ollama ngay trong compose (cần GPU NVIDIA), bỏ comment `COMPOSE_PROFILES=llm` trong `.env` và làm theo ghi chú trong [`.env.worker.example`](.env.worker.example).

**Kill switch** (`.env`):

| Biến | Tác dụng |
|---|---|
| `INFERENCE_MODE=rules` | Bỏ qua ML, chỉ dùng Rule Engine |
| `INGEST_PAUSED=true` | Tạm dừng nhận dữ liệu |
| `COPILOT_ENABLED=false` | Tắt LLM, cảnh báo vẫn hoạt động |
| `MODEL_VERSION=<version>` | Chọn hoặc rollback phiên bản mô hình |

## Development

Mỗi thành phần chạy độc lập được, hướng dẫn nằm trong README riêng.

```bash
# Frontend, dùng dữ liệu mẫu, không cần backend
cd fe && npm install && npm run dev

# ML service
cd ml && pip install -r requirements-test.lock && uvicorn serve:app --port 8001

# Backend: build và test trong Docker, không cần cài JDK
bash backend/scripts/test.sh
```

Xem thêm: [backend](backend/README.md) · [ml](ml/README.md) · [db](db/README.md) · [fe](fe/README.md) · [kb](kb/README.md)

## Testing

| Phạm vi | Lệnh |
|---|---|
| ML: lint, unit, cổng chất lượng mô hình | `cd ml && ruff check . && pytest tests` |
| Backend: unit, component | `bash backend/scripts/test.sh` |
| Backend: integration (Testcontainers) | `bash backend/scripts/test.sh it` |
| Database | `bash db/tests/run_tests.sh` |
| Frontend | `cd fe && npm run typecheck && npm run test:coverage` |
| API black-box | `bash qa/run_all.sh` |
| E2E: system và acceptance | `bash qa/e2e/run.sh` |

CI chạy tất cả các bậc trên ([`qa.yml`](.github/workflows/qa.yml)). Chiến lược kiểm thử: [`docs/kiem-thu.md`](docs/kiem-thu.md). Lỗi đã biết: [`qa/BUGS.md`](qa/BUGS.md).

## Reproducing results

Cần Python **3.11**. File khóa thư viện không cài được trên 3.10.

```bash
cd ml
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements-test.lock

python -m src.manifest models/maintai-ml-b0f0d488   # kiểm tra gói mô hình chưa bị sửa
python -m src.evaluate --reports /tmp/eval          # đánh giá lại trên test set
python -m src.pipeline --reason "reproduce"         # train lại từ đầu, mất khoảng 20 giây
```

Train lại với cùng dữ liệu cho cùng phiên bản `maintai-ml-b0f0d488` và cùng mọi quyết định cảnh báo. Kết quả đối chiếu với [`ml/reports/evaluation.md`](ml/reports/evaluation.md).

| Kết quả | Lệnh |
|---|---|
| So sánh mô hình (RF, MLP, FT-Transformer) | xem [`ml/experiments/`](ml/experiments/README.md) |
| Recall@k của truy xuất | `bash backend/scripts/test.sh -- -Dtest=KbRetrievalEvalTest` |
| Đánh giá LLM và Guard (cần Ollama) | `bash backend/scripts/test.sh llm` |
| Độ trễ cảnh báo đầu–cuối | `bash qa/e2e/perf/run.sh` (xem [`docs/kiem-thu.md`](docs/kiem-thu.md) §6.1) |

### Kết quả chính

| Chỉ số | Mục tiêu | Đạt được |
|---|---|---|
| Recall (lớp Failure, test set) | ≥ 0,85 | **0,868** |
| Precision (lớp Failure, test set) | ≥ 0,50 | **0,567** |
| Độ trễ p95, từ ingest đến hiển thị | ≤ 2 s | **83–126 ms** |
| Recall@5 của truy xuất sổ tay | — | 0,93–0,98 |
| Tỉ lệ bước LLM qua Guard | ≥ 80% | 85% |

Phân tích đầy đủ, khoảng tin cậy và giới hạn: [`ml/REPORT.md`](ml/REPORT.md) và [báo cáo cuối kỳ](docs/bao-cao/build/main.pdf).

## Project structure

```
.
├── backend/              Spring Boot: api, worker, simulator, seed
├── ml/                   training pipeline, inference service, model store, experiments
├── db/                   migrations, seed, SQL tests, ERD
├── fe/                   React SPA
├── kb/                   maintenance manuals, KB versions, retrieval eval
├── qa/                   independent test suites (db, api, e2e, perf)
├── deploy/               nginx, migrate script
├── docs/                 report, architecture, testing and ML deployment docs
└── docker-compose.yml
```

## Known limitations

- Kết quả ML phụ thuộc cách chia dữ liệu: với 20 cách chia khác nhau, chỉ 50% số lần đạt cả hai chỉ tiêu.
- Hỏng do mòn dao (TWF) khó dự đoán, recall chỉ 0,30 cho loại hỏng này.
- AI4I 2020 là dữ liệu tổng hợp, chưa được kiểm chứng trên dữ liệu xưởng thật.
- Độ bám nguồn của LLM mới đo tự động qua Guard, chưa có người chấm độc lập.

## Team

| Thành viên | MSSV |
|---|---|
| Đặng Châu Anh | 23021461 |
| Vũ Thị Kim Chi | 23021489 |
| Lê Quang Miền | 23021621 |
| Trần Văn Vinh | 23021749 |

## Acknowledgements

- [AI4I 2020 Predictive Maintenance Dataset](https://archive.ics.uci.edu/dataset/601/ai4i+2020+predictive+maintenance+dataset), UCI Machine Learning Repository, CC BY 4.0.
- Sổ tay bảo trì biên soạn từ tài liệu công khai của Lục quân Hoa Kỳ (TC 9-524) và OSHA. Nguồn chi tiết: [`kb/SOURCES.md`](kb/SOURCES.md).

## License

Dự án được phát triển cho mục đích học tập.
