# MaintAI — Thiết kế phân hệ quản lý (máy, nhân sự, ca trực, công việc)

Tài liệu này bổ sung cho *Thiết kế kiến trúc hệ thống* và [db/README.md](../db/README.md).
Phạm vi vẫn là **CMMS-lite** theo Chủ đề 3: chỉ quản lý những gì phục vụ vòng lõi
*cảnh báo → ai đang trực → giao đúng người → thực hiện → phản hồi*, không làm HRM/ERP,
không tự đặt mua vật tư, không tối ưu lịch sản xuất.

```
Cảnh báo ở khu X ──► Ai đang trực khu X?  ──► Giao theo khu / đích danh ──► KTV tiếp nhận
      ▲                 (ca trực, nghỉ phép)     (kiểm tra chứng chỉ an toàn)       │
      │                                                                          ▼
 Hồ sơ máy ◄──── nhãn phản hồi, lịch sử ◄──── checklist · phụ tùng · giờ công · kết quả
```

## 1. Quyết định đã chốt

| # | Vấn đề | Quyết định |
|---|---|---|
| D1 | Cách giao việc | Trưởng ca tạo công việc và giao **theo khu** (KTV nào trong khu cũng nhận được) **hoặc đích danh** (chỉ người đó nhận). KTV luôn phải bấm *Tiếp nhận*. |
| D2 | Chứng chỉ an toàn thiếu/hết hạn | **Chặn cứng**: không giao đích danh và không cho tiếp nhận. Kiểm tra trong DB (trigger trì hoãn tới COMMIT), không chỉ ở API. |
| D3 | Phạm vi | Làm đủ 3 giai đoạn (V005, V006, V007). |

Các quy tắc chung giữ nguyên như lõi: không xoá cứng dữ liệu lịch sử; mọi thay đổi ghi `audit_log`;
không lưu giá trị suy ra được (trừ chỗ ghi `[DENORM]` kèm cơ chế giữ nhất quán).

## 2. Mô hình dữ liệu

### 2.1 Máy (V005)
`machines` thêm: `name`, `manufacturer`, `model`, `serial_no` (UNIQUE), `location_note`, `notes`,
`criticality` A/B/C (mặc định B). Độ quan trọng chỉ dùng để **sắp thứ tự xử lý**, không ảnh hưởng việc tạo cảnh báo (FR-03).
L/M/H vẫn là biến thể sản phẩm AI4I (đặc trưng của model), không phải "loại máy".

### 2.2 Công việc (V005, V007)
`work_orders` thêm:

| Cột | Ý nghĩa |
|---|---|
| `priority` 1–3 | 1 = khẩn, 2 = thường, 3 = thấp |
| `due_at` | Hạn hoàn thành (tuỳ chọn) |
| `pm_due_on` | Ngày đến hạn của lệnh PM; `UNIQUE (pm_plan_id, pm_due_on)` để job sinh PM không tạo trùng |

**Giao đích danh không cần cột mới:** `assignee_user_id` có giá trị khi `PENDING_ACCEPT` nghĩa là "đã chỉ định, chờ người đó nhận";
`accepted_at` ghi lúc người đó bấm tiếp nhận.

Bảng mới:

| Bảng | Nội dung |
|---|---|
| `work_order_events` | Lịch sử: tạo, giao, tiếp nhận, chuyển trạng thái, huỷ. **Do trigger ghi**, chỉ ghi thêm. Người thực hiện lấy từ `set_config('maintai.actor_user_id')` trong transaction |
| `work_order_required_skills` | Chứng chỉ bắt buộc của lệnh, chụp lại từ mẫu checklist lúc tạo |
| `checklist_template_skills` | Chứng chỉ bắt buộc theo mẫu checklist (vd. `CHK-POWER` cần LOTO + An toàn điện) |
| `work_order_labor` (V007) | Giờ công: ai, từ lúc nào đến lúc nào |

`v_pm_due` được sửa để tính hạn kế tiếp từ `pm_due_on` của lệnh PM gần nhất, thay vì `created_at`.
Cách cũ làm lịch trôi khi lệnh được sinh sớm.

### 2.3 Nhân sự và kỹ năng (V006)
`users` thêm: `employee_code` (UNIQUE), `email`, `job_title`.

```
skills(code, name, failure_type_code NULL, is_safety_cert, validity_months NULL)
user_skills(user_id, skill_code, certified_on, expires_on NULL)
```

