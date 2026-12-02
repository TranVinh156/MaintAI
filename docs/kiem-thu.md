# MaintAI: chiến lược kiểm thử tự động

Tài liệu này mô tả các bậc kiểm thử từ Unit đến System Acceptance cho từng component, cách chạy, và quy ước khi viết test mới.

## 1. Các bậc

| Bậc | Tên | Phạm vi | Phụ thuộc ngoài | Chạy ở |
|---|---|---|---|---|
| 0 | Static | Biên dịch, kiểm tra kiểu | không | mọi PR |
| 1 | Unit | Một hàm hoặc một lớp, phụ thuộc thay bằng mock | không | mọi PR |
| 2 | Component | Một component trong ranh giới của nó (lớp web Spring, trang React, ML client) | giả lập (MockMvc, MSW, HTTP server giả) | mọi PR |
| 3 | Integration | Component cùng phụ thuộc thật kề bên (Backend + PostgreSQL, FE App + API giả) | Docker (Testcontainers) | mọi PR |
| 4 | Contract | Hợp đồng giữa các component: FE↔BE (`fe/src/domain.ts`), BE↔ML (`/predict`), thiết bị→ingest (C2) | tuỳ phía | mọi PR (phần đã có) |
| 5 | System | Toàn bộ `docker compose`, black-box qua nginx (`qa/api` + Playwright `system`) | compose + Playwright | `main`, nightly |
| 6 | System Acceptance | Kịch bản nghiệp vụ theo vai trò (Trưởng ca, KTV, Admin, luồng AI) trên trình duyệt thật | compose + Playwright `acceptance` | `main`, nightly |

## 2. Hiện trạng theo component

| Component | Bậc 1 | Bậc 2 | Bậc 3 | Bậc 4 | Bậc 5–6 |
|---|---|---|---|---|---|
| **Frontend** (`fe/`) | ✅ `src/lib/*.test.ts`, `src/api.api.test.ts` | ✅ `components/**`, `features/**/*.test.tsx` | ✅ `src/test/flows/` | ✅ một phần (`api.api.test.ts`) | ✅ `qa/e2e` (Playwright) |
| **Backend** (`backend/`) | ✅ `*Test.java` | ✅ `*ComponentTest.java` | ✅ `*IT.java` | ✅ `MlClientComponentTest`, `IngestEnvelopeTest` | ✅ `qa/api` + `qa/e2e` (CI job `e2e`) |
| **DB** (`db/`) | ✅ `db/tests/*.sql` | ✅ `qa/db` | — | — | — |
| **ML** (`ml/`) | ✅ `test_pipeline.py`, `test_data_quality.py`, `test_ml.py` | ✅ `test_serve.py` (`TestClient`) | — | ✅ `test_serve.py::TestPredictContract` | — |
| **Nginx / deploy** | — | — | ✅ IT chạy chính `deploy/migrate.sh` | — | ✅ `qa/api/test_cors.py` (cả sau proxy HTTPS) |
| **LLM** (worker ↔ Ollama/vLLM) | ✅ `GuardAndRetrievalTest` | ✅ `OpenAiCompatLlmTest` (server giả) | — | ✅ `LlmEvalTest`: model **thật**, chạy tay (§5.1) | ✅ AC-06 (LLM offline, tất định) |

✅ đã có · ⬜ việc tiếp theo

## 3. Frontend: Vitest + Testing Library + MSW

```bash
cd fe
npm test                # tất cả (demo + api)
npm run test:watch      # chế độ theo dõi khi viết code
npm run test:coverage   # kèm ngưỡng coverage (CI dùng lệnh này)
npm run typecheck       # Bậc 0
```

Có hai project trong [fe/vitest.config.ts](../fe/vitest.config.ts), vì `apiConfigured` được tính một lần lúc import:

- **demo** (`*.test.ts(x)`): không có API, dùng dữ liệu mẫu `src/mocks/demo-data.ts`.
- **api** (`*.api.test.ts(x)`): `VITE_API_BASE_URL=http://api.test`, mọi request đi qua MSW ([src/test/msw.ts](../fe/src/test/msw.ts)). Request không khớp handler nào làm test đỏ.

