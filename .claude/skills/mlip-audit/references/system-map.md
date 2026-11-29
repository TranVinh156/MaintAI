# Bản đồ hệ thống MaintAI (để khỏi khảo sát lại)

Số dòng có thể đã lệch — luôn kiểm lại trước khi trích dẫn.

## Nguồn yêu cầu
- `docs/CHỦ ĐỀ 3.docx` — đề bài: phạm vi, Data & AI tasks, FR-01…FR-10, bảng tiêu chí chất lượng (Recall ≥ 0.85 & Precision ≥ 0.50 trên test; FP/1.000; fail-safe 100%; Recall@k truy xuất; ≥ 90% khuyến nghị có căn cứ; p95 ≤ 2s; product value có/không Copilot), giả định ASM-01…05, bảng rủi ro và control bắt buộc. Bắt buộc dùng ML tự huấn luyện + LLM.
- `docs/Thiết-kế-kiến-trúc.pdf` (5 trang) — stakeholders, xưởng CNC 50–100 máy, 20 người dùng (4 trưởng ca + 16 KTV), 16 giờ/ngày 4 ca, sensor 10 phút/lần, 5.000–10.000 request/ngày, mở rộng ×4 trong 5 năm; giả định chi phí: máy hỏng > dự đoán đúng sẽ hỏng > dự đoán hỏng nhưng không hỏng; cho phép kiểm tra sau phiên làm việc hoặc cuối ngày; use case UC01–UC18; kiến trúc monolith 15 bước (sensor → nginx → server → ML → DB → outbox → worker/RAG → LLM → Guard).
- `ml/REPORT.md` — báo cáo ML; `backend/README.md`; `docs/kiem-thu.md` (các bậc kiểm thử); `docs/thiet-ke-phan-he-quan-ly.md` (công việc, nhân sự, ca, PM, MTTA/MTTR).

## Thành phần (docker-compose.yml)
db (postgres 16) → migrate (`deploy/migrate.sh`, migrations V001–V009 + seed) → ml (FastAPI `ml/serve.py` :8001) → api (Spring Boot profile `api`) → seed → simulator; worker (profile `worker`, `.env.worker`); nginx; llm + llm-pull (Ollama, profile `llm`, GPU).

## ML
- `ml/src/train.py` (LR / RF / GB, GB gõ cứng 300/0.06/depth 2, sample weight cân bằng; chọn theo val PR-AUC; ngưỡng alert = ngưỡng cao nhất có val recall ≥ 0.85; watch theo recall 0.95), `data.py` (split 60/20/20 seed 42, `engineer_features`: Power, TempDiff, Strain, StrainRatio), `rules.py` (HDF/PWF/OSF lõi + cửa sổ TWF 200–240), `predict.py` (`_load` joblib, trả score), `policy.py`, `evaluate.py`.
- Artifact (từ 2026-11-12): kho có phiên bản `ml/models/<ver>/` (binary_model.joblib, failure_type_models.joblib, model_card.json, policy.json, evaluation.json/.md) + `ml/models/registry.json` `{"current": ...}`. Hiện chỉ có `maintai-ml-b0f0d488` / `maintai-policy-2133c0cc` (alert 0.5551, watch 0.3121). scikit-learn 1.6.1; môi trường khoá `requirements-serve.lock`, `requirements-test.lock`.
- Chọn phiên bản: `src/registry.py` (`MODEL_VERSION` → registry.json → models/ phẳng; sai thì không khởi động). `src/predict.py` `active_models_dir()`, `_load_dir` (không kiểm hash).
- Pipeline: `python -m src.pipeline [--promote]` = validate_data → train (ra `runs/<id>/candidate`) → evaluate → gate (Recall ≥ 0.85, Precision ≥ 0.50 trên test, giá trị điểm) → package (không ghi đè); log `runs/<id>/run.json`. Workflow `.github/workflows/ml-train.yml` (workflow_dispatch, không tự commit/triển khai).
- Đánh giá: `src/evaluate.py` — GB/RF/LogReg/luật đầy đủ/luật lõi trên cùng test, CI bootstrap 1000, ECE/Brier, human_review_rate, 2 cách tính báo sai, ca khó (`src/hard_cases.py`), `--split` file UDI,split. Không có đánh giá ML∪luật (chính sách đang chạy).
- Drift: `src/drift.py` (PSI/KS, ngưỡng 0.1/0.2, UNRELIABLE ≥ 5%), `src/drift_check.py` CSV → mã thoát 0/1/2. Lỗi dữ liệu: `src/faults.py` (58 kiểu × 50 bản ghi).
- Đăng ký DB: `ml/tools/register_model.py` sinh SQL (archive cũ, promote mới, model_stage_events, bốn mắt) → pipe vào psql. Tài liệu: `ml/MODEL_CARD.md` (sinh tự động), `docs/trien-khai-ml.md` (kiến trúc triển khai, runbook + diễn tập rollback, quy tắc train lại, load test). Công cụ khác: `tools/load_test.py`, `tools/mutation_drill.py` (16 đột biến), `tools/sync_check.py` (repo maintai-ml).
- Giả định tải trong ML: `config.ROWS_PER_SHIFT = 30 × 480` (khác tài liệu kiến trúc — xem bổ sung G29).
- `serve.py`: `/predict` (+ giải thích occlusion top-3 so với trung vị tập train tính lúc khởi động), `/health`, `/validate`.