- `failure_type_code` dùng để **gợi ý** người hợp với loại hỏng (TWF → Thay dao cụ).
- Chứng chỉ còn hiệu lực khi `expires_on IS NULL OR expires_on >= hôm nay (giờ xưởng)`.
- **Bảng `users` vẫn không cấp quyền ghi trực tiếp cho api.** Mọi ghi đi qua hàm `SECURITY DEFINER`
  `fn_user_save` / `fn_user_set_active`. Hàm tự kiểm tra người gọi là admin còn hoạt động, ghi audit, và chặn:
  tự khoá chính mình, khoá admin cuối cùng, khoá người đang giữ việc `IN_PROGRESS`.

### 2.4 Ca trực (V006, V007)
Tách hai khái niệm: `shift_schedules` có sẵn là **giờ máy vận hành** (dùng tính `no-data`, FR-08), giữ nguyên.
Ca trực là **lịch làm việc của người**:

```
shift_definitions(id, code 'CA1', name, start_time, end_time, retired_at)  -- end < start = ca qua đêm
shifts(id, area_id, shift_definition_id, work_date, starts_at, ends_at)     -- UNIQUE (area, date, ca)
shift_members(shift_id, user_id, role_in_shift LEAD|TECH, period)          -- EXCLUDE: một người không trực 2 ca chồng giờ
shift_handovers(shift_id UNIQUE, handed_by, received_by, note, open_items jsonb, created_at)  -- chỉ ghi thêm
user_absences(user_id, starts_on, ends_on, reason)                         -- V007: nghỉ phép
```

- `shifts.starts_at/ends_at` và `shift_members.period` là `[DENORM]` do trigger tính, để dùng ràng buộc `EXCLUDE` chống trùng giờ.
  Giờ của `shift_definitions` không sửa được (chỉ cấp quyền sửa tên và ngừng dùng), nên không lệch.
- Mỗi ca tối đa một `LEAD`. LEAD phải là `shift_lead`/`admin`, TECH phải là `technician`. Không xếp người đang nghỉ phép hoặc đã bị khoá.
- `fn_on_duty(area, at)` trả về người đang trực (đã loại người nghỉ phép). Hàm này là chỗ ca trực nối vào vòng lõi:
  danh sách gợi ý khi giao việc, widget *Ca hiện tại*, báo cáo theo ca.
- `open_items` của bàn giao là ảnh chụp các cảnh báo và công việc còn mở lúc bàn giao (dữ liệu lịch sử, không phải dư thừa).

## 3. Quy tắc nghiệp vụ

| Quy tắc | Nơi kiểm tra |
|---|---|
| Giao đích danh / tiếp nhận: người nhận phải có **mọi** chứng chỉ trong `work_order_required_skills` còn hạn | Trigger trì hoãn trong DB (lỗi `MA423`) + API báo trước |
| Lệnh giao đích danh chỉ người được chỉ định tiếp nhận được | API |
| KTV thấy việc của khu mình **và** việc giao đích danh cho mình | API |
| Huỷ: chỉ lệnh `MANUAL`/`PM` chưa kết thúc. Lệnh từ cảnh báo phải kết thúc bằng hoàn tất / cảnh báo sai | API |
| Giao lại: đổi khu và/hoặc người; lệnh đang xử lý quay về `PENDING_ACCEPT` | API + trigger ghi sự kiện |
| Ngừng dùng máy: chặn khi còn cảnh báo hoặc công việc đang mở | API |
| Sinh lệnh PM: mỗi ngày, cho kế hoạch đến hạn trong `PM_LEAD_DAYS` ngày; bỏ qua nếu kế hoạch còn lệnh PM chưa xong; quá hạn thì dồn về hôm nay | Job `PmScheduler` + `UNIQUE (pm_plan_id, pm_due_on)` |
| Trưởng ca chỉ xếp ca cho khu của mình; admin xếp mọi khu | API |
| Xoá ca: chỉ ca chưa bắt đầu và chưa bàn giao | API |

Mã lỗi mới `MA423` (vi phạm quy tắc nghiệp vụ): thông điệp do chính hàm/trigger soạn bằng tiếng Việt,
không chứa tên bảng, nên được trả nguyên cho client (khác các lỗi DB khác chỉ trả thông điệp chung).

## 4. Phân quyền

