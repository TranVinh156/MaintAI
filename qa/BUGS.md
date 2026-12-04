# MaintAI: sổ theo dõi bug QA

Mỗi bug có một test tái hiện gắn `@pytest.mark.bug("<ID>")`. Test đỏ khi bug còn mở, xanh khi đã sửa; sau khi sửa, test được giữ lại làm hồi quy.

**Trạng thái 2026-11-04:** cả 10 bug đã sửa và được QA xác nhận. Toàn bộ 190 test đạt (DB 91, API 99, SQL gốc 71/71).
Chạy riêng các test bug: `cd qa && .venv/Scripts/python -m pytest -m bug -p no:cacheprovider`.

| ID | Mức | Thành phần | Giao cho | Trạng thái |
|---|---|---|---|---|
| QA-DB-01 | **Cao** | `fn_alert_transition` (V001) | maintai-d8 | **Đã sửa** (V004), QA xác nhận 2026-11-04 |
| QA-BE-02 | **Cao** | cấu hình backend | maintai-d8 | **Đã sửa** theo JUnit của backend; QA chưa kiểm độc lập (HTTP không kiểm được) |
| QA-BE-03 | Trung bình | xác thực backend | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-DB-02 | Trung bình | bảng chỉ-ghi-thêm (V001) | maintai-d8 | **Đã sửa** (V004), QA xác nhận 2026-11-04 |
| QA-BE-04 | Thấp | ánh xạ lỗi DB → HTTP | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-BE-01 | Thấp | chặn rò nhãn khi ingest | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-DB-03 | Thấp | `db/tests/test_schema.sql` | maintai-d8 | **Đã sửa**, QA xác nhận 2026-11-04 (71/71) |
| QA-API-03 | Trung bình | `POST /api/work-orders/:id/complete` | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-API-02 | Thấp | `POST /api/work-orders/:id/recommendation-feedback` | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-API-01 | Thấp | `POST /api/ingest` (gửi lại) | maintai-d8 | **Đã sửa**, QA xác nhận qua HTTP 2026-11-04 |
| QA-BE-05 | Thấp | ánh xạ lỗi validate tham số (`@Validated`) | phiên setup kiểm thử | **Đã sửa** 2026-11-05, JUnit `OperationsControllerComponentTest` xác nhận |
| QA-E2E-01 | **Cao** (CI nightly luôn đỏ) | dữ liệu E2E phụ thuộc giờ chạy | chưa giao | **Mở** 2026-11-06 |
| QA-E2E-02 | Trung bình | dọn dữ liệu của E2E (`qa/e2e/support/api.ts`) | phiên đo độ trễ | **Đã sửa** 2026-12-02 |

> **2026-11-04:** backend chuyển từ Python sang Java 21 + Spring Boot. Bốn bug QA-BE-* được mang sang bản Java và sẽ được kiểm lại qua HTTP (`qa/api`).
> `qa/backend_unit` chỉ áp dụng cho bản Python và tự bỏ qua khi không còn `backend/app`. Unit test của bản Java nằm ở `backend/src/test` (JUnit, do đội backend viết).

---

### QA-E2E-01: Bậc 5–6 đỏ ngoài giờ ca (22:00–06:00 và Chủ nhật), kể cả job nightly của CI
- **Tái hiện:** chạy `bash qa/e2e/run.sh` lúc 01:10 (giờ VN) ngày 2026-11-06: 7 test Playwright đỏ (navigation KTV, AC-01…AC-06) với
  "không còn máy trống cảnh báo để chạy E2E"; `qa/api` bỏ qua 22 test `test_workflow.py` cùng lý do. 12 test Playwright và 76 test API còn lại đạt.
- **Nguyên nhân:** `db/seed/demo_data.sql` chỉ xếp lịch ca 06:00–14:00 và 14:00–22:00, thứ Hai–thứ Bảy. Ngoài khung đó
  `Mappers.machineStatus` trả `off-hours` cho mọi máy không có nguy cơ (46/47 máy), mà `MaintaiApi.freeMachine` (qa/e2e/support/api.ts)
  và helper tương ứng của `qa/api` loại máy `off-hours`. Cron của `.github/workflows/qa.yml` là `0 18 * * *` = 01:00 giờ VN, đúng vào khung này.
- **Ảnh hưởng:** kết quả E2E phụ thuộc đồng hồ: job nightly đỏ mỗi đêm, và chạy tay buổi tối/Chủ nhật cũng đỏ, che mất hồi quy thật.
- **Hướng sửa (đề xuất):** stack E2E nạp thêm lịch ca phủ 24/7 cho mọi khu (seed riêng qua `qa/e2e/docker-compose.e2e.yml`), hoặc đổi cron sang giờ trong ca
  (vd. `0 3 * * 1-6` = 10:00 giờ VN). Cách đầu tất định hơn.

