# MaintAI — Thiết kế và chuẩn hoá cơ sở dữ liệu

PostgreSQL 16 là nguồn sự thật duy nhất (ADR-03). Redis chỉ giữ hàng đợi, pub/sub và cache, nên mất Redis không mất dữ liệu nghiệp vụ.
Thiết kế này mở rộng bảng dữ liệu ở mục 3.6 của *Thiết kế kiến trúc hệ thống* và đối chiếu với hợp đồng API của FE (`fe/src/domain.ts`, `fe/README.md`).

```
db/
├── migrations/V001__core_schema.sql      53 bảng, 9 view, 4 hàm nghiệp vụ
├── migrations/V002__roles_and_grants.sql  vai trò DB: maintai_api, maintai_worker, maintai_analyst
├── migrations/V003__outbox_and_crud.sql   bảng outbox_events + trigger (cảnh báo FAILURE_RISK → brief → outbox),
│                                          NOTIFY khi brief đổi trạng thái, quyền CRUD máy/khu cho api
├── migrations/V004__hardening.sql         version NULL không bỏ qua được khoá lạc quan; chặn TRUNCATE bảng chỉ-ghi-thêm
├── migrations/V005__machines_work_orders.sql  hồ sơ máy, ưu tiên/hạn công việc, work_order_events (trigger), v_pm_due theo kỳ
├── migrations/V006__staff_skills_shifts.sql   kỹ năng + chứng chỉ (chặn cứng), ghi users qua fn_user_save, ca trực, fn_on_duty
├── migrations/V007__absences_labor.sql        nghỉ phép, giờ công
├── migrations/V008__machine_codes_layout.sql  mã máy <loại><khu><4 số> (CNCA0001), vị trí dãy/ô trên mặt bằng xưởng
├── migrations/V009__brief_item_origin.sql     brief_items.origin (LLM | TEMPLATE | SYSTEM): đánh dấu đoạn do LLM sinh
├── migrations/V010__brief_insufficient_evidence.sql  INSUFFICIENT_EVIDENCE kèm checklist chuẩn, briefs.fallback_reason
├── migrations/V011__decision_versions_manifest.sql   manifest của gói mô hình, decision_versions (hybrid luật và ML),
│                                          predictions.decision_version + alert_source, khoá nội dung registry (MA405)
├── migrations/V012__copilot_kb_versions.sql       brief_contents.copilot_version + digest + tham số sinh; mã băm KB
│                                          theo nội dung, tên kb-<8 hex>, KB đã dùng bị khoá, fn_kb_version_problems
├── seed/reference_data.sql                dữ liệu tra cứu bắt buộc (idempotent)
├── seed/demo_data.sql                     4 khu, 47 máy như FE; model/policy/quyết định sinh bằng
│                                          ml/tools/register_model.py --write-seed từ gói đã niêm phong;
│                                          KB demo sinh bằng kb/tools/kb_build.py --write-seeds từ kb/
├── seed/mock_data.sql                     CHỈ DEV: mật khẩu demo, đủ 20 người dùng, API key simulator, KB cho 4 loại
│                                          hỏng, checklist theo loại hỏng, phụ tùng, PM. Chuỗi thời gian do backend
│                                          sinh qua hot path thật (profile `seed`, xem backend/README.md)
├── tests/                                 166 ca kiểm thử: test_schema.sql (108, V001–V004, V009–V012) + test_management.sql (58, V005–V007)
└── diagrams/maintai-erd.drawio            sơ đồ ER draw.io (7 trang), sinh từ migrations
```

**Sơ đồ ER:** mở [diagrams/maintai-erd.drawio](diagrams/maintai-erd.drawio) bằng draw.io Desktop, app.diagrams.net hoặc extension *Draw.io Integration* của VS Code.
Trang 0 là tổng quan theo nhóm kèm chú giải; trang 1–6 là chi tiết từng nhóm, đủ mọi cột, khoá và 123 FK.
Sơ đồ được sinh từ catalog của PostgreSQL nên luôn khớp DDL. Khi đổi schema, chạy lại `bash db/diagrams/build_erd.sh`.
Nếu cần sửa bố cục lâu dài, sửa `PAGES` trong `generate_erd.py`; chỉnh tay trong draw.io sẽ bị ghi đè ở lần sinh sau.

