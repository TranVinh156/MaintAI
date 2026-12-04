# MaintAI backend (Java 21 + Spring Boot 3)

Backend hiện thực hình 1 của [docs/Thiết-kế-kiến-trúc.pdf](../docs/Thiết-kế-kiến-trúc.pdf). Cả repo chỉ có một jar; mỗi tiến trình chọn vai trò của mình bằng Spring profile:

| Profile | Khối trong kiến trúc | Bước | Vai trò DB |
|---|---|---|---|
| `api` (mặc định) | **Server** (monolith): REST, SSE, health checker | 2–9 | `maintai_api` |
| `worker` | **Worker & RAG**, **LLM**, **Guard** | 11–15 | `maintai_worker` (không ghi được `alerts`) |
| `simulator` | **Sensor simulator**, gửi qua Nginx bằng API key | 1 | không có |
| `seed` | Sinh lịch sử mock qua hot path thật rồi thoát | — | `maintai_api` |

**ML Component** vẫn là Python ([ml/serve.py](../ml/serve.py)): model là file `joblib` của scikit-learn và không nạp được từ Java. Server gọi nó qua HTTP. Nếu ML lỗi, quá hạn, hoặc bật `INFERENCE_MODE=rules`, Server tự chuyển sang Rule Engine.

**Outbox** là bảng `outbox_events` ([V003](../db/migrations/V003__outbox_and_crud.sql)). Khi một cảnh báo `FAILURE_RISK` được mở, trigger trong DB tạo job brief và event outbox ngay trong transaction mở cảnh báo (bước 10). Worker lấy event bằng `FOR UPDATE SKIP LOCKED`, được đánh thức bằng `LISTEN maintai_outbox`, và vẫn quét định kỳ để không bỏ sót event khi mất notify.

## Chạy

```bash
cp .env.example .env            # đổi mật khẩu và SESSION_SECRET (>= 32 ký tự)
cp .env.worker.example .env.worker   # LLM của worker: điền VLLM_API_KEY (Qwen tự host qua vLLM)
docker compose up -d --build
```

Mở http://localhost:8080.

| Vai trò | Đăng nhập |
|---|---|
| Trưởng ca | `truongca.a` … `truongca.d`, mật khẩu `maintai123` |
| Kỹ thuật viên | SĐT `0900000001` (Khu A) … `0900000016`, OTP `123456` (khi `APP_ENV=dev`) |
| Admin | `admin` / `maintai123` |

Compose khởi động theo thứ tự `db → migrate → ml → api → seed → simulator`, cùng với `worker` và `nginx`.
- `migrate` áp các migration chưa chạy, seed danh mục (bao gồm [db/seed/mock_data.sql](../db/seed/mock_data.sql)) và tạo tài khoản đăng nhập DB.
- `seed` tạo khoảng 2 giờ lịch sử cho 47 máy, kèm các kịch bản cảnh báo giống dữ liệu mẫu của FE.
- `simulator` gửi một bản ghi mỗi `SIM_INTERVAL_S` giây (mặc định 600 s, như máy CNC thật; khi demo nên đặt 30 s).

Chạy riêng từng tiến trình khi dev (cần JDK 21, Maven và DB của compose ở cổng 5434):

```bash
cd backend
mvn spring-boot:run -Dspring-boot.run.profiles=api \
  -Dspring-boot.run.jvmArguments="-DDATABASE_PASSWORD=change-me-api -DAPP_ENV=dev"
```

## LLM của worker

`LLM_PROVIDER` trong `.env.worker` (chỉ container worker nạp file này; khoá không bao giờ vào api):

| Giá trị | Dùng gì | Biến cần |
|---|---|---|
| `openai_compat` | LLM tự host sau API kiểu OpenAI (vLLM). Đang dùng `qwen3.8-27b` | `LOCAL_LLM_BASE_URL`, `LOCAL_LLM_MODEL`, `VLLM_API_KEY` |
| `offline` | Bộ sinh tất định từ đoạn truy xuất, không gọi mạng (test, demo không mạng) | — |
| `anthropic` | Claude qua SDK `anthropic-java` | `ANTHROPIC_API_KEY`, `LLM_MODEL` |

Với `openai_compat`, worker ép đầu ra theo JSON schema (`response_format: json_schema`) và tắt khối suy luận của Qwen3 (`enable_thinking: false`). Server có `max_model_len` 10.000 token, còn prompt (5 đoạn sổ tay) khoảng 2.000 token. Nếu LLM lỗi, quá `LLM_TIMEOUT_S` hoặc Guard loại hết các bước, brief chuyển sang checklist chuẩn (`FALLBACK`), nên kỹ thuật viên luôn có thứ để xem. Nếu sổ tay không có đoạn đủ liên quan (độ phủ dưới `kb_versions.evidence_threshold`), worker không gọi LLM và đặt `INSUFFICIENT_EVIDENCE`: vẫn là checklist chuẩn, nhưng thiết bị hiện thông báo "Chưa đủ bằng chứng trong sổ tay" (yêu cầu 2.3). Cả hai trạng thái đều lưu lý do viết cho kỹ thuật viên ở `briefs.fallback_reason` (V010); chi tiết kỹ thuật chỉ có trong log của worker.