### QA-E2E-02: E2E không đóng được cảnh báo đã tạo, và không báo gì
- **Tái hiện:** chạy `qa/e2e/perf/run.sh` (100 cảnh báo) trên stack E2E: sau 46 mẫu thì hết máy trống; 46 cảnh báo còn ở
  `ACKNOWLEDGED` với lệnh công việc `PENDING_ACCEPT` ở Khu A. Gọi tay `POST /api/work-orders/{id}/acknowledge` bằng token của
  ktv.duc trả 422 "chưa có hoặc đã hết hạn chứng chỉ: Khoá thẻ cô lập năng lượng (LOTO)".
- **Nguyên nhân:** `MaintaiApi.closeAlert` dọn bằng ktv.duc, nhưng `db/seed/mock_data.sql` cố ý cho LOTO của ktv.duc hết hạn
  (`current_date - 10`) để demo chặn cứng D2, và mọi mẫu checklist đều đòi LOTO. Helper không kiểm mã trả về của
  `acknowledge` và `false-alert`, nên mọi lần dọn đều thất bại mà không có cảnh báo nào.
- **Ảnh hưởng:** mỗi test E2E để lại một cảnh báo mở; chạy lại vài lần trên cùng stack (`E2E_KEEP`/`E2E_REUSE`) thì hết máy
  trống và test đỏ với "không còn máy trống", dễ bị đổ cho simulator.
- **Sửa:** dọn bằng ktv.khanh (Khu D, có LOTO và an toàn điện; không spec UI nào đăng nhập bằng số này), giao/giao lại việc
  cho Khu D, và in lỗi khi tiếp nhận hoặc đánh dấu cảnh báo sai bị từ chối.

### QA-BE-05: Tham số query vượt ràng buộc trả 500 thay vì 422
- **Tái hiện:** `backend/src/test/java/com/maintai/ops/OperationsControllerComponentTest.java::limitOutOfRangeIs422` (`GET /api/alerts?limit=0`)
- **Nguyên nhân:** Controller gắn `@Validated` ở mức lớp nên `@Min`/`@Max` trên `@RequestParam` được kiểm bằng AOP và ném `jakarta.validation.ConstraintViolationException`. `GlobalExceptionHandler` không ánh xạ exception này, nên nó rơi xuống lưới cuối và trả 500 kèm log ERROR.
- **Ảnh hưởng:** Mọi tham số có ràng buộc (`limit` của alerts, readings, ...) trả 500 khi sai. Client không biết lỗi do mình, còn log và cảnh báo vận hành bị nhiễu.
- **Sửa:** Thêm `ConstraintViolationException` vào handler `invalid` (422 "Dữ liệu gửi lên không hợp lệ.").

### QA-DB-01: Truyền `p_expected_version = NULL` thì khoá lạc quan bị bỏ qua
- **Tái hiện:** `qa/db/test_alert_lifecycle.py::test_null_expected_version_does_not_bypass_optimistic_lock`
- **Nguyên nhân:** `IF a.version <> p_expected_version` cho kết quả NULL, nên IF không chạy và không có lỗi MA409. Đây cùng loại bẫy NULL mà db/README.md mục 4 đã cảnh báo.
- **Ảnh hưởng:** Hợp đồng FE không gửi `version`. Nếu backend gọi hàm với NULL, hai trưởng ca thao tác đồng thời sẽ ghi đè nhau mà không ai nhận 409.
- **Sửa:** Thêm migration V004 dùng `CREATE OR REPLACE FUNCTION`, đổi điều kiện thành `IF p_expected_version IS NULL OR a.version <> p_expected_version`. Backend luôn đọc `version` (đã có trong `v_alert_queue`) trong cùng transaction rồi truyền vào.

### QA-BE-02: Backend chạy được với `SESSION_SECRET` mặc định
- **Tái hiện:** `qa/backend_unit/test_rules_and_security.py::test_default_session_secret_is_not_usable`
- **Nguyên nhân:** `config.py` mặc định là `"dev-only-change-me"`, giá trị này nằm công khai trong mã nguồn.
- **Ảnh hưởng:** Nếu deploy mà quên đặt biến môi trường, bất kỳ ai cũng tự ký được token cho mọi `sub`/role (chiếm quyền trưởng ca hoặc admin).
- **Sửa:** Từ chối khởi động khi secret rỗng, trùng giá trị mặc định hoặc ngắn hơn 32 ký tự. Chỉ cho dùng secret dev khi bật cờ rõ ràng, vd `APP_ENV=dev`.