Chạy kiểm thử (cần Docker; container tạm tự huỷ sau khi chạy):

```bash
bash db/tests/run_tests.sh                               # image postgres:16
PG_IMAGE=pgvector/pgvector:pg16 bash db/tests/run_tests.sh
```

---

## 1. Các nhóm bảng

| Nhóm | Bảng | Ghi chú |
|---|---|---|
| Tra cứu | `roles`, `areas`, `shift_schedules`, `machine_types`, `failure_types`, `feature_definitions`, `data_quality_rules`, `alert_kinds`, `alert_statuses`, `alert_status_transitions`, `alert_transition_roles` | Máy trạng thái cảnh báo và ma trận RBAC 3.8 được lưu ở dạng dữ liệu |
| Định danh | `users`, `otp_challenges`, `api_keys` | Trưởng ca đăng nhập bằng mật khẩu, KTV bằng OTP qua số điện thoại (theo FE) |
| Registry | `model_versions`, `model_stage_events`, `policy_versions`, `decision_versions`, `kb_versions`, `kb_documents`, `kb_document_machine_types`, `kb_chunks`, `kb_chunk_key_points`, `kb_version_documents`, `safety_block_rules` | Ngưỡng nằm ở policy, tách khỏi model |
| Hot path | `machines`, `machine_status_events`, `sensor_readings`, `reading_quality_issues`, `predictions`, `prediction_failure_type_scores`, `prediction_explanations`, `prediction_rule_hits` | Chỉ INSERT, bất biến |
| Cảnh báo | `alerts`, `alert_repeat_hits`, `alert_events` | Trạng thái chỉ đổi qua `fn_alert_open` / `fn_alert_transition` |
| Copilot | `brief_contents`, `brief_retrievals`, `brief_items`, `brief_item_citations`, `brief_safety_chunks`, `briefs`, `brief_feedback` | Worker ghi nội dung nhưng không ghi được cảnh báo |
| CMMS-lite | `checklist_templates`, `checklist_template_items`, `work_orders`, `work_order_items`, `pm_plans`, `spare_parts`, `spare_part_movements`, `work_order_events`, `work_order_required_skills`, `checklist_template_skills`, `work_order_labor` | Nối với lõi qua `work_orders.alert_id`. `work_order_events` do trigger ghi |
| Nhân sự & ca trực | `skills`, `user_skills`, `shift_definitions`, `shifts`, `shift_members`, `shift_handovers`, `user_absences` | V006–V007, thiết kế ở [docs/thiet-ke-phan-he-quan-ly.md](../docs/thiet-ke-phan-he-quan-ly.md). `shift_schedules` vẫn là giờ máy vận hành, khác ca của người |
| Vận hành | `incidents`, `audit_log`, `outbox_events` | `audit_log` chỉ ghi thêm |
| Telemetry | `telemetry.ui_sessions`, `telemetry.ui_events` | Schema riêng, dùng mã giả danh (ADR-17) |

### ERD lõi: từ bản ghi tới nhãn

```mermaid
erDiagram
    areas ||--o{ machines : "có"
    machine_types ||--o{ machines : "phân loại"
    machines ||--o{ sensor_readings : "gửi"
    sensor_readings ||--o{ reading_quality_issues : "vi phạm"
    data_quality_rules ||--o{ reading_quality_issues : "luật"
    sensor_readings ||--o{ predictions : "được chấm"
    model_versions ||--o{ policy_versions : "derived_from"
    policy_versions ||--o{ predictions : "quyết định"
    predictions ||--o{ prediction_failure_type_scores : ""
    predictions ||--o{ prediction_explanations : "SHAP top-3"
    predictions ||--o{ prediction_rule_hits : "luật kích hoạt"
    machines ||--o{ alerts : ""
    sensor_readings ||--o| alerts : "trigger_reading"
    alerts ||--o{ alert_repeat_hits : "gộp trùng"
    alerts ||--o{ alert_events : "lịch sử trạng thái"
    alert_status_transitions ||--o{ alert_events : "chỉ chuyển hợp lệ"
    alerts ||--o{ work_orders : "giao việc"
    work_orders ||--o{ work_order_items : "checklist"
    alerts ||--o{ briefs : "yêu cầu"
    users ||--o{ alert_events : "thực hiện"
```