## Backend (backend/src/main/java/com/maintai)
- `ingest/HotPathService.java` — `decide()`: data contract → RuleEngine → ML → policy; doer-checker (luật cốt lõi nâng NORMAL/WATCH lên INSPECT, source RULE); lỗi ML → RULE_FALLBACK; `POLICY_MODEL_MISMATCH`; ghi readings/predictions/explanations/rule hits trong một transaction; `openAlert` → `fn_alert_open` (một cảnh báo mở cho mỗi máy × loại).
- `ingest/DataContract.java`, `RuleEngine.java` (parity với rules.py qua `RuleEngineParityTest` + `src/test/resources/ai4i_rule_flags_expected.csv`), `MlClient.java`, `PolicyService.java` (đọc policy active từ DB).
- `ops/` — `WorkflowService`, `BriefService` (đọc brief đã qua Guard; `request()` tạo job mới), `Mappers` (riskScore ×100), `OperationsController`, `Watchdog`, `EventBroadcaster` (SSE).
- `worker/` — `OutboxWorker` (TOP_K 5, khoá cache brief, fallback checklist mẫu), `Retrieval` (BM25 K1 1.5 B 0.75 + độ phủ, RRF 60, unigram+bigram tiếng Việt), `Guard` (trích dẫn trong top-k, không số ngoài đoạn, chặn khẳng định nguyên nhân/thao tác bỏ an toàn, khối an toàn nguyên văn), `Llm` (`PROMPT_VERSION` "brief-v1", SYSTEM_PROMPT zero-shot), `OpenAiCompatLlm` (temperature 0.2, max_tokens 2000, json_schema), `AnthropicLlm`, `OfflineLlm`.
- `admin/MonitoringController` — `/api/health`, `/api/monitoring/summary` (FE không dùng).
- `manage/PmScheduler` — PM theo lịch (`interval_days`).
- `simulator/` — `Ai4iDataset` (toàn bộ 10k dòng, `pool(type, failed)`), `SensorSimulator` (chọn dòng ngẫu nhiên, tiêm lỗi missing/invalid…).

## DB (db/migrations)
- V001: registry `model_versions` (stage, artifact_sha256, training_data_sha256), `model_stage_events`, `policy_versions` (draft/approved/active, bốn mắt), `kb_documents`/`kb_chunks`/`kb_chunk_key_points`/`kb_versions` (evidence_threshold, eval_metrics); `predictions` (purpose SERVING/RESCORE); `alerts` (source ML/RULE/SYSTEM, outcome); `briefs`, `brief_contents`, `brief_items`, `brief_feedback`; `incidents`; view `v_feedback_labels`.
- V005: máy, lệnh công việc, PM; V006–V007: nhân sự, kỹ năng, ca, vắng mặt, giờ công; V008: mã máy/mặt bằng; V009: `brief_items.origin`.
- Seed: `demo_data.sql` (model/policy/KB đăng ký thủ công), `mock_data.sql`, `reference_data.sql`.