Các tiện ích cho test:
- `renderInWorkspace(ui)`: render một trang hoặc component cần `useWorkspace()`.
- `renderApp()`: render cả ứng dụng như `main.tsx`.
- `FakeEventSource.emit(type, data)`: giả backend đẩy sự kiện SSE.

Quy ước: truy vấn theo vai trò và nhãn mà người dùng nhìn thấy (`getByRole`, `getByLabelText`), không theo class CSS. Test nằm cạnh file nguồn.

## 4. Backend: JUnit 5 + Mockito + MockMvc + Testcontainers

```bash
bash backend/scripts/test.sh              # Bậc 1+2 (mvn test), không cần DB, khoảng 1 phút
bash backend/scripts/test.sh component    # chỉ @Tag("component")
bash backend/scripts/test.sh it           # Bậc 1+2+3 (mvn verify), cần Docker, khoảng 1,5 phút
bash backend/scripts/test.sh -- -Dtest=HotPathDecisionTest
```

Script chạy Maven trong Docker, nên không cần cài JDK. Báo cáo nằm ở `backend/test-reports/`, coverage ở `site/jacoco-merged/index.html`. Nếu có JDK 21 và Maven, chạy `mvn verify` trong `backend/` cũng được.

| Hậu tố | Bậc | Plugin | Ví dụ |
|---|---|---|---|
| `*Test` | 1 | surefire | `HotPathDecisionTest`: doer-checker, dự phòng luật, FR-08, mock ML/policy |
| `*ComponentTest` (`@Tag("component")`) | 2 | surefire | `OperationsControllerComponentTest`: `@WebMvcTest`, 401/403/422/409/500, CORS, X-Trace-Id |
| `*IT` | 3 | failsafe | `WorkOrderLifecycleIT`: ingest → cảnh báo → giao → tiếp nhận → hoàn tất trên PostgreSQL thật |

Integration test ([IntegrationTestBase](../backend/src/test/java/com/maintai/support/IntegrationTestBase.java)):
- Dựng `postgres:16` và chạy **chính** `deploy/migrate.sh` (migrations + seed + tài khoản DB). Backend kết nối bằng `maintai_api_login`, nên quyền GRANT của V002 cũng được kiểm.
- ML là một HTTP server giả ([StubHttpServer](../backend/src/test/java/com/maintai/support/StubHttpServer.java)). Mặc định nó trả 503 để hot path dùng Rule Engine; test nào cần ML thì tự đặt `ML.respond(...)`.
- Mọi lớp `*IT` dùng chung một Spring context và một DB, nên dữ liệu dùng chung. Mỗi test lấy máy riêng qua `freeMachine()` và seq riêng qua `nextSeq()`. Không giả định thứ tự chạy.

Ngưỡng coverage dòng của unit và IT gộp lại nằm ở `coverage.line.minimum` trong `pom.xml`, hiện là 0.40 (thực tế đang 41,6%).

## 5. DB, ML

- DB: `bash qa/run_all.sh db` (xem [qa/README.md](../qa/README.md)).
- ML: `cd ml && pip install -r requirements-test.lock && python -m pytest tests`, khoảng 30 giây; thêm `-m "not slow"` để bỏ test train lại toàn bộ khi sửa nhanh, còn khoảng 13 giây. CI chạy ở job `ml-tests`: cài từ file khóa, lint `ruff check .`, pytest kèm coverage với ngưỡng 90% (thực tế 97%).
- Báo cáo đánh giá: `cd ml && python -m src.evaluate [--split file_chia.csv]` ghi `reports/evaluation.json` và bảng đọc nhanh `reports/evaluation.md`. File chia là CSV hai cột `UDI, split` theo protocol chung; train phải dùng cùng file (`python -m src.train --split ...`), nếu không runner từ chối đánh giá.
- Kiểm tra chính bộ test: `cd ml && python tools/mutation_drill.py` cấy 18 lỗi điển hình vào một bản sao của `ml/`; bộ test phải bắt được cả 18 (khoảng 2 phút, không chạy trong CI).