### ERD Copilot: cache, trích dẫn, phản hồi

```mermaid
erDiagram
    kb_versions ||--o{ kb_version_documents : "gồm"
    kb_documents ||--o{ kb_version_documents : ""
    kb_documents ||--o{ kb_chunks : "chia đoạn"
    briefs }o--o| brief_contents : "hiển thị (cache)"
    kb_versions ||--o{ brief_contents : ""
    brief_contents ||--o{ brief_retrievals : "top-k"
    brief_contents ||--o{ brief_items : "bước / điều chưa chắc"
    brief_items ||--o{ brief_item_citations : ""
    brief_retrievals ||--o{ brief_item_citations : "chỉ trích từ top-k"
    brief_contents ||--o{ brief_safety_chunks : "LOTO/PPE nguyên văn"
    kb_chunks ||--o{ brief_safety_chunks : "is_safety"
    briefs ||--o{ brief_feedback : ""
    brief_items ||--o{ brief_feedback : "chấp nhận/từ chối"
```

`briefs` là **một yêu cầu brief cho một cảnh báo**; `brief_contents` là **nội dung đã sinh**, đơn vị được cache theo `cache_key`.
Trong lần phát lại 2.000 bản ghi, 74 brief chỉ cần 60 nội dung. Nếu gộp hai khái niệm này vào một bảng thì hoặc phải chép nội dung, hoặc phản hồi không biết thuộc cảnh báo nào.

---

## 2. Quá trình chuẩn hoá

Điểm xuất phát là dữ liệu ở dạng FE đang dùng (`domain.ts`): mỗi đối tượng là một bản ghi phẳng có mảng lồng nhau và chuỗi ghép.

### 1NF: giá trị nguyên tố, không có nhóm lặp

| Dạng chưa chuẩn (FE) | Vấn đề | Sau chuẩn hoá |
|---|---|---|
| `Alert.causeFactors: ['Độ mòn dụng cụ: 208 phút', ...]` | Mảng chuỗi đã định dạng: không truy vấn hay đổi ngôn ngữ được | `prediction_explanations(prediction_id, rank, feature_name, feature_value, shap_value)`; nhãn và đơn vị lấy từ `feature_definitions` |
| `Alert.failureType: 'TWF · Mòn dụng cụ'` | Hai thuộc tính ghép trong một chuỗi | `failure_type_code` → `failure_types(code, name_vi)` |
| `WorkOrder.checklist: [{id, label, completed}]` | Nhóm lặp | `work_order_items` |
| `MaintenanceReference.keyPoints: string[]` | Nhóm lặp | `kb_chunk_key_points` |
| `failure_type_scores` (dict từ `predict()`) | Nhóm lặp | `prediction_failure_type_scores` |
| Danh sách luật vi phạm của bản ghi | Nhóm lặp | `reading_quality_issues` |

`jsonb` chỉ được dùng cho thứ được coi là **một giá trị nguyên khối, bất biến, không truy vấn theo quan hệ**: payload gốc (`sensor_readings.raw`), model card, chỉ số đánh giá, `audit_log.details`.
Khi cần lọc theo một trường bên trong, trường đó được tách ra thành cột sinh (`model_versions.algorithm`, `val_pr_auc`), nên không thể lệch với nguồn.

### 2NF: không phụ thuộc vào một phần khoá

