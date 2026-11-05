# MaintAI Frontend

Frontend React + TypeScript cho MaintAI, có bố cục thích ứng cho màn hình nhỏ. Giao diện dựng bằng **Tailwind CSS v4 + shadcn/ui** (Radix UI).

## Giao diện & component

Đọc [docs/component-guidelines.md](docs/component-guidelines.md) trước khi sửa UI. Tóm tắt:

- Màu, bo góc, đổ bóng chỉ định nghĩa trong `src/index.css` (token) — không viết mã màu trong `.tsx`.
- `src/components/ui/` — primitive shadcn (thêm bằng `npx shadcn@4.23.0 add <tên>`); biến thể mới thêm vào `cva`.
- `src/components/common/` — component dùng chung của MaintAI (`StatusBadge`, `PageHeader`, `Field`…).
- `src/features/<nghiệp vụ>/` — trang; đọc state qua `useWorkspace()` (`src/app/workspace.tsx`).
- Nhãn/tone trạng thái nằm ở `src/lib/status.ts`; dữ liệu demo ở `src/mocks/demo-data.ts`.

## Chạy cục bộ

```bash
npm install
npm run dev
```

Không cần backend để xem luồng mẫu. Chọn **Trưởng ca** và đăng nhập với giá trị bất kỳ ở hai ô tài khoản/mật khẩu. Với **Kỹ thuật viên**, nhập số điện thoại bất kỳ hợp lệ rồi dùng OTP `123456`. Dữ liệu mẫu chỉ nằm trong bộ nhớ của trình duyệt và được làm mới khi tải lại trang.

Để nối backend, sao chép `.env.example` thành `.env.local`, đặt `VITE_API_BASE_URL`, rồi khởi động lại Vite. Giá trị `/` nghĩa là gọi cùng origin: Vite dev chuyển `/api` sang Nginx của `docker compose` (http://localhost:8080), còn bản build trong compose do chính Nginx phục vụ. Backend Java nằm ở [backend/](../backend/README.md). Khi biến này được đặt, màn hình đăng nhập gọi API thật và dữ liệu tải từ backend; lỗi tải sẽ hiện rõ thay vì trộn dữ liệu mẫu.

## Hợp đồng API hiện được dùng

Mọi endpoint dùng JSON. Sau đăng nhập, API trả `accessToken`; FE gửi token ở header `Authorization: Bearer <token>`.

| Method | Endpoint | Request | Response |
| --- | --- | --- | --- |
| POST | `/api/auth/supervisor/login` | `{ "username": string, "password": string }` | `{ "accessToken": string, "user": { "name": string } }` |
| POST | `/api/auth/technician/otp` | `{ "phone": string }` | `204` hoặc JSON |
| POST | `/api/auth/technician/verify` | `{ "phone": string, "code": string }` | `{ "accessToken": string, "user": { "name": string, "area": string } }` |
| GET | `/api/machines` | — | `Machine[]` |
| GET | `/api/alerts` | — | `Alert[]` |
| GET | `/api/work-orders` | — | `WorkOrder[]` |
| GET | `/api/work-orders/:id/maintenance-brief` | — | `{ "recommendations": MaintenanceRecommendation[], "references": MaintenanceReference[] }` |
| POST | `/api/alerts/:id/assign` | `{ "area": string, "title": string, "checklistIds": string[], "additionalInstructions": string }` | `WorkOrder` |
| POST | `/api/alerts/:id/escalate` | `{ "note": string }` | `204` |
| POST | `/api/work-orders/:id/acknowledge` | — | `WorkOrder` |
| POST | `/api/work-orders/:id/complete` | `{ "result": string, "completedChecklist": string[] }` | `WorkOrder` |
| POST | `/api/work-orders/:id/false-alert` | `{ "reason": string }` | `204` |
| POST | `/api/work-orders/:id/recommendation-feedback` | `{ "items": [{ "recommendationId": string, "decision": "accepted" | "rejected" | null, "note": string }] }` | `204` |

Ngoài bảng trên, FE dùng thêm `GET /api/alerts/:id/checklist` (mẫu checklist theo loại hỏng của cảnh báo, id dạng `check-N`) và `GET /api/events/stream?access_token=` (SSE: khi server báo có bản ghi, cảnh báo, công việc hay brief mới thì FE tải lại danh sách). Phản hồi khuyến nghị gửi đúng id của brief đã tải (`item-N`).

`Machine`, `Alert`, `WorkOrder` được khai báo trong `src/domain.ts`. Các trạng thái máy dùng `active | abnormal | off-hours | degraded | no-data` (`degraded`: dữ liệu lỗi hoặc đang chạy Rule Engine dự phòng; `no-data`: trong ca nhưng không nhận dữ liệu. Không gộp vào `active` để máy có dữ liệu lỗi không hiện màu xanh); trạng thái cảnh báo dùng `new | pending | acknowledged | closed | false-alarm | escalated`; trạng thái công việc hiển thị tiếng Việt như `Chờ tiếp nhận | Đang xử lý | Đã hoàn tất | Cảnh báo sai`.

## Các luồng đã dựng

- Trưởng ca: tổng quan sơ đồ 4 khu, xem thông số máy và kết quả ML, lọc/tìm cảnh báo, xem yếu tố giải thích, xác nhận checklist, giao việc theo khu, chuyển cấp, tra lịch sử.
- Kỹ thuật viên: đăng nhập OTP, xem việc theo khu, tiếp nhận, hoàn thành checklist và kết quả, đánh dấu cảnh báo sai, xem hướng dẫn bảo trì và phản hồi từng khuyến nghị, tra lịch sử xử lý.
- Đăng xuất xóa token khỏi bộ nhớ ứng dụng. Quyền truy cập cuối cùng vẫn phải được xác thực và phân quyền tại backend.

## Build

```bash
npm run build
```