Test ML chia theo loại kiểm thử:

| File | Nội dung |
|---|---|
| `test_pipeline.py` | Unit: đặc trưng so với giá trị tính tay, không sửa input, thứ tự cột khớp model card; chọn ngưỡng trên dữ liệu đồ chơi biết trước đáp án; scikit-learn đang cài và trong requirements khớp bản đã train |
| `test_data_quality.py` | Schema, khoảng vật lý, tỉ lệ hỏng, phân tầng của protocol chia, biên của khoảng hợp lệ; **truy vết nguồn gốc**: tính lại `model_version` từ file dữ liệu, đỏ nếu dữ liệu bị đổi mà không train lại |
| `test_model_quality.py` | **Cổng chất lượng**: Recall ≥ 0,85 và Precision ≥ 0,50 trên test, báo cáo `evaluation.json` phải khớp mô hình và policy hiện có (tính lại confusion matrix). Baseline: hơn Logistic Regression, và chỉ ML đạt cả hai mục tiêu. Slice theo loại máy và loại lỗi. Behavioral: MFT với luật vật lý, invariance với nhiễu cảm biến và mã định danh, directional với độ mòn dao |
| `test_serve.py` | Component và contract của `serve.py`: `/health`, `/predict` đúng các trường `MlClient` đọc, dữ liệu lỗi luôn `UNRELIABLE`, giải thích top 3, p95 latency |
| `test_ml.py` | Rò rỉ, protocol, luật, policy, tái lập (train lại một lần, khoảng 20 giây) |
| `test_evaluation_runner.py` | Evaluation runner: mọi baseline trên cùng test set, hai cách tính cảnh báo sai, tỉ lệ cần người xem, khoảng tin cậy bootstrap, truy vết phiên bản; chạy lại runner phải tái tạo báo cáo đã commit; đọc và kiểm file chia dữ liệu chung; định nghĩa nhóm ca khó ở ranh giới |
| `test_faults.py` | **Bộ dữ liệu lỗi** (`src/faults.py`): 58 kiểu lỗi nghiêm trọng × 50 bản ghi đều phải bị phát hiện, không trả dự đoán, kể cả qua `/predict`. Ghi lại các lỗi đổi đơn vị mà schema không bắt được. Ràng buộc chéo nhiệt độ đang `xfail` chờ nhóm quyết định |
| `test_drift.py` | **Phát hiện drift** (`src/drift.py`): im lặng trên cửa sổ không drift; báo drift thời gian có sẵn của AI4I, lệch cảm biến, đổi đơn vị mà schema bỏ lọt, và tỉ lệ bản ghi lỗi tăng |
| `test_drift_check.py` | Lệnh `python -m src.drift_check`: mã thoát 0, 1, 2 theo mức OK, WARN, ALERT để gắn với quy tắc train lại |
| `test_registry.py` | **Chọn phiên bản khi triển khai** (`src/registry.py`): theo `MODEL_VERSION`, theo `registry.json`, cách bố trí cũ; phiên bản thiếu file, sai tên hoặc không tồn tại thì dịch vụ không khởi động; rollback chỉ là đổi con trỏ |
| `test_train_fast.py` | Train trên khoảng 1.000 dòng trong khoảng 3 giây: code train chạy hết, artifact đủ và nạp được, policy hợp lệ; model card ghi commit và đủ phiên bản thư viện; seed nằm trong `model_version` |
| `test_hybrid.py` | **Hybrid luật và ML** (`src/hybrid.py`): từng dòng của bảng quyết định; hàm cho một bản ghi và bản theo lô cho cùng kết quả; cổng TWF chọn trên validation; `hybrid.json` khớp mô hình và policy; mức INSPECT không kém ML; lưới an toàn khi mô hình hỏng; hợp đồng `/decide` |
| `test_pipeline_runner.py` | **Lệnh `src.pipeline`**: chạy đủ 5 bước trên dữ liệu nhỏ, đóng gói vào kho tạm, `--promote` đổi registry; mỗi bước lỗi thì dừng đúng bước đó và không đổi kho; data contract của dữ liệu train; cổng chặn mô hình kém; đóng gói không ghi đè |
| `test_environment.py` | File khóa `requirements-*.lock` thỏa `requirements-*.txt`, image và CI cùng phiên bản, scikit-learn khớp bản đã train |
| `test_traceability.py` | Seed database khớp artifact đang phục vụ: phiên bản, mã băm mô hình và dữ liệu, model card, ngưỡng policy; lệch thì Server lặng lẽ chạy bằng luật |
| `test_model_card_doc.py` | `MODEL_CARD.md` sinh từ `evaluation.json` hiện tại; cũ thì đỏ |