- `brief_feedback` có khoá `(brief_id, brief_item_id, user_id)`. "Kết quả thực tế" (bảng 3.6 ghi là thuộc tính của feedback) chỉ phụ thuộc vào cảnh báo, nên được chuyển sang `alerts.outcome`.
- `reading_quality_issues` có khoá `(reading_id, rule_code)`. Mức độ SUSPECT/INVALID chỉ phụ thuộc `rule_code`, nên nằm ở `data_quality_rules.severity`.
- `kb_version_documents` có khoá `(kb_version, document_id)`. Tiêu đề và hash chỉ phụ thuộc `document_id`, nên nằm ở `kb_documents`.

### 3NF: không phụ thuộc bắc cầu

| Thuộc tính bị bỏ | Phụ thuộc bắc cầu | Lấy lại bằng |
|---|---|---|
| `Alert.area`, `WorkOrder.area` của máy | alert → machine → area | join `machines`, `areas` |
| `alerts.hit_count`, `peak_risk`, `last_hit_at` | là hàm tổng hợp của các hit | `v_alert_stats` |
| `alerts.ack_due_at` | `opened_at + alert_kinds.ack_sla_seconds` | `v_alert_queue.ack_overdue` |
| `alerts.acknowledged_by/at`, `closed_by/at` | đã có trong sự kiện chuyển trạng thái | `alert_events`, `v_feedback_labels` |
| `machines.last_seen_at` | `max(received_at)` của bản ghi | `v_machine_overview` (index `(machine_id, received_at DESC)`) |
| `users.is_active` | `disabled_at IS NULL` | biểu thức |
| `pm_plans.next_due_on` | lần PM gần nhất + `interval_days` | `v_pm_due` |
| `spare_parts.qty_on_hand` | tổng các lần nhập/xuất | `v_spare_part_stock` (sổ cái `spare_part_movements`) |
| Đặc trưng suy ra (Power, TempDiff, Strain) | tính từ 5 giá trị cảm biến | `build_features()`, không lưu |
| Chuỗi `MAN-TOOL@1.0#S2` | ghép từ doc_code, doc_version, section_code | `v_kb_chunk_refs` |

Bỏ `hit_count` và `peak_risk` khỏi `alerts` còn có lợi về vận hành. Hot path chỉ INSERT vào `alert_repeat_hits` mà không UPDATE dòng `alerts`, nên không còn tranh khoá dòng với thao tác ACK của người (cột `version` dùng cho optimistic locking).

### BCNF và tính nhất quán giữa các bảng

Phụ thuộc hàm nào cũng có vế trái là một khoá. Với các ràng buộc **liên bảng** (CHECK không làm được), thiết kế dùng **khoá ngoại tổ hợp**:

| Bất biến | Cách khoá |
|---|---|
| Policy của dự đoán phải thuộc đúng model của dự đoán đó | `predictions (policy_version, model_version)` → `policy_versions (version, model_version)` |
| Quyết định hybrid của dự đoán phải thuộc đúng policy và model đó | `predictions (decision_version, policy_version, model_version)` → `decision_versions` |
| Lệnh công việc phải cùng máy với cảnh báo | `work_orders (alert_id, machine_id)` → `alerts (id, machine_id)` |
| Trích dẫn chỉ được trỏ tới đoạn nằm trong top-k của chính nội dung đó | `brief_item_citations (content_id, chunk_id)` → `brief_retrievals` |
| Đoạn truy xuất phải thuộc đúng phiên bản KB của nội dung | `brief_retrievals (kb_version, document_id)` → `kb_version_documents` |
| Khối an toàn chỉ lấy từ đoạn an toàn | `brief_safety_chunks (chunk_id, document_id, is_safety=true)` → `kb_chunks` |
| Phản hồi phải trỏ tới mục thuộc nội dung mà brief đó hiển thị | `brief_feedback` có hai FK tổ hợp qua `content_id` |
| Một phiên bản KB không chứa hai phiên bản của cùng một tài liệu | `UNIQUE (kb_version, doc_code)` + FK `(document_id, doc_code)` |

