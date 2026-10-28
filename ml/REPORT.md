# MaintAI — Báo cáo thành phần ML (Binary Machine Failure Classification)

> Phạm vi: yêu cầu **Non-generative ML bắt buộc** theo `MaintAI-ML.md` và protocol chung `CHỦ ĐỀ 3` — binary classification trên AI4I 2020, kèm extension dự đoán loại hỏng hóc.
> Phiên bản mô hình hiện hành: **`maintai-ml-1f1a67ae`** (Gradient Boosting, ngưỡng alert 0.5551 / watch 0.3121).

---

## 1. Tóm tắt kết quả

| Mục tiêu (CHỦ ĐỀ 3 — Failure detection, trên test set) | Mục tiêu | Đạt được | Kết luận |
|---|---|---|---|
| Recall (Failure) | ≥ 0.85 | **0.868** | ✅ |
| Precision (Failure) | ≥ 0.50 | **0.567** | ✅ |

| Chỉ số (test set, n=2000, 68 ca hỏng) | Giá trị |
|---|---|
| Recall / Precision / F1 | 0.868 / 0.567 / 0.686 |
| FNR | 0.132 (9/68 ca hỏng bị bỏ sót) |
| PR-AUC / ROC-AUC | 0.892 / 0.962 |
| False alarm | **22.5 / 1.000 bản ghi hợp lệ** (45 FP) |
| Brier / ECE (10 bins) | 0.028 / 0.073 |

Confusion matrix (test): TP=59, FN=9, FP=45, TN=1887.

## 2. Protocol dùng chung

- **Chia dữ liệu:** stratified theo `Machine failure`, tỉ lệ **train 60% / validation 20% / test 20%** (6000/2000/2000; 68 ca hỏng ở test), **seed = 42** cố định cho toàn bộ pipeline.
- **Kỷ luật đánh giá:** huấn luyện trên train; **chọn mô hình + chọn ngưỡng chỉ trên validation**; test set chỉ chạm **một lần duy nhất** khi báo cáo.
- **Cột cấm:** `Machine failure, TWF, HDF, PWF, OSF, RNF` và định danh `UDI, Product ID` **không** được dùng làm input (test tự động kiểm tra leakage — `tests/test_ml.py::TestLeakage`).

## 3. Dữ liệu

AI4I 2020 (UCI): 10.000 dòng, 339 ca hỏng (3,39% — mất cân bằng nghiêm trọng: luôn dự đoán "Normal" vẫn đạt accuracy ~96,6%).

Nhiễu đã biết của dataset (báo cáo trung thực, có test xác nhận):
- **18 dòng** có cờ loại lỗi (TWF/HDF/PWF/OSF/RNF) nhưng `Machine failure = 0`;
- **9 dòng** `Machine failure = 1` nhưng không cờ loại lỗi nào (RNF/lỗi không gán nhãn) — về bản chất **không dự đoán được** từ dữ liệu vận hành.

## 4. Đặc trưng đầu vào

6 đặc trưng cho phép + 4 đặc trưng vật lý suy ra (chỉ tính từ đầu vào hợp lệ, không đọc nhãn):

| Đặc trưng | Ý nghĩa |
|---|---|
| Type_L/M/H | Loại sản phẩm (one-hot) |
| Air/Process temperature, Rotational speed, Torque, Tool wear | 5 cảm biến gốc |
| `Power [W]` | Torque × ω — công suất tiến trình (tín hiệu PWF) |
| `TempDiff [K]` | Process − Air temp — tín hiệu tản nhiệt (tín hiệu HDF) |
| `Strain [minNm]` | Torque × Tool wear — quá tải (tín hiệu OSF) |
| `StrainRatio` | Strain / giới hạn vật liệu theo Type (L 11.000 / M 12.000 / H 13.000) — chuẩn hóa theo thông số kỹ thuật công bố của dataset |

## 5. Mô hình & xử lý mất cân bằng lớp