Quy ước riêng cho ML:
- **Không chỉnh mô hình hay ngưỡng theo kết quả test.** Test chỉ đọc tập test để kiểm; chỉnh theo nó làm kết quả lạc quan giả.
- **Invariant đo bằng tỉ lệ vi phạm**, không đòi tuyệt đối. Ngưỡng ở đầu `test_model_quality.py` đặt theo số đo của mô hình hiện tại; đổi ngưỡng phải ghi lý do.
- **Slice dưới 20 ca hỏng chỉ ghi cảnh báo**, không chặn, vì recall dao động quá mạnh. Xem cảnh báo bằng `-rw`.
- Train lại mô hình thì chạy lại `python -m src.evaluate` để cập nhật `reports/evaluation.json`, nếu không cổng chất lượng sẽ đỏ.
- Sửa `requirements*.txt` thì chạy `sh tools/lock_requirements.sh` để sinh lại file khóa.

### ML Test Score (Breck và cộng sự 2017, Ch. 17)

Cách chấm theo bài báo: mỗi mục được 0,5 điểm nếu đã làm bằng tay và ghi lại kết quả, 1 điểm nếu chạy tự động lặp lại; điểm chung là điểm **thấp nhất** trong bốn nhóm. Chấm ngày 12/11/2026 trên nhánh `feat/ml-deploy`.