Cách này buộc phải mang thêm một cột (vd. `work_orders.machine_id`), nên về hình thức là dư thừa. Nhưng FK tổ hợp làm cột đó **không thể lệch** khỏi nguồn, nên không sinh ra dị thường cập nhật.

---

## 3. Dư thừa có chủ đích

Mỗi chỗ đều được đánh dấu `[DENORM]` trong DDL.

| Cột | Vì sao giữ | Cơ chế giữ nhất quán |
|---|---|---|
| `alerts.status`, `version` | Partial unique index khử trùng và optimistic locking đều cần trạng thái nằm trên dòng | Chỉ ghi qua `fn_alert_*`, trong cùng transaction với `alert_events` và `audit_log`; vai trò app không có quyền UPDATE `alerts` |
| `machines.status` | STALE phụ thuộc thời gian thực và trễ chuyển trạng thái, không suy ra được từ một truy vấn | Chỉ ghi qua `fn_machine_set_status`, kèm `machine_status_events` |
| `model_versions.stage` | Ràng buộc "tối đa một production" | Lịch sử có người và lý do ở `model_stage_events` (runbook: rollback ghi người và lý do) |
| `sensor_readings.raw` cạnh các cột đã phân tích | Bằng chứng gốc cho bản ghi lỗi (FR-08, FR-09) | Bản ghi bất biến, ghi một lần |
| `sensor_readings.quality_status` | Lọc nhanh trên hot path và trang giám sát | Ghi một lần, bất biến; bằng mức nặng nhất trong `reading_quality_issues` |
| `predictions.model_version` | FR-02: mọi dự đoán có `model_version` | FK tổ hợp với policy |
| `predictions.alert_level` | Là **quyết định thực tế**: gồm cả doer-checker của luật, không suy ra được chỉ từ `risk_score` | Bất biến |
| `work_order_items.label` | Ảnh chụp tại thời điểm giao việc; mẫu checklist có thể sửa sau đó | Đây là dữ liệu lịch sử, không phải bản sao |

---

## 4. Yêu cầu nghiệp vụ được DB bảo đảm

| Yêu cầu | Ràng buộc |
|---|---|
| Idempotent at-least-once (simulator gửi lại) | `UNIQUE (machine_id, seq)` |
| Không rò nhãn vào dữ liệu phục vụ | CHECK: `raw` không chứa `Machine failure`, `TWF`…`RNF` |
| FR-08: lỗi không bao giờ rơi về NORMAL | `mode = ERROR` ⇒ `alert_level = UNRELIABLE`; máy mặc định `UNKNOWN` |
| Khử trùng cảnh báo | Partial unique index `(machine_id, kind)` cho cảnh báo đang mở |
| Vòng đời 6 trạng thái, chỉ người dùng mới đóng | FK `alert_events` → `alert_status_transitions`; `fn_alert_transition` kiểm tra `actor_kind` |
| RBAC 3.8 cho cảnh báo | `alert_transition_roles` (vd. chỉ trưởng ca phân công cảnh báo đã chuyển cấp) |
| Hai người ACK cùng lúc | Lỗi `MA409` khi `version` cũ; app trả HTTP 409 |
| ADR-13: chỉ "không thấy bất thường" mới là nhãn 0 | CHECK `(status, outcome)`; nhãn suy ra ở `v_feedback_labels` |
| Đổi ngưỡng cần admin duyệt | CHECK `approved_by <> created_by`, trạng thái khác `draft` thì phải có người duyệt |
| Containment: LLM không sửa được cảnh báo | `maintai_worker` không có quyền ghi `alerts` hay `alert_events`, cũng không đọc được `users` |
| Nhật ký không sửa được | Trigger chặn UPDATE/DELETE trên `audit_log`, `alert_events`, `spare_part_movements`, `work_order_events`, `shift_handovers`, `work_order_labor`, kể cả với chủ sở hữu |
| Mọi thay đổi trạng thái/giao việc của lệnh có lịch sử | Trigger `work_orders_log` ghi `work_order_events`; người thực hiện lấy từ `set_config('maintai.actor_user_id')` |
| Thiếu/hết hạn chứng chỉ thì không giao đích danh, không tiếp nhận được | Constraint trigger trì hoãn `work_orders_qualified` (so `work_order_required_skills` với `user_skills`) → `MA423` |
| Một người không trực hai ca chồng giờ; không xếp người đang nghỉ | `EXCLUDE USING gist (user_id, period)` trên `shift_members` (cần `btree_gist`); trigger kiểm tra vai trò, khoá, nghỉ |
| Job PM không sinh trùng một kỳ | `UNIQUE (pm_plan_id, pm_due_on)` |
| `users` vẫn không cho api ghi trực tiếp | Chỉ qua `fn_user_save` / `fn_user_set_active` (SECURITY DEFINER, chỉ admin; chặn tự khoá, khoá admin cuối, khoá người đang giữ việc) |