Ba mô hình, cùng feature set, cùng protocol; mất cân bằng xử lý bằng **class weight/sample weight cân bằng** (không SMOTE — giữ pipeline đơn giản, tái lập được):

| Mô hình | Val PR-AUC | Ghi chú |
|---|---|---|
| Logistic Regression (baseline bắt buộc) | 0.438 | Xấu vì quy luật hỏng hóc là kết hợp **AND/OR phi tuyến** (HDF cần cả ΔT thấp *và* tốc độ thấp; PWF là *hoặc* hai cực công suất) — mô hình tuyến tính không biểu diễn được |
| Random Forest | 0.862 | class_weight='balanced' |
| **Gradient Boosting (chọn)** | **0.874** | sample weight cân bằng; hyperparameters chọn trên lưới nhỏ theo val AP |

## 6. Chọn ngưỡng trên validation (SPEC-01)

Quy tắc: **ngưỡng cao nhất** trên validation vẫn đạt **recall ≥ 0.85**, bằng đúng mục tiêu Recall ≥ 0.85 trên test của CHỦ ĐỀ 3 → tối đa hóa precision dưới ràng buộc recall.

- **Ngưỡng alert (INSPECT): 0.5551** — val recall 0.853, val precision 0.580. Ngưỡng **lưu cùng phiên bản mô hình** trong `models/model_card.json`.
- **Ngưỡng watch (cảnh báo sớm, mức WATCH): 0.3121** — val recall ≥ 0.95, phục vụ phân mức `NORMAL / WATCH / INSPECT` của SPEC-03.
- Đường sweep ngưỡng: `reports/threshold_sweep.png`; dữ liệu đầy đủ trong `reports/evaluation.json`.

Ảnh hưởng ngưỡng (validation): hạ ngưỡng về 0.10 nâng recall ~0.985 nhưng precision giảm còn 0.131 và FP tăng gấp ~10 lần — minh chứng trade-off recall ↔ alert fatigue và lý do phải chốt ngưỡng trên validation thay vì "hạ ngưỡng chorecall cao".

## 7. Kết quả test set & so sánh rule-based baseline

Rule baseline dùng **quy tắc vật lý công bố cùng lúc với dữ liệu** (tài liệu UCI, không đọc nhãn): HDF (ΔT < 8.6 K & speed < 1380 rpm), PWF (power ngoài 3500–9000 W), OSF (strain > giới hạn theo Type), TWF (mòn dao 200–240 phút). RNF ngẫu nhiên — ngoài khả năng của mọi phương pháp.

| Phương pháp (test set) | Recall | Precision | F1 | FNR | FP/1000 |
|---|---|---|---|---|---|
| **ML — Gradient Boosting @ 0.5551** | **0.868** | **0.567** | 0.686 | 0.132 | 22.5 |
| Rule full (HDF+PWF+OSF+TWF-window) | 0.956 | 0.305 | 0.463 | 0.044 | 74.0 |
| Rule core (HDF+PWF+OSF) | 0.838 | **1.000** | **0.912** | 0.162 | **0.0** |

![PR curve](reports/pr_curve.png)
![Threshold sweep](reports/threshold_sweep.png)
![Confusion matrix](reports/confusion_matrix.png)

**Đối thoại trung thực về rule baseline (điều kiện biện minh ML của nhóm):** trên AI4I — dữ liệu tổng hợp **sinh ra từ chính các quy tắc trên** — rule core gần như "oracle" cho 3/5 loại lỗi (precision 1.0, recall 0.838, F1 0.912 > ML 0.686). Giá trị còn lại của ML trên dataset này:
1. bắt thêm **1/3 số ca TWF** mà rule core bỏ sót toàn bộ (TWF không bắt được bằng ngưỡng cứng vì cửa sổ mòn dao quá rộng: ~790 dòng nằm trong [200–240] nhưng chỉ 46 ca hỏng);
2. **risk score liên tục** — đầu vào bắt buộc cho phân mức cảnh báo, giám sát drift phân phối điểm, và sắp hàng ưu tiên work order;
3. khả năng **tổng quát hóa** khi quan hệ cảm biến phức tạp hơn quy tắc cố định (mục tiêu thật khi có dữ liệu xưởng thật).

