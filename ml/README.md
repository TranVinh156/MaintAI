# MaintAI — ML Component

Binary Machine Failure Classification (AI4I 2020) cho hệ MaintAI: Predictive Maintenance Copilot — môn Machine Learning in Production, Chủ đề 3.

Kết quả, protocol, so sánh rule-based baseline và extension dự đoán loại hỏng hóc: xem **[REPORT.md](REPORT.md)**.

## Chạy nhanh

```bash
pip install -r requirements.txt
python3 -m src.train        # huấn luyện + chọn ngưỡng trên validation
python3 -m src.evaluate     # đánh giá test + figures -> reports/
python3 -m pytest tests/    # 14 test: leakage, protocol, fail-safe, tái lập
python3 -m src.predict      # demo API suy luận
```

Trên Windows dùng `python` thay cho `python3`. Nên cài trong môi trường ảo riêng vì `scikit-learn` được khóa đúng phiên bản đã train mô hình.

Đầu ra API: `prediction`, `risk_score`, `model_version`, `alert_level` (NORMAL/WATCH/INSPECT/UNRELIABLE), `failure_type_scores`.

Phiên bản mô hình hiện hành: `maintai-ml-1f1a67ae` — chi tiết trong `models/model_card.json`.