## Frontend (fe/src)
- `domain.ts` (`Alert` không có `source`), `lib/status.ts` (`formatRisk` → "%"), `features/` (alerts, tasks/MaintenanceBrief, monitor = giám sát máy, reports/ShiftReportPage MTTA/MTTR, …).

## Kiểm thử / CI
- `.github/workflows/qa.yml`: fe-tests, backend-tests (`mvn verify`, Testcontainers), db-and-unit (SQL + `qa/backend_unit`, gồm parity khoảng hợp lệ ML↔DataContract `test_contract.py::test_training_domain_matches_ml_config`), **ml-tests** (từ 2026-11-12: ruff, pytest, coverage ≥ 90%), e2e (main/nightly/nhãn).
- ml/tests: 189 passed + 1 xfail (đo 2026-11-13, ~61 s, Python 3.12 venv). `docs/kiem-thu.md` §5 có tự chấm ML Test Score = 3 (Dữ liệu 3,5 · Mô hình 3 · Hạ tầng 5 · Giám sát 3,5).
- `backend/src/test/.../LlmEvalTest.java` — chạy tay với LLM thật, 5 ca (`llm-eval/cases.json`).

## Số liệu nền đã đo (model b0f0d488, policy 2133c0cc — đo lại 2026-11-13, không đổi)
| Phép đo | Giá trị |
|---|---|
| Test: ML / luật cốt lõi / ML∪luật | 59TP-45FP / 57TP-0FP / 59TP-45FP (luật không bao giờ nâng mức trên AI4I) |
| Test: cảnh báo chỉ ML (ngoài luật) | 47, trong đó 2 hỏng thật |
| Hiệu chỉnh (test) | INSPECT hiển thị TB 83% vs thực 57%; WATCH 42% vs 5% |
| Train / val / test recall–precision | 0.970–0.672 / 0.853–0.580 / 0.868–0.567 |
| Test theo loại dự đoán (cảnh báo/đúng) | HDF 33/27, OSF 16/16, PWF 13/13, TWF 42/3 |
| Chữ ký brief trên toàn AI4I | 497 cảnh báo → 95 chữ ký; top-10 chiếm 212 cảnh báo |
| Hash | binary_model d0e36c9a… (khớp seed), data dc6630cd… (khớp seed), failure_type_models 5675d55e… (không đăng ký) |
| Hiệu chỉnh trong evaluation.json (test) | GB ECE 0.073, Brier 0.028; RF ECE 0.007, Brier 0.009 |
| Latency dịch vụ ML (load_test, 12/11) | /predict p95 16,6 ms (1 đồng thời), 220 ms (10), 861 ms (50); trần ~70 req/s; batch 100 bản ghi ~7.300 bản ghi/s |
| Ca khó (test) | twf_window 172 bản ghi/24 hỏng, recall 0.75, 30 báo sai; near_threshold 31/1, recall 0 |

## Ghi chú đo lường (từ Ch.5)
- "Báo sai trên 1.000 bản ghi hợp lệ" theo đề bài = FP × 1000 ÷ tổng số bản ghi (test: 45/2000 = **22.5**, khớp REPORT). Ở Ch.2–3 audit đã dùng 23.3 (chia cho bản ghi không hỏng) — scripts nay in cả hai, nhãn `fp_per_1000_valid` / `fp_per_1000_neg`.
- Precision phụ thuộc tỉ lệ hỏng π (TPR 0.868, FPR 0.0233): π 3.4% → 0.567; 1% → 0.273; 0.1% → 0.036; 0.01% → 0.004.
- Tải ước tính: 100 máy × 6 bản ghi/giờ × ca 4 giờ = 2.400 bản ghi/ca → ≈ 56 bản ghi báo sai/ca, ≈ 14/KTV/ca (4 KTV) trước khử trùng.
- Báo cáo ca: `manage/ReportController.java` — MTTA/MTTR tính trên `work_orders` mọi origin, trung bình; vòng đời cảnh báo ở `alert_events` (OPEN, ESCALATED, ACKNOWLEDGED, IN_PROGRESS, RESOLVED, FALSE_ALARM; transitions trong `db/seed/reference_data.sql`).
- Danh sách cảnh báo xếp theo `opened_at DESC` (`ops/WorkflowService.java`), không theo rủi ro/độ quan trọng.