Mã lỗi riêng mà app cần ánh xạ: `MA401` người dùng không hợp lệ hoặc bị khoá, `MA403` vai trò không được phép, `MA409` xung đột version, `MA422` chuyển trạng thái không hợp lệ, `MA405` sửa bảng chỉ-ghi-thêm, `MA423` vi phạm quy tắc nghiệp vụ (V006; thông điệp do hàm soạn bằng tiếng Việt, app trả nguyên cho người dùng). `23P01` (vi phạm EXCLUDE) là trùng giờ ca hoặc trùng ngày nghỉ.

> **Bẫy đã gặp khi kiểm thử:** `CHECK (outcome IN (...))` **cho qua** khi `outcome` là NULL, vì CHECK coi NULL là đạt.
> Bản đầu tiên của schema vì vậy cho phép đóng cảnh báo mà không có kết quả. Các CHECK kiểu "bắt buộc thuộc tập" giờ đều bọc `coalesce(..., false)` và có test riêng.

---

## 5. Phân quyền DB

| Vai trò | Được làm | Không được làm |
|---|---|---|
| chủ sở hữu (container `migrate`) | DDL, `users`, `api_keys`, dữ liệu tra cứu | sửa hoặc xoá `audit_log`, `alert_events` |
| `maintai_api` | INSERT hot path; gọi `fn_alert_*` và `fn_machine_set_status`; CMMS; tạo job brief; ghi telemetry; gọi `fn_user_save`/`fn_user_set_active`; ghi kỹ năng, ca trực, nghỉ phép, giờ công | UPDATE `alerts`, ghi trực tiếp `users` hay `work_order_events`, sửa giờ của mẫu ca hoặc ngày của ca, đọc lại `telemetry` |
| `maintai_worker` | đọc ngữ cảnh cảnh báo và KB; ghi `brief_contents`, `brief_items`, trích dẫn; UPDATE một số cột của `briefs` | mọi thao tác ghi lên `alerts` và `alert_events`; đọc `users` |
| `maintai_analyst` | đọc mọi bảng nghiệp vụ và telemetry | đọc `users`, `otp_challenges`, `api_keys` (dùng `v_user_directory`) |

So với thiết kế gốc ("worker chỉ có SELECT và UPDATE trên `briefs`"), worker có thêm quyền INSERT vào các bảng nội dung brief, vì nội dung đã được chuẩn hoá ra khỏi `briefs`. Giới hạn an toàn quan trọng vẫn giữ nguyên: worker không chạm được vào cảnh báo.

---

## 6. Đối chiếu với FE

Trạng thái cảnh báo khớp 1–1:

| FE `AlertStatus` | DB `alerts.status` | Ý nghĩa |
|---|---|---|
| `new` | `OPEN` | |
| `escalated` | `ESCALATED` | quá hạn ACK (tự động) hoặc trưởng ca chuyển cấp |
| `pending` | `ACKNOWLEDGED` | trưởng ca đã giao việc, lệnh đang `PENDING_ACCEPT` |
| `acknowledged` | `IN_PROGRESS` | KTV đã tiếp nhận lệnh công việc |
| `closed` | `RESOLVED` | outcome = `DETECTED_AND_FIXED` hoặc `NOT_CHECKED` |
| `false-alarm` | `FALSE_ALARM` | outcome = `NO_ABNORMALITY` |

| FE | DB |
|---|---|
| `WorkOrder.status` `Chờ tiếp nhận / Đang xử lý / Đã hoàn tất / Cảnh báo sai` | `PENDING_ACCEPT / IN_PROGRESS / DONE / FALSE_ALARM` (+ `CANCELLED`). DB lưu mã, FE tự dịch sang tiếng Việt |
| `Alert.id = 'CB-0004'`, `WorkOrder.id = 'CV-0021'` | cột sinh `code` từ `id` |
| `Machine` | `v_machine_overview` |
| `Alert` (gồm `causeFactors`, `assignedArea`) | `v_alert_queue` |
| `MaintenanceBriefPayload` | `v_brief_display_items` (chỉ mục `ACCEPTED`) + `v_kb_chunk_refs` + `kb_chunk_key_points` |
| `MaintenanceRecommendation.origin` | `v_brief_display_items.origin` (`LLM` = do mô hình sinh · `TEMPLATE` · `SYSTEM`); khối an toàn = `HANDBOOK` (nguyên văn) |
| `recommendation-feedback` `{recommendationId, decision, note}` | `brief_feedback` (decision NULL + có note là hợp lệ) |
| `assignArea(alertId, area, title, checklistIds, ...)` | `work_orders` + `work_order_items` (chép nhãn từ `checklist_template_items`) + `fn_alert_transition(→ ACKNOWLEDGED)` |
| OTP của KTV | `otp_challenges` (lưu hash mã, hạn dùng, số lần thử) |

---

## 7. Cần nhóm quyết định

1. **Trạng thái máy trên FE chưa đủ cho FR-08.** FE chỉ có `active | abnormal | off-hours`, trong khi DB có 6 trạng thái. Nếu FE gộp `UNKNOWN`, `STALE`, `DEGRADED` vào `active`, một máy có dữ liệu lỗi sẽ hiện màu xanh, đúng lỗi mà báo cáo gọi là nguy hiểm nhất. Đề xuất: FE thêm ít nhất `no-data` và `degraded`. `off-hours` suy ra từ `shift_schedules` (`v_machine_overview.in_shift`).
2. **Số máy:** thiết kế ghi xưởng mẫu 20 máy, FE dựng 47 máy. Seed demo đang theo FE.
3. **Loại máy L/M/H:** trong AI4I, mỗi dòng có Type riêng, còn ở đây Type là thuộc tính của máy. Simulator cần gán dòng AI4I cho máy cùng Type, nếu không đặc trưng `Type_*` lúc phục vụ sẽ khác dữ liệu gốc.
4. **Mức độ các luật data contract** trong `reference_data.sql` (vd. `TEMP_RELATION` là INVALID hay SUSPECT) cần đối chiếu với `shared/schema.py`.
5. **Hạn ACK của các loại cảnh báo khác `FAILURE_RISK`** đang tạm đặt 30 s.
6. **Lưu trữ dài hạn:** `sensor_readings` đang là bảng thường (đã ghi trong bảng nợ kỹ thuật). Khi cần giữ `ui_events` 90 ngày hay xoá bản ghi cũ, nên chuyển sang partition theo tháng. Hiện mọi FK đều không cascade, nên không thể xoá nhầm dữ liệu nghiệp vụ.
7. **Phiên đăng nhập:** chưa có bảng `sessions`. Thu hồi phiên dựa vào kiểm tra `users.disabled_at` và vai trò ở mỗi request (đúng như runbook mô tả). Nếu cần "đăng xuất khỏi mọi thiết bị" cho từng người thì phải thêm bảng này.