Prompt (`brief-v3`; từ `brief-v2`) không chứa mã máy: nội dung LLM được cache theo chữ ký ở trên và dùng chung cho mọi máy, nên prompt chỉ được chứa đúng các trường của chữ ký. Mã máy, số đo của bản ghi mở cảnh báo, điểm nguy cơ, yếu tố rủi ro (SHAP) và luật kích hoạt nằm trong khối `equipmentStatus` của payload brief. Khối này do `BriefService` dựng từ DB cho từng cảnh báo, không qua LLM, và có ngay cả khi brief còn đang soạn.

Guard loại bước không bám đoạn được trích (yêu cầu 2.3: không tự tạo thao tác sửa chữa ngoài nguồn): động từ thao tác (thay, tháo, siết, bôi trơn…) phải có trong đoạn, và không quá 3 từ nội dung lạ. Ngưỡng được hiệu chỉnh trên đầu ra thật của qwen3.5:9b; khi đổi model hoặc prompt, chạy `bash backend/scripts/test.sh llm` rồi xem `backend/test-reports/surefire-reports/llm-eval-raw.json` (đầu ra thô + kết luận của Guard) trước khi chỉnh `Guard.MIN_SUPPORT` / `MAX_UNSUPPORTED_TERMS`. Brief được cache theo (loại hỏng, yếu tố rủi ro, phiên bản KB, phiên bản truy xuất, `copilot_version`), nên đổi model sẽ sinh nội dung mới.

### Phiên bản Copilot (V012)

`copilot_version` (`CopilotVersion.java`) là mã băm của prompt (`Llm.PROMPT_VERSION`), luật Guard (`Guard.VERSION`), provider, model, **digest trọng số** và tham số sinh. Mỗi nội dung GENERATED ghi `copilot_version`, `retrieval_version`, `llm_model_digest`, `gen_params` vào `brief_contents`, nên một brief truy ngược được đúng cấu hình đã tạo ra nó.

- **Đổi prompt, Guard hay cách truy xuất:** `CopilotVersionTest` ghim mã băm nội dung theo tên phiên bản, sửa mà không đổi tên thì CI đỏ. Đổi tên, ghim mã băm mới, rồi chạy `bash backend/scripts/test.sh llm`.
- **Kết quả đánh giá:** `LlmEvalTest` ghi `src/main/resources/llm-eval/results/<copilot_version>.json`; commit file này. CI đòi có kết quả đạt cho prompt và Guard hiện tại; worker ghi log khi khởi động cấu hình đang chạy đã được đánh giá hay chưa.
- **Ghim model:** Ollama trỏ tag sang bản khác sau khi pull lại. Đặt `LLM_MODEL_DIGEST` trong `.env.worker` bằng digest đã đánh giá (trong file kết quả); worker hỏi `GET /api/tags` của Ollama, nhớ 5 phút, digest khác thì không gọi LLM mà hiển thị checklist chuẩn với thông báo "Mô hình AI đang chạy khác bản đã được đánh giá". Để trống thì chỉ ghi digest, không chặn. vLLM không có digest: đã ghim thì luôn chặn.
- **KB:** trước mỗi lần soạn, worker gọi `fn_kb_version_problems` (V012). Nội dung KB lệch mã băm đã duyệt thì không dùng cache, không gọi LLM. Sổ tay và cách dựng phiên bản KB: [kb/README.md](../kb/README.md). Từ 2/12/2026 KB lấy từ nguồn công khai (TC 9-524 của Lục quân Hoa Kỳ, OSHA), xem [kb/SOURCES.md](../kb/SOURCES.md).
- **Truy xuất:** `KbRetrievalEvalTest` chạy `Retrieval` thật trên sổ tay trong `kb/` với các ca ở `kb/eval/retrieval.json` (mỗi loại hỏng một đoạn đúng trong top-5 và độ phủ vượt ngưỡng của KB; ca âm phải dưới ngưỡng). `retrieval-v2` viết lại truy vấn theo loại hỏng bằng thuật ngữ bảo trì thông dụng, vì truy vấn v1 khớp từ của sổ tay mẫu.
- **Guard v2:** trên văn bản nguồn thật, Guard v1 coi "kiểm tra", "theo dõi", "tình trạng"… là từ lạ và chỉ nhận 15/40 bước; v2 coi các từ thủ tục đó là từ chung, không đổi luật động từ thao tác (xem chú thích trong `Guard.java`).