## Ghi chú kiến trúc / vận hành (từ Ch.8–13, 2026-11-13)
- ML: kho phiên bản `ml/models/<ver>/` + `registry.json`; `src/registry.py` chọn phiên bản lúc khởi động (MODEL_VERSION → registry → phẳng), sai thì không khởi động; `src/pipeline.py` 5 bước (validate_data → train → evaluate → gate → package), nhật ký `runs/<id>/run.json`; `release_gate` (~135) so Recall/Precision test với mục tiêu; workflow `.github/workflows/ml-train.yml` (workflow_dispatch); job `ml-tests` trong qa.yml; `tools/register_model.py` sinh SQL đăng ký (hash thật); runbook + diễn tập rollback ở `docs/trien-khai-ml.md`; `/predict_batch`; file khoá `requirements-*.lock`.
- Telemetry UI: schema `telemetry.ui_sessions` / `ui_events` (V001 ~739-762) — không có code ghi.
- SSE: `EventBroadcaster` LISTEN kênh pg_notify → nhiều instance api vẫn nhận sự kiện.
- Healthcheck trong compose: db (~42), ml (~71), api (~85), llm (~152); worker và simulator không có.
- Cờ khẩn cấp (env, cần khởi động lại): `INFERENCE_MODE=rules`, `COPILOT_ENABLED=false`, `INGEST_PAUSED=true`; `ML_TIMEOUT_MS` 1500, `LLM_TIMEOUT_S` 60 (application.yml ~36-55).
- Tăng trưởng ước tính: 100 máy × 6 bản ghi/giờ × 16 giờ × 365 = 3,5 triệu bản ghi/năm → ≈ 22 triệu dòng hot path/năm; ×4 máy → ≈ 88 triệu/năm. Index BRIN trên `sensor_readings.received_at`.
- db/README.md dòng 3 nhắc Redis — không tồn tại trong hệ thống.

## Ghi chú QA (từ Ch.14–19, 2026-11-13)
- Script mới `scripts/split_protocol_check.py` (`--repeat` cho 20 seed, ~3–5 phút): so chia ngẫu nhiên theo dòng / theo UDI / theo khối 100 dòng. Kết quả: xem G43, G44.
- `ml/tests/test_model_quality.py`: TestBaselines (so LR, luật), TestSlices (loại máy, loại hỏng; slice < SLICE_MIN_N chỉ cảnh báo), TestBehavior (MFT luật vật lý, invariance nhiễu, directional tool wear, invariance định danh).
- `ml/tools/mutation_drill.py`: cấy lỗi vào bản sao ml/ rồi chạy pytest.
- ML Test Score tự chấm ở docs/kiem-thu.md §5 (12/11): Dữ liệu 3,5 · Mô hình 3 · Hạ tầng 5 · Giám sát 3,5 → điểm chung 3.
- PR template `.github/pull_request_template.md` có checklist ML (rò rỉ, tập test chỉ đọc, so với phiên bản đang chạy).
- E2E/acceptance chạy LLM offline (qa/e2e/docker-compose.e2e.yml); LLM thật chỉ qua LlmEvalTest chạy tay.
- Coverage gate: backend 0.40 dòng (pom.xml ~29), FE lines 35 (vitest.config.ts ~32), ML 90 (qa.yml ~130). Không có SpotBugs/ESLint.
