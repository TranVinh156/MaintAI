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
python3 -m pytest tests/    # 220 test (xem docs/kiem-thu.md §5); thêm -m "not slow" để bỏ test train lại toàn bộ
python3 -m src.predict      # demo API suy luận
python3 -m src.hybrid       # chọn cổng TWF trên validation, ghi hybrid.json cho phiên bản đang dùng
python3 -m src.drift_check cua-so.csv   # drift của một cửa sổ dữ liệu mới: mã thoát 0 OK, 1 WARN, 2 ALERT
```

Mức cảnh báo hybrid luật và ML qua `/decide`: `REPORT.md` mục 13. Triển khai, chọn phiên bản bằng `MODEL_VERSION`, rollback, đo tải và quy tắc train lại: `docs/trien-khai-ml.md`. Thông tin mô hình cho người đọc: [MODEL_CARD.md](MODEL_CARD.md).

Trên Windows dùng `python` thay cho `python3`. Nên cài trong môi trường ảo riêng vì `scikit-learn` được khóa đúng phiên bản đã train mô hình.

Đầu ra API: `predict()` trả `risk_score`, `prediction` (nhãn nội tại @0.5), `model_version`, `failure_type_scores`. Việc so ngưỡng thuộc tầng policy của server — `apply_policy(risk_score)` trả `alert_level` (NORMAL/WATCH/INSPECT/UNRELIABLE) kèm `policy_version` riêng. Đổi ngưỡng = đổi policy, không phải đổi model. Luồng gộp: `predict_and_decide()`.

Phiên bản hiện hành: model `maintai-ml-b0f0d488` · policy `maintai-policy-2133c0cc` — chi tiết trong `models/maintai-ml-b0f0d488/`; phiên bản đang dùng ghi ở `models/registry.json`.