## Kiểm thử

```bash
# JUnit (43 test): data contract, đối chiếu Rule Engine với ml/src/rules.py trên 10.000 dòng AI4I,
# token/secret (QA-BE-02), Guard, retrieval, chuẩn hoá SĐT, phong bì ingest. Không cần JDK cài sẵn:
docker run --rm -v "$PWD:/repo" -v maintai-m2:/root/.m2 -w /repo/backend maven:3.9-eclipse-temurin-21 mvn -q test

bash db/tests/run_tests.sh          # kiểm thử ràng buộc và phân quyền của DB (cần Docker)
```

[src/test/resources/ai4i_rule_flags_expected.csv](src/test/resources/ai4i_rule_flags_expected.csv) được sinh bằng chính `ml/src/rules.py`. Khi nhóm ML đổi luật thì sinh lại file này:

```bash
cd ml && python -c "import pandas as pd; from src.rules import rule_alert; df=pd.read_csv('data/ai4i2020.csv'); r=rule_alert(df); pd.DataFrame({'UDI':df.UDI,'TWF':r.twf,'HDF':r.hdf,'PWF':r.pwf,'OSF':r.osf}).to_csv('../backend/src/test/resources/ai4i_rule_flags_expected.csv', index=False)"
```

## API

Mọi endpoint nhận và trả JSON. Lỗi có dạng `{"detail": "..."}`, kèm header `X-Trace-Id` để đối chiếu với log và DB. Nếu không ghi gì khác, endpoint cần `Authorization: Bearer <token>`.

**Hợp đồng FE** (bảng ở [fe/README.md](../fe/README.md)): toàn bộ 13 endpoint đã được hiện thực. FE nhận thêm một số trường bổ sung (`version`, `kind`, `traceId`, `*Iso`…) mà kiểu cũ của FE bỏ qua.

| Nhóm | Endpoint |
|---|---|
| Ingest (`X-API-Key`) | `POST /api/ingest`, `GET /api/ingest/machines` |
| Đọc thêm | `GET /api/machines/{code}`, `/api/machines/{code}/readings`, `/api/alerts/{code}` (lịch sử trạng thái + bản ghi kích hoạt), `/api/alerts/{code}/checklist`, `/api/alerts/{code}/brief`, `/api/work-orders/{code}`, `/api/auth/me` |
| Copilot | `POST /api/alerts/{code}/brief` (tạo lại brief, 202) · `POST /api/work-orders/{code}/maintenance-brief` (nút "Tạo lại hướng dẫn" của KTV: cùng quyền xem với GET, chỉ khi công việc còn mở và brief đang là `ERROR` / `FALLBACK`; 409 nếu đang soạn, hoặc brief `READY` / `INSUFFICIENT_EVIDENCE` vì tạo lại sẽ cho cùng kết quả) |
| Sự kiện | `GET /api/events/stream?access_token=` (SSE; chỉ route này nhận token qua query) |
| CRUD | `/api/areas`, `/api/admin/machines`, `/api/checklist-templates`, `/api/spare-parts` (+`/movements`), `/api/pm-plans`, `/api/incidents`, `GET /api/users` |
| Giám sát | `GET /api/health` (không cần token), `GET /api/monitoring/summary` |
| Máy (V005) | `GET /api/admin/machines/{code}` (hồ sơ); `POST/PUT /api/admin/machines` nhận thêm tên, hãng, model, serial, vị trí, ghi chú, độ quan trọng A/B/C. V008: mã máy do backend cấp = `kind` (mặc định `CNC`) + mã khu + 4 số, ví dụ `CNCA0013`; `bay`/`slot` = dãy/vị trí trên mặt bằng khu (`PUT` gửi `0`/`0` để bỏ vị trí). Đổi khu ⇒ cấp mã mới theo khu mới; mã khu không đổi được khi khu đã có máy |
| Công việc (V005–V007) | `POST /api/work-orders`, `PATCH /api/work-orders/{code}`, `POST …/reassign`, `POST …/cancel`, `GET …/events`, `GET/POST …/labor`, `GET …/parts`, `GET …/candidates`, `GET /api/alerts/{code}/candidates`, `GET /api/candidates?area=&skills=`; `POST /api/alerts/{code}/assign` nhận thêm `assigneeId`, `priority`, `dueAt` |
| Nhân sự (V006) | `GET/POST /api/admin/users`, `PUT /api/admin/users/{id}`, `POST …/disable` · `…/enable`, `PUT …/skills`, `GET /api/staff/me`, `GET/POST /api/skills`, `PUT /api/checklist-templates/{id}/skills` |
| Ca trực (V006–V007) | `GET/POST /api/shift-definitions`, `GET/POST /api/shifts`, `GET /api/shifts/{id}`, `PUT /api/shifts/{id}/members`, `DELETE /api/shifts/{id}`, `POST /api/shifts/copy-week`, `GET /api/shifts/current`, `GET /api/shifts/mine`, `POST /api/shifts/{id}/handover`, `GET/POST /api/absences`, `DELETE /api/absences/{id}` |
| PM, báo cáo | `POST /api/pm-plans/generate` (job `PmScheduler` tự chạy mỗi giờ, `PM_LEAD_DAYS` mặc định 3), `GET /api/reports/shifts?from=&to=&area=` |