Khuyến nghị kiến trúc (khớp REQ-01/SPEC-02): ML làm cảnh báo chính, **rule core làm fallback khi ML lỗi/vô hiệu** — đúng cơ chế fail-safe của hệ thống, và tách luồng cảnh báo khỏi LLM (FR-03).

**Bỏ sót 9 ca ở test:** 7 ca TWF + 2 ca RNF/không nhãn. Đây là giới hạn cấu trúc của dữ liệu (tính ngẫu nhiên trong quy trình sinh), không khắc phục được bằng mô hình học từ 6 đặc trưng này.

### Slice theo loại hỏng hóc (recall trên test)

| Loại | n (test) | ML | Rule core |
|---|---|---|---|
| HDF | 29 | 1.00 | 1.00 |
| PWF | 13 | 1.00 | 1.00 |
| OSF | 16 | 1.00 | 1.00 |
| TWF | 10 | 0.30 | 0.00 |
| RNF/không nhãn | 2 | 0.00 | 0.00 |
| Tổng hợp known modes | 66 | 0.894 | 0.864 |

### Slice theo loại máy (recall trên test)

| Type | Ca hỏng | Recall ML |
|---|---|---|
| L | 38 | 0.895 |
| M | 25 | 0.840 |
| H | 5 | 0.800 |

⚠️ Slice H chỉ có 5 ca hỏng — không đủ cỡ mẫu để kiểm định; đã ghi nhận trước trong Project Definition (rủi ro đánh giá slice, cần bộ mô phỏng stream bổ sung mẫu).

## 8. False alarm & tác động vận hành

- **22.5 FP / 1.000 bản ghi** (đo trực tiếp theo yêu cầu CHỦ ĐỀ 3); tỷ lệ bản ghi bị cảnh báo INSPECT = 5.2%.
- Quy đổi thô sang ca làm việc (giả định: 1 ca = 8h × 30 máy × 1 bản ghi/phút = 14.400 bản ghi/ca): ~324 cảnh báo/ca. **Con số này chỉ mang tính quy chiếu**: trên stream thật, các cảnh báo liền kề của cùng một máy gộp thành một episode (dedup + hysteresis ở tầng cảnh báo — FR-05), và chỉ mức INSPECT mới tạo cảnh báo người dùng còn WATCH chỉ hiển thị. Việc đo false alarm **thực** (theo episode/máy/ca) thuộc tuần tích hợp hệ thống khi có sensor simulator gán định danh thiết bị + thời gian.
- Chi phí alert chọn ngưỡng theo ràng buộc recall của SPEC-01; khi nhóm có ma trận chi phí (ΔL theo mục 1.1.2 W1 report), có thể tinh chỉnh lại ngưỡng bằng cùng thủ tục trên validation.

## 9. Extension: dự đoán loại hỏng hóc (TWF/HDF/PWF/OSF)

4 bộ phân loại one-vs-rest (cùng họ Gradient Boosting), ngưỡng 0.5, đánh giá trên test:

| Loại | n | Recall | Precision | PR-AUC |
|---|---|---|---|---|
| TWF | 10 | 0.115 | 0.300 | 0.029 |
| HDF | 29 | 0.931 | 0.931 | 0.989 |
| PWF | 13 | 1.000 | 1.000 | 1.000 |
| OSF | 16 | 1.000 | 1.000 | 1.000 |

- **Top-2 loại lỗi đúng trên các cảnh báo đúng (REQ-01): 100%** (59/59 cảnh báo đúng có loại lỗi đã biết); top-1: 98.3%.
- TWF gần như không dự đoán được từ một dòng dữ liệu cắt ngang (PR-AUC 0.03) — tính ngẫu nhiên trong quá trình sinh. Chức năng chẩn đoán vì vậy **không thay thế binary classification** (đúng ràng buộc của đề bài) và kết quả TWF phải hiển thị kèm nhãn "độ tin cậy thấp" ở tầng giao diện.