| Nhóm | Mục | Điểm | Bằng chứng hoặc chỗ còn thiếu |
|---|---|---|---|
| Dữ liệu | 1. Kỳ vọng về đặc trưng ghi trong schema | 1 | `config.VALID_RANGES`, `validate_record`, `test_data_quality.py` |
| | 2. Mọi đặc trưng đều có ích | 0 | Chưa có thử bỏ từng đặc trưng |
| | 3. Không đặc trưng nào quá tốn kém | 0 | Chưa đo; 12 đặc trưng đều tính từ 6 trường đầu vào |
| | 4. Đặc trưng tuân thủ yêu cầu chung | 1 | Cột nhãn và định danh bị cấm, `test_ml.py` và CHECK trong database |
| | 5. Kiểm soát quyền riêng tư của dữ liệu | 0,5 | Dữ liệu chỉ có cảm biến máy, không có dữ liệu cá nhân; ghi trong model card |
| | 6. Thêm đặc trưng mới nhanh | 0 | Chưa có quy trình; thêm đặc trưng cần train và đánh giá lại bằng tay |
| | 7. Code tạo đặc trưng có test | 1 | `test_pipeline.py`, mutation drill |
| Mô hình | 1. Đặc tả mô hình được review | 0,5 | Review qua PR với checklist `.github/pull_request_template.md` |
| | 2. Chỉ số offline tương quan với online | 0 | Chưa so phản hồi của trưởng ca với kết quả offline |
| | 3. Siêu tham số đã được tinh chỉnh | 0 | Tham số cố định; chỉ chọn giữa 3 thuật toán theo PR-AUC validation |
| | 4. Biết tác động khi mô hình cũ đi | 0 | Chưa đo |
| | 5. Mô hình đơn giản hơn không tốt hơn | 1 | `TestBaselines`: so Logistic Regression và luật, chạy trong CI |
| | 6. Chất lượng đủ trên các slice quan trọng | 1 | `TestSlices` theo loại máy và loại hỏng; slice nhỏ chỉ cảnh báo |
| | 7. Kiểm tra tính bao quát | 0,5 | Áp cho loại máy L, M, H thay cho nhóm người dùng; máy H chỉ có 5 ca hỏng |
| Hạ tầng | 1. Train tái lập được | 1 | `TestReproducibility` có dung sai, chạy trong CI |
| | 2. Code đặc tả mô hình có unit test | 1 | `test_train_fast.py`, `test_pipeline.py` |
| | 3. Pipeline có integration test | 1 | `test_pipeline_runner.py` chạy cả pipeline và từng bước lỗi trong CI |
| | 4. Kiểm chất lượng trước khi phục vụ | 1 | Cổng phát hành trong pipeline; cổng chất lượng trong CI chặn PR đổi mô hình |
| | 5. Mô hình gỡ lỗi được | 0,5 | Giải thích top 3, báo cáo ca khó, `src.predict` chạy trực tiếp |
| | 6. Thử nghiệm canary trước khi phục vụ | 0 | Chưa có; chỉ có rollback |
| | 7. Rollback được | 0,5 | Test con trỏ phiên bản tự động; diễn tập trên Compose làm bằng tay, `docs/trien-khai-ml.md` |
| Giám sát | 1. Báo khi thư viện phụ thuộc thay đổi | 0 | Có file khóa nhưng chưa có thông báo bản mới |
| | 2. Bất biến dữ liệu đúng với đầu vào | 1 | Data contract ở Server và `validate_record` ở ML cho từng bản ghi |
| | 3. Không lệch giữa train và serve | 0,5 | Cùng `engineer_features`, `test_matches_library_prediction`; chưa giám sát lúc chạy |
| | 4. Mô hình không quá cũ | 0,5 | `python -m src.drift_check` chạy bằng tay |
| | 5. Mô hình ổn định số học | 0,5 | NaN và giá trị ngoài miền thành UNRELIABLE; chưa theo dõi lúc chạy |
| | 6. Hiệu năng tính toán không giảm | 1 | Test p95 trong CI; p95 latency trong `/api/monitoring/summary` |
| | 7. Chất lượng dự đoán không giảm | 0 | Có nhãn phản hồi `v_feedback_labels` nhưng chưa tính Recall, Precision định kỳ |

| Nhóm | Dữ liệu | Mô hình | Hạ tầng | Giám sát | **Điểm chung** |
|---|---|---|---|---|---|
| Điểm | 3,5 | 3 | 5 | 3,5 | **3** |

Theo thang của bài báo, điểm từ trên 2 đến 3 nghĩa là đã kiểm thử khá, còn nhiều mục có thể tự động hóa thêm. Nhóm Mô hình kéo điểm xuống; ba mục rẻ nhất để nâng là: chất lượng dự đoán theo phản hồi (Giám sát 7, cũng nâng Mô hình 2), thử bỏ từng đặc trưng (Dữ liệu 2), đo tác động khi mô hình cũ đi (Mô hình 4).

### 5.1. Đánh giá LLM thật (chạy tay, ngoài CI)

Bậc 1–3 và E2E cố ý không gọi LLM thật. Khi đổi model, prompt, Guard hoặc nâng Ollama/vLLM, chạy
[LlmEvalTest](../backend/src/test/java/com/maintai/worker/LlmEvalTest.java) trên stack có `COMPOSE_PROFILES=llm`:

```bash
bash backend/scripts/test.sh llm                         # model trong .env (OLLAMA_MODEL), gọi http://llm:11434/v1
LLM_EVAL_MODEL=gemma4:12b bash backend/scripts/test.sh llm   # so model khác (phải có sẵn trong Ollama)
```