Thiết kế và quy tắc của các nhóm máy, công việc, nhân sự, ca trực: [docs/thiet-ke-phan-he-quan-ly.md](../docs/thiet-ke-phan-he-quan-ly.md).
Lỗi `MA423` (quy tắc nghiệp vụ, ví dụ thiếu chứng chỉ an toàn) trả HTTP 422 kèm nguyên thông điệp của DB.

Body của `POST /api/ingest`:

```json
{"machineId": "CNCA0004", "seq": 12, "measuredAt": "2026-11-04T07:00:00+07:00", "sourceRowId": 51,
 "values": {"airTemperatureK": 298.1, "processTemperatureK": 308.6, "rotationalSpeedRpm": 1551, "torqueNm": 42.8, "toolWearMin": 0}}
```

Ingest trả 422 khi phần "phong bì" sai: thiếu `machineId`, `seq` âm hoặc không phải số nguyên, `values` không phải object, hoặc body có cột nhãn AI4I ở bất kỳ cấp nào. Lỗi *bên trong* `values` thì không làm request thất bại: data contract vẫn lưu bản ghi, gắn cờ `INVALID`/`SUSPECT` và có thể mở cảnh báo `DATA_QUALITY` (FR-08). Gửi lại cùng `(machineId, seq)` không ghi gì thêm và trả `duplicate: true`.

Không có endpoint xoá cứng. "Xoá" máy, mẫu checklist hay kế hoạch PM nghĩa là đánh dấu ngừng dùng, vì FK không cascade và các bảng này là lịch sử. Bảng `users` không cấp quyền ghi trực tiếp cho api: tạo/sửa/khoá tài khoản đi qua hàm `fn_user_save` / `fn_user_set_active` (SECURITY DEFINER, chỉ admin, có audit).

## Bảo mật đã áp dụng

- Không khởi động với `SESSION_SECRET` trống, là giá trị mẫu, hoặc ngắn hơn 32 ký tự. Ngoại lệ là `APP_ENV=dev`: khi đó tiến trình tự sinh secret ngẫu nhiên. `OTP_DEV_CODE` cũng chỉ có hiệu lực khi `APP_ENV=dev`.
- Body lỗi không chứa stacktrace, tên bảng hay tên constraint; chi tiết chỉ ghi vào log, kèm trace id.
- Mỗi request đọc lại `users`, nên khoá tài khoản hay đổi vai trò có hiệu lực ngay ở request kế tiếp.
- Trạng thái cảnh báo chỉ đổi qua `fn_alert_transition`. Hàm này kiểm tra RBAC và version; version được đọc trong cùng transaction, và V004 từ chối version NULL. Xung đột ghi trả HTTP 409.
- LLM chỉ chạy trong worker. Vai trò DB của worker không ghi được cảnh báo, và khoá LLM chỉ nằm trong `.env.worker`.

## Cấu trúc

```
src/main/java/com/maintai/
  config/     AppProperties, WebConfig (CORS, CurrentUser resolver)
  common/     TraceFilter, GlobalExceptionHandler, Rows (đọc timestamptz/jsonb), Events (pg_notify + audit_log)
  security/   PasswordHasher (PBKDF2), TokenService (HS256), ApiKeyService, CurrentUserResolver
  auth/       UC01 đăng nhập mật khẩu / OTP
  ingest/     DataContract (C2), RuleEngine (C4), MlClient, PolicyService, HotPathService, IngestController
  ops/        WorkflowService (vòng đời cảnh báo + lệnh công việc), BriefService, EventBroadcaster (SSE), Watchdog (UC16)
  admin/      AdminController (CRUD), MonitoringController
  manage/     StaffController, ShiftController, WorkOrderController, ReportController, PmScheduler (V005–V007)
  worker/     OutboxWorker, Retrieval (BM25 + RRF), Llm/OfflineLlm/AnthropicLlm, Guard
  simulator/  Ai4iDataset, SensorSimulator
  seed/       SeedHistoryRunner
```