### QA-BE-03: Token trong query string được chấp nhận ở mọi endpoint
- **Test:** `qa/api/test_auth.py::test_token_in_query_string_only_for_sse`
- **Nguyên nhân:** Dependency `current_user` nhận `?access_token=` cho mọi route, trong khi chỉ SSE mới cần.
- **Ảnh hưởng:** Token lộ vào log truy cập của nginx/uvicorn, lịch sử trình duyệt và header Referer.
- **Sửa:** Tách thành dependency riêng chỉ dùng cho `/api/events/stream`. Tốt hơn nữa là dùng ticket SSE ngắn hạn.

### QA-DB-02: Bảng "chỉ ghi thêm" vẫn bị TRUNCATE được
- **Tái hiện:** `qa/db/test_migrations.py::test_append_only_tables_reject_truncate[*]`
- **Nguyên nhân:** Trigger `BEFORE UPDATE OR DELETE ... FOR EACH ROW` không chạy khi TRUNCATE. README ghi "Nhật ký không sửa được ... kể cả với chủ sở hữu", nhưng `audit_log`, `alert_events`, `spare_part_movements` đều xoá sạch được bằng TRUNCATE. Các vai trò ứng dụng không có quyền TRUNCATE, nên rủi ro chỉ đến từ vai trò migrate/owner.
- **Sửa (V004):** Thêm `CREATE TRIGGER <t>_no_truncate BEFORE TRUNCATE ON <t> FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_mutation();` cho cả 3 bảng.

### QA-BE-04: Thông báo lỗi trả về client chứa chi tiết nội bộ của DB
- **Test:** `qa/api/test_contract.py::test_error_body_does_not_leak_internals`
- **Nguyên nhân:** `http_error_from_db` nối `diag.message_primary` vào `detail`, nên client thấy được tên constraint, tên bảng và version nội bộ.
- **Sửa:** Chỉ ghi `message_primary` vào log kèm trace_id. Phần trả về client chỉ gồm thông điệp chung và trace_id.

### QA-BE-01: `find_label_keys` không duyệt vào list
- **Tái hiện:** `qa/backend_unit/test_contract.py::test_label_keys_found_inside_lists[*]`
- **Ảnh hưởng:** Payload kiểu `{"batch": [{"Machine failure": 1}]}` qua được kiểm tra và được lưu vào `sensor_readings.raw`. CHECK của DB cũng chỉ xét khoá cấp 1, nên nhãn rò vào dữ liệu phục vụ (vi phạm ADR chống rò nhãn).
- **Sửa:** Thêm nhánh `elif isinstance(obj, list): for v in obj: found.extend(find_label_keys(v))`.