| | KTV | Trưởng ca | QL sản xuất / Kỹ sư ML | Admin |
|---|---|---|---|---|
| Máy | xem | xem | xem | thêm, sửa, ngừng dùng |
| Nhân viên, kỹ năng | — | xem | — | thêm, sửa, khoá, cấp chứng chỉ |
| Ca trực | xem ca của mình | xếp ca khu mình, bàn giao | xem | mọi khu |
| Nghỉ phép | — | ghi cho khu mình | — | mọi người |
| Công việc | nhận, làm, ghi giờ công, xuất phụ tùng | tạo, giao, giao lại, huỷ | xem, báo cáo | như trưởng ca |
| Báo cáo theo ca | — | xem | xem | xem |

## 5. API mới

| Nhóm | Endpoint |
|---|---|
| Máy | `GET /api/admin/machines/{code}` (hồ sơ: thông tin + việc đang mở + kế hoạch PM); `POST/PUT /api/admin/machines` nhận thêm các trường mới |
| Nhân sự | `GET/POST /api/admin/users`, `PUT /api/admin/users/{id}`, `POST /api/admin/users/{id}/disable` · `/enable`, `PUT /api/admin/users/{id}/skills`, `GET/POST /api/skills` |
| Ca trực | `GET/POST /api/shift-definitions`, `GET /api/shifts?from=&to=&area=`, `POST /api/shifts`, `PUT /api/shifts/{id}/members`, `DELETE /api/shifts/{id}`, `POST /api/shifts/copy-week`, `GET /api/shifts/current`, `POST /api/shifts/{id}/handover`, `GET /api/shifts/mine` |
| Nghỉ phép | `GET/POST /api/absences`, `DELETE /api/absences/{id}` |
| Công việc | `POST /api/work-orders` (tạo thủ công), `GET /api/work-orders/{code}/candidates`, `POST /{code}/reassign`, `POST /{code}/cancel`, `GET /{code}/events`, `GET/POST /{code}/labor`, `GET /{code}/parts`; `POST /api/alerts/{code}/assign` nhận thêm `assigneeId`, `priority`, `dueAt` |
| PM | `POST /api/pm-plans/generate` (chạy job ngay, cho demo) |
| Báo cáo | `GET /api/reports/shifts?from=&to=` — số cảnh báo, việc tạo/xong, MTTA, MTTR theo ca |

## 6. Màn hình

| Vai trò | Màn hình |
|---|---|
| Trưởng ca / admin | **Công việc**: bảng lọc theo khu, trạng thái, ưu tiên, quá hạn; tạo việc thủ công; chi tiết có lịch sử, giao lại, huỷ |
| | **Phân ca**: lưới tuần (hàng = khu × ca, cột = ngày), sửa người trong ca, sao chép tuần trước, nghỉ phép |
| | **Ca hiện tại** trên Tổng quan: ai đang trực mỗi khu, việc còn mở, nút *Bàn giao ca* |
| | **Máy móc**: danh sách + hồ sơ máy; admin thêm/sửa/ngừng dùng |
| | **Nhân viên**: danh sách, hồ sơ, chứng chỉ (badge hết hạn); admin thêm/sửa/khoá |
| | **Báo cáo ca**: MTTA, MTTR, số việc theo ca |
| Kỹ thuật viên | **Danh sách việc** có tab *Của tôi* / *Của khu*; chi tiết việc thêm giờ công, phụ tùng đã dùng, lịch sử; **Lịch ca của tôi** |

## 7. Lộ trình và trạng thái

| Giai đoạn | Nội dung | Migration | Trạng thái |
|---|---|---|---|
| 1 | Hồ sơ máy, `work_order_events`, ưu tiên/hạn, tạo việc thủ công, giao đích danh, giao lại, huỷ, màn quản trị máy và công việc | V005 | Đã làm |
| 2 | Kỹ năng + chứng chỉ (chặn cứng), quản lý nhân viên qua hàm `SECURITY DEFINER`, ca trực, `fn_on_duty`, bàn giao ca | V006 | Đã làm |
| 3 | Job sinh lệnh PM, giờ công, nghỉ phép, báo cáo theo ca | V007 | Đã làm |

Kiểm thử: `bash db/tests/run_tests.sh` (58 ca của V005–V007 trong `db/tests/test_management.sql`), JUnit backend,
`npm run build` của FE.

**Chưa làm (để sau):**
- Độ quan trọng của máy chưa rút ngắn SLA ACK (hiện chỉ dùng để hiển thị và lọc).
- Thông báo SSE vẫn gửi cho mọi người, chưa lọc theo người đang trực.
- Chưa có màn chỉnh chứng chỉ bắt buộc của mẫu checklist (đã có API `PUT /api/checklist-templates/{id}/skills`).
