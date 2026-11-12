## Thay đổi

<!-- Làm gì và vì sao. Gắn issue hoặc yêu cầu liên quan. -->

## Kiểm tra

- [ ] CI xanh
- [ ] Đã thêm hoặc sửa test cho phần thay đổi

## Nếu PR sửa `ml/`

Người review đánh dấu từng mục; mục không liên quan thì ghi "không áp dụng".

**Dữ liệu và đánh giá**
- [ ] Không rò rỉ: đặc trưng không dùng cột nhãn, định danh hay thông tin chỉ có sau khi hỏng
- [ ] Tập test chỉ để đọc: không chọn mô hình, ngưỡng hay tham số theo kết quả test
- [ ] Mô hình mới tạo bằng `python -m src.pipeline --promote`; `models/<phiên bản>/`, `registry.json`, `reports/` và `MODEL_CARD.md` nằm trong PR
- [ ] Recall, Precision trên test và khoảng tin cậy được ghi trong mô tả PR, so với phiên bản đang chạy

**Ngưỡng và phiên bản**
- [ ] Đổi ngưỡng có lý do ghi trong PR; ngưỡng nằm trong `policy.json`, mô hình giữ nguyên
- [ ] Phiên bản mô hình mới có thư mục riêng; phiên bản đang chạy vẫn còn để rollback
- [ ] `db/seed/demo_data.sql` cập nhật cùng mô hình và policy, `test_traceability.py` xanh

**Code và môi trường**
- [ ] Sửa `requirements*.txt` thì đã sinh lại file khóa bằng `sh tools/lock_requirements.sh`
- [ ] Đọc ghi file có `encoding="utf-8"`; script in tiếng Việt chạy được trên console Windows
- [ ] Code ML sửa ở `MaintAI/ml` trước; `python tools/sync_check.py <đường dẫn maintai-ml>` để đồng bộ sang repo ML