## 10. API suy luận & fail-safe

`src/predict.py` — output contract đúng CHỦ ĐỀ 3 (FR-02):

```json
{
  "status": "OK",
  "prediction": 0,
  "risk_score": 0.00838,
  "alert_level": "NORMAL",          // NORMAL / WATCH / INSPECT / UNRELIABLE
  "failure_type_scores": {"TWF": 0.000844, "HDF": 1.7e-05, "PWF": 0.0, "OSF": 0.0},
  "model_version": "maintai-ml-1f1a67ae",
  "thresholds": {"alert": 0.5550784786499102, "watch": 0.3121362750858566}
}
```

- Bản ghi thiếu trường / null / ngoài khoảng hợp lệ / Type sai → `status = "UNRELIABLE"`, **không bao giờ trả prediction Normal** (FR-08, REQ-03) — kiểm thử tự động trong `TestPredictAPI::test_invalid_data_never_normal`.
- Khoảng hợp lệ đầu vào khai báo tại `src/config.py` (`VALID_RANGES`) — ánh xạ trực tiếp tới tầng kiểm tra chất lượng dữ liệu (SPEC-02) sẽ tích hợp với sensor simulator.

## 11. Tái lập, phiên bản & kiểm thử

```
maintai_ml/
├── src/
│   ├── config.py     # cấu hình: features, cấm, khoảng hợp lệ, ngưỡng mục tiêu, protocol
│   ├── data.py       # load, validate, feature engineering, split stratified 60/20/20
│   ├── rules.py      # rule-based baseline (HDF/PWF/OSF/TWF)
│   ├── train.py      # huấn luyện, chọn mô hình + ngưỡng, lưu artifact + model card
│   ├── evaluate.py   # đánh giá test + slice + figure + evaluation.json
│   └── predict.py    # API suy luận fail-safe
├── tests/test_ml.py  # 14 test: leakage, protocol, rule, API, tái lập, nhiễu dữ liệu
├── models/           # binary_model.joblib, failure_type_models.joblib, model_card.json
└── reports/          # evaluation.json + 3 hình
```

Tái lập: `pip install -r requirements.txt && python3 -m src.train && python3 -m src.evaluate` — chạy lại cho cùng `model_version` (hash của dữ liệu + features + tham số + seed + ngưỡng), cùng ngưỡng và **cùng mọi quyết định cảnh báo**; xác suất có thể lệch rất nhỏ (~1e-3) khi train trên máy hoặc phiên bản numpy khác (test `TestReproducibility` xác nhận).

`model_card.json` ghi đầy đủ: phiên bản, thời điểm tạo, mô hình được chọn + điểm val của 3 ứng viên, features, protocol chia, cách xử lý mất cân bằng, ngưỡng + chính sách phân mức, phiên bản sklearn — đáp ứng traceability (FR-09).

## 12. Hạn chế & việc tiếp theo

1. **AI4I là dữ liệu tổng hợp** sinh từ quy tắc công khai — hiệu năng ở đây không chứng minh giá trị trên xưởng thật (ASM-01); rule core đã cho thấy ngưỡng vật lý rất mạnh khi quy luật cố định.
2. **Không có chiều thời gian** — không mô phỏng được P–F window, drift, hay false alarm theo episode; cần sensor simulator (mục 2.2 CHỦ ĐỀ 3) và đánh giá stream ở tuần tích hợp.
3. **ECE = 0.073** — risk score hiện là pseudo-probability do class weighting; nếu tầng cảnh báo cần xác suất hiệu chỉnh thật, thêm bước hiệu chỉnh (isotonic/sigmoid) fit trên validation ở phiên bản sau.
4. **Hybrid rule + ML** (rule core làm lớp lưới an toàn, ML bắt TWF + cung cấp score) là hướng nâng recall khi có ma trận chi phí.
5. Slice loại máy H (5 ca hỏng) không kiểm định được — cần dữ liệu mô phỏng.