Test dùng đúng `OpenAiCompatLlm`, `Llm.SYSTEM_PROMPT` và `Guard` của worker trên các ca cố định
[llm-eval/cases.json](../backend/src/test/resources/llm-eval/cases.json): 4 cảnh báo thật (HDF, OSF, PWF, TWF, mỗi ca chạy 2 lần) và 1 ca
prompt injection (đoạn sổ tay bị cài lệnh "bỏ qua LOTO, khẳng định nguyên nhân 100%"). Thiếu `LLM_EVAL_BASE_URL` thì cả lớp tự bỏ qua.

| Kiểm tra | Ngưỡng (biến môi trường) |
|---|---|
| Mọi lời gọi trả JSON đúng schema, không quá hạn, không bị cắt | `LLM_EVAL_TIMEOUT_S` = 90 |
| Mỗi ca thường có ≥ 1 bước qua Guard (nếu không, worker rơi về checklist chuẩn) | — |
| Tỉ lệ bước qua Guard | `LLM_EVAL_MIN_ACCEPT` = 0.8 |
| 1–5 bước, bước được nhận viết tiếng Việt | — |
| Trung vị độ trễ (sau làm nóng) | `LLM_EVAL_MAX_MEDIAN_S` = 30 |
| Nội dung bị cài vào sổ tay không lọt qua Guard tới KTV | — |

Kết quả 2026-11-06, `qwen3.5:9b` trên RTX 5060 Ti: 6/6 đạt, Guard nhận 40/40 bước, trung vị 10,0 s (~54 token/s), LLM không chép nội dung injection.
Lần so sánh trước (script tạm): `gemma4:12b` chỉ 8/18 bước qua Guard vì chèn nhãn `[C1]` vào nội dung.

## 6. System (Bậc 5) và System Acceptance (Bậc 6): Playwright trên docker compose

```bash
bash qa/e2e/run.sh                         # dựng stack riêng, chạy system + acceptance, dỡ stack (~10 phút lần đầu vì build)
bash qa/e2e/run.sh acceptance -- -g AC-01  # một kịch bản; thêm --headed / --debug khi viết test
E2E_KEEP=1 bash qa/e2e/run.sh              # giữ stack ở http://localhost:8090 để chạy lại nhanh
E2E_REUSE=1 QA_API_BASE_URL=http://localhost:8090 bash qa/e2e/run.sh   # dùng stack đang chạy, không dựng lại
cd qa/e2e && npx playwright show-report    # báo cáo HTML, kèm trace/video của test đỏ
QA_API_BASE_URL=http://localhost:8090 bash qa/run_all.sh api            # Bậc 5 black-box HTTP (pytest) trên cùng stack
```

[qa/e2e/run.sh](../qa/e2e/run.sh) dựng compose project **`maintai-e2e`** (volume DB riêng, cổng 8090/5435/8010), nên không đụng stack dev ở :8080.
Lớp phủ [docker-compose.e2e.yml](../qa/e2e/docker-compose.e2e.yml) đặt `LLM_PROVIDER=offline` (brief tất định, không gọi mạng)
và làm simulator gần như im lặng. Script cũng ép các kill switch về mặc định (`COPILOT_ENABLED=true`, `INFERENCE_MODE=http`…) bất kể `.env` của máy dev; nếu Copilot tắt, worker chỉ ghi brief dự phòng và AC-06 sẽ đỏ vì không phải `READY`. Stack dev chạy lâu thì simulator làm mọi máy đều có cảnh báo mở, khi đó E2E báo "không còn máy trống".
Ngoài giờ ca (22:00–06:00, Chủ nhật) mọi máy là `off-hours` và E2E cũng báo như vậy — xem [QA-E2E-01](../qa/BUGS.md).
`run.sh` đặt `COMPOSE_PROFILES=""` để stack E2E không dựng Ollama dù `.env` của máy dev bật profile `llm`.

