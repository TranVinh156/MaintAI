# MaintAI — ML Component

Binary Machine Failure Classification (AI4I 2020) cho hệ MaintAI: Predictive Maintenance Copilot — môn Machine Learning in Production, Chủ đề 3.

Kết quả, protocol, so sánh rule-based baseline và extension dự đoán loại hỏng hóc: xem **[REPORT.md](REPORT.md)**.

## Chạy nhanh

```bash
pip install -r requirements-test.txt   # môi trường giống image dịch vụ + công cụ train/test
python3 -m src.train        # huấn luyện + chọn ngưỡng trên validation
python3 -m src.evaluate     # đánh giá test, mọi baseline, khoảng tin cậy, ca khó -> reports/evaluation.json, .md
python3 -m pytest tests/    # 117 test: pipeline, dữ liệu, dữ liệu lỗi, drift, cổng chất lượng model, serve.py, tái lập (xem docs/kiem-thu.md §5)
python3 -m src.predict      # demo API suy luận
```

Trên Windows dùng `python` thay cho `python3`. Nên cài trong môi trường ảo riêng vì `scikit-learn` được khóa đúng phiên bản đã train mô hình.

Đầu ra API: `predict()` trả `risk_score`, `prediction` (nhãn nội tại @0.5), `model_version`, `failure_type_scores`. Việc so ngưỡng thuộc tầng policy của server — `apply_policy(risk_score)` trả `alert_level` (NORMAL/WATCH/INSPECT/UNRELIABLE) kèm `policy_version` riêng. Đổi ngưỡng = đổi policy, không phải đổi model. Luồng gộp: `predict_and_decide()`.

Phiên bản hiện hành: model `maintai-ml-b0f0d488` · policy `maintai-policy-2133c0cc` — chi tiết trong `models/model_card.json` và `models/policy.json`.
