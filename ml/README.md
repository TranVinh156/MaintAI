# MaintAI — ML Component

Binary Machine Failure Classification (AI4I 2020) cho hệ MaintAI: Predictive Maintenance Copilot — môn Machine Learning in Production, Chủ đề 3.

Kết quả, protocol, so sánh rule-based baseline và extension dự đoán loại hỏng hóc: xem **[REPORT.md](REPORT.md)**.

## Chạy nhanh

```bash
pip install -r requirements-test.lock # đúng từng phiên bản như image dịch vụ và CI, cộng công cụ train/test
python3 -m src.pipeline --reason "..." [--promote]   # cả pipeline: kiểm dữ liệu, train, đánh giá, cổng, đóng gói vào models/<phiên bản>/
python3 -m src.train        # riêng bước train, ghi vào runs/staging/
python3 -m src.evaluate     # đánh giá phiên bản đang dùng: mọi baseline, khoảng tin cậy, ca khó -> reports/evaluation.json, .md
python3 -m src.model_card   # sinh MODEL_CARD.md từ model card và báo cáo đánh giá
python3 -m pytest tests/    # 275 test (xem docs/kiem-thu.md §5); thêm -m "not slow" để bỏ test train lại toàn bộ
python3 -m src.predict      # demo API suy luận
python3 -m src.hybrid --out thu-muc/   # chọn cổng TWF trên validation; không ghi vào phiên bản đã niêm phong
python3 -m src.manifest models/<phiên bản>   # kiểm gói khớp MANIFEST.json (mã thoát 0 khớp, 1 lệch)
python3 tools/register_model.py models/<phiên bản> --by ... --approved-by ... --reason "..." > promote.sql   # SQL đăng ký model, policy, quyết định hybrid
python3 -m src.drift_check cua-so.csv   # drift của một cửa sổ dữ liệu mới: mã thoát 0 OK, 1 WARN, 2 ALERT
python3 -m src.datasets                 # kiểm dataset đã đăng ký (data/datasets.json); register để thêm dataset mới
python3 -m src.extract --from 2026-11-01 --to 2026-12-01 --psql "..."   # xuất dữ liệu vận hành thành dataset
```

Dữ liệu: pipeline chỉ train trên file đã đăng ký trong `data/datasets.json`; nguồn, license, giới hạn ở [data/DATASHEET.md](data/DATASHEET.md). `/predict` trả `contract_version` để Server biết hai phía dùng cùng data contract.

Mỗi thư mục trong `models/` được niêm phong bằng `MANIFEST.json`: không sửa file nào trong đó, đổi gì cũng là phiên bản mới qua `src.pipeline`. Dịch vụ không khởi động khi gói lệch niêm phong (`docs/trien-khai-ml.md` mục 2).

Mức cảnh báo hybrid luật và ML: `REPORT.md` mục 13. Server áp bảng quyết định từ `decision_versions`; `/decide` cho cùng kết quả để đánh giá. Triển khai, chọn phiên bản bằng `MODEL_VERSION`, rollback, đo tải và quy tắc train lại: `docs/trien-khai-ml.md`. Thông tin mô hình cho người đọc: [MODEL_CARD.md](MODEL_CARD.md).

Trên Windows dùng `python` thay cho `python3`. Nên cài trong môi trường ảo riêng vì `scikit-learn` được khóa đúng phiên bản đã train mô hình.

Đầu ra API: `predict()` trả `risk_score`, `prediction` (nhãn nội tại @0.5), `model_version`, `failure_type_scores`. Việc so ngưỡng thuộc tầng policy của server — `apply_policy(risk_score)` trả `alert_level` (NORMAL/WATCH/INSPECT/UNRELIABLE) kèm `policy_version` riêng. Đổi ngưỡng = đổi policy, không phải đổi model. Luồng gộp: `predict_and_decide()`.

Phiên bản hiện hành: model `maintai-ml-b0f0d488` · policy `maintai-policy-2133c0cc` — chi tiết trong `models/maintai-ml-b0f0d488/`; phiên bản đang dùng ghi ở `models/registry.json`.