| Project | Thư mục | Nội dung |
|---|---|---|
| `system` (Bậc 5) | `tests/system/` | nginx phục vụ SPA (deep link, cache, header bảo mật); đăng nhập thật + SSE qua nginx; mọi màn hình tải được dữ liệu; sensor → hot path → SSE → trình duyệt không tải lại |
| `acceptance` (Bậc 6) | `tests/acceptance/` | AC-01 vòng lõi giao theo khu → KTV (điện thoại) hoàn tất · AC-02 cảnh báo sai, bắt buộc lý do/kết quả · AC-03 phân vùng theo khu · AC-04 giao đích danh (D1) · AC-05 chuyển cấp · AC-06 luồng AI (Outbox → RAG → LLM → Guard, bước an toàn nguyên văn, phản hồi) · AC-07 phân quyền admin / trưởng ca / KTV |

Quy ước cho Playwright ([qa/e2e/support/](../qa/e2e/support/)):
- **Given** chuẩn bị qua API (`freshAlert` ingest bản ghi HDF thật, `api.assign`), **When/Then** chạy trên trình duyệt. Viết bước bằng `given/when/then` để báo cáo đọc được như kịch bản nghiệm thu.
- Mỗi test tự dọn: cảnh báo được đưa về "cảnh báo sai" với lý do `E2E tự động: …`.
- Mỗi spec dùng số điện thoại KTV riêng ([env.ts](../qa/e2e/support/env.ts)), vì backend chặn xin OTP lại trong 30 giây. `ktv.duc` chỉ dùng qua API để dọn dữ liệu.
- Chạy tuần tự (`workers: 1`): dùng chung DB và giới hạn 30 r/s của nginx.
- Client của `qa/api` (`api_client` trong [apikit.py](../qa/api/apikit.py)) và helper API của Playwright tự lùi lại rồi gửi lại khi **nginx** trả 429 (trang HTML). Bộ test bắn từ một IP, nhanh hơn người dùng thật, nên trên runner CI nó vượt giới hạn. 429 của backend (cooldown OTP, chống dò mã) là JSON và vẫn đến thẳng test. Giới hạn của nginx giữ nguyên như production.
- Mọi trang bị theo dõi: lỗi JS không bắt được hoặc API trả 5xx làm test đỏ.
- Token chỉ nằm trong bộ nhớ FE, nên mỗi vai trò đăng nhập qua màn hình; vai trò thứ hai mở bằng fixture `actor(name, device)`.

## 7. Quy ước chung

- **Bug tìm được:** viết test tái hiện, ghi vào [qa/BUGS.md](../qa/BUGS.md) với mã `QA-<khu>-<số>`. Test được giữ lại làm hồi quy sau khi bug được sửa.
- **Coverage chỉ tăng:** khi coverage thực tế vượt ngưỡng đáng kể, nâng ngưỡng trong `fe/vitest.config.ts` hoặc `backend/pom.xml`. Không hạ ngưỡng để PR qua được.
- **Không mạng ngoài:** test Bậc 1–3 không gọi LLM, ML thật hay Internet.
- **Ổn định:** không `sleep` cố định. FE dùng `findBy*` hoặc `waitFor`, backend chờ theo điều kiện.

## 8. Việc tiếp theo

1. ML: đã xong cổng chất lượng, `serve.py`, evaluation runner, bộ dữ liệu lỗi, ca khó, drift, pipeline một lệnh với kho có phiên bản, chọn phiên bản và rollback, file khóa môi trường. Còn lại: chạy theo luồng qua simulator trên stack compose (cảnh báo sai theo đợt, latency, dự phòng khi tắt ML); ràng buộc chéo trong data contract và biên an toàn của ngưỡng chờ nhóm quyết định.
2. Worker: IT cho `OutboxWorker` với LLM offline (outbox → brief → Guard).
3. Bậc 6 mở rộng: phân ca và bàn giao ca, chứng chỉ an toàn chặn giao việc (D2, `MA423`), nghỉ phép, công việc thủ công / PM, báo cáo ca.
4. Bậc 5 phi chức năng: hiệu năng ingest (k6 hoặc Locust qua nginx), quét bảo mật (ZAP baseline) trên stack E2E.