### QA-DB-03: `test_schema.sql` hỏng khi đã nạp `mock_data.sql`
- **Tái hiện:** `qa/db/test_migrations.py::test_sql_constraint_suite_passes` (fixture nạp mọi seed)
- **Nguyên nhân:** [db/tests/test_schema.sql:184-185](../db/tests/test_schema.sql#L184-L185) chép mục checklist của **mọi** template vào một lệnh công việc. Khi `mock_data.sql` thêm template mới, `ordinal` bị trùng (`work_order_items_work_order_id_ordinal_key`).
- **Sửa:** Lọc theo template, vd `WHERE template_id = (SELECT id FROM checklist_templates WHERE code = 'CHK-TOOL')`. Cập nhật `run_tests.sh` để nạp cả `mock_data.sql`, như vậy bộ test chạy trên đúng dữ liệu mà môi trường dev dùng.

### QA-API-03: Hoàn tất được lệnh công việc chưa tiếp nhận
- **Tái hiện:** `qa/api/test_workflow.py::test_complete_before_acknowledge_rejected`
- **Hiện tại:** lệnh đang `Chờ tiếp nhận`, KTV gọi `complete` thì nhận `200 Đã hoàn tất`. Đã kiểm trong DB: `work_orders.accepted_at = completed_at` (thời gian xử lý bằng 0). `alert_events` ghi ACKNOWLEDGED → IN_PROGRESS → RESOLVED trong cùng một thời điểm.
- **Ảnh hưởng:** Bỏ qua bước "Tiếp nhận" của luồng FE (Chờ tiếp nhận → Đang xử lý → Đã hoàn tất). Thời gian phản hồi và thời gian xử lý trên báo cáo bị sai (bằng 0). Hai KTV cùng khu cũng không còn được bảo vệ khỏi tranh việc: KTV B hoàn tất được việc mà KTV A sắp bấm tiếp nhận.
- **Mong đợi:** `409` với thông báo "Công việc chưa được tiếp nhận", giống cách `false-alert`/`acknowledge` đã kiểm trạng thái.
- **Đã sửa:** `complete`/`false-alert` khi lệnh đang `PENDING_ACCEPT` trả 409. Thêm quy tắc chỉ người đã tiếp nhận hoặc trưởng ca mới kết thúc được lệnh, KTV khác trả 403. Có test riêng: `test_colleague_cannot_finish_work_taken_by_another`, `test_shift_lead_can_finish_work_taken_by_technician`, `test_false_alert_before_acknowledge_rejected`.

### QA-API-02: Phản hồi cho khuyến nghị không tồn tại bị bỏ qua âm thầm
- **Tái hiện:** `qa/api/test_workflow.py::test_feedback_for_unknown_recommendation_is_rejected`
- **Hiện tại:** gửi `{"items":[{"recommendationId":"khong-ton-tai","decision":"accepted"}]}` nhận về `204`, nhưng không có gì được lưu.
- **Ảnh hưởng:** Nếu brief được sinh lại (id mục đổi) trong lúc KTV đang mở màn hình, phản hồi của KTV mất mà FE vẫn báo "đã lưu". Đây đúng là dữ liệu phản hồi mà Copilot cần để đánh giá.
- **Mong đợi:** `422`, kèm danh sách `recommendationId` không thuộc brief đang hiển thị của lệnh công việc.

### QA-API-01: Ingest gửi lại trả kết quả thiếu so với lần đầu
- **Tái hiện:** `qa/api/test_workflow.py::test_ingest_replay_returns_same_result_as_first_call`
- **Hiện tại:** lần gửi lại (`duplicate: true`) giữ nguyên `readingId`, `mode`, `riskScore`, `alertLevel`, nhưng thiếu `prediction.failureTypeScores`, `prediction.ruleHits` và `alert`.
- **Ảnh hưởng:** Thấp. Simulator chỉ cần biết đã nhận. Nhưng hợp đồng "gửi lại trả kết quả đã lưu" bị lệch: client nào dựa vào `alert.id` trong response sẽ mất liên kết khi phải gửi lại.
- **Sửa:** Hàm dựng response cho bản ghi trùng đọc thêm `prediction_failure_type_scores`, `prediction_rule_hits` và cảnh báo gắn với bản ghi (`alerts.trigger_reading_id` hoặc `alert_repeat_hits`).

---

## Ghi nhận khác (chưa phải bug)

- **Dữ liệu do QA sinh ra trên môi trường dev.** Mỗi test luồng nghiệp vụ ingest một bản ghi HDF và đóng cảnh báo bằng "cảnh báo sai". Lệnh công việc có `additionalInstructions = "QA tự động"`, lý do đóng là `"QA tự động: dọn dữ liệu kiểm thử"`. Các cảnh báo này sinh **nhãn 0** trong `v_feedback_labels` (ADR-13). Trước khi xuất nhãn để huấn luyện lại, phải lọc bỏ theo dấu hiệu trên, hoặc chạy QA trên stack riêng (`docker compose down -v` rồi dựng lại).
- **Đã xác nhận đúng thiết kế trên bản Java:** cùng KTV bấm tiếp nhận lại thì trả 200 (idempotent), KTV khác thì 409. Hoàn tất bắt buộc tích đủ mọi mục checklist. Sau khi DONE, mọi thao tác trả 409. SĐT 4 dạng (`09…`, `+84…`, `84…`, có dấu cách) được chuẩn hoá. Xin OTP lại trong vòng 30 s trả 429. `riskScore` theo thang 0–100 và giờ dạng `HH:mm`, khớp FE (có thêm trường `*Iso` đầy đủ múi giờ). `referenceId: ""` chỉ xuất hiện ở mục `UNCERTAINTY`, và FE đã kiểm `reference&&`.

- **57 FK không có index phía con.** Trên hot path có `alerts.trigger_reading_id`, `work_orders.machine_id`, `alert_events.actor_user_id`, `briefs.content_id`. Hiện chưa ảnh hưởng vì không có DELETE, nhưng các truy vấn lịch sử theo người dùng hoặc máy sẽ phải quét toàn bảng khi dữ liệu lớn.
- **Ingest gửi lại đồng thời:** đã xử lý đúng bằng `ON CONFLICT DO NOTHING` và trả lại bản ghi cũ. Test hồi quy: `api/test_workflow.py::test_ingest_concurrent_retry_is_idempotent`.
- **Không có máy trạng thái cho `work_orders` ở tầng DB.** Ở DB, DONE có thể quay về IN_PROGRESS. Bất biến này hoàn toàn do API giữ, và đã có test API `test_completed_work_order_cannot_reopen`.
- **Trigger function của V003 có PUBLIC EXECUTE:** không khai thác được, vì hàm `RETURNS trigger` không gọi trực tiếp được. Test đã loại trừ trường hợp này.
