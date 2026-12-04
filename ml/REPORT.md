# MaintAI — Báo cáo thành phần ML (Binary Machine Failure Classification)

> Phạm vi: yêu cầu **Non-generative ML bắt buộc** theo `MaintAI-ML.md` và protocol chung `CHỦ ĐỀ 3` — binary classification trên AI4I 2020, kèm extension dự đoán loại hỏng hóc.
> Phiên bản hiện hành: model **`maintai-ml-b0f0d488`** (Gradient Boosting) · policy **`maintai-policy-2133c0cc`** (ngưỡng alert 0.5551 / watch 0.3121). Model và policy **versioning tách rời** — xem mục 10.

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

- **Ngưỡng alert (INSPECT): 0.5551** — val recall 0.853, val precision 0.580. Ngưỡng **lưu trong `models/policy.json` với `policy_version` riêng**, tách rời `model_version` (lý do ở mục 10).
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

## 10. API suy luận & fail-safe — model và policy tách rời

**Nguyên tắc thiết kế:** mô hình chỉ trả **risk score**, việc so ngưỡng thuộc tầng policy của server.

- `src/predict.py::predict()` — tầng model: trả `risk_score`, nhãn nội tại `prediction` (@0.5, chỉ đổi khi tái huấn luyện) và `model_version`. **Không chứa ngưỡng.**
- `src/policy.py::apply_policy()` — tầng policy: server so `risk_score` với ngưỡng trong `models/policy.json`, trả `alert_level` (NORMAL/WATCH/INSPECT) kèm `policy_version`.

Lý do tách: thay ngưỡng là **quyết định vận hành** của trưởng bảo trì (REQ-04), xảy ra nhiều lần trong đời một mô hình. Nếu ngưỡng nằm trong model thì mỗi lần chỉnh ngưỡng phải phát hành lại model — sai lệch versioning/audit (FR-09) và giám sát drift theo phân phối risk score (SPEC-05) cần score nguyên bản. Với thiết kế này: **đổi ngưỡng = đổi `policy_version`, `model_version` giữ nguyên**; chỉ tái huấn luyện mới đổi model.

```json
// predict(record) — tầng model
{
  "status": "OK",
  "prediction": 0,
  "risk_score": 0.00838,
  "failure_type_scores": {"TWF": 0.000844, "HDF": 1.7e-05, "PWF": 0.0, "OSF": 0.0},
  "model_version": "maintai-ml-b0f0d488"
}

// apply_policy(risk_score) — tầng policy của server
{
  "alert_level": "NORMAL",            // NORMAL / WATCH / INSPECT / UNRELIABLE
  "policy_version": "maintai-policy-2133c0cc"
}
```

(Luồng gộp sẵn cho server: `predict_and_decide(record)` = predict + apply_policy.)

- Bản ghi thiếu trường / null / ngoài khoảng hợp lệ / Type sai → `status = "UNRELIABLE"`, **không bao giờ trả prediction Normal** (FR-08, REQ-03); qua policy, risk score rỗng cũng cho `alert_level = UNRELIABLE` — kiểm thử tự động trong `TestPredictAPI` và `TestPolicy`.
- Khoảng hợp lệ đầu vào khai báo tại `src/config.py` (`VALID_RANGES`) — ánh xạ trực tiếp tới tầng kiểm tra chất lượng dữ liệu (SPEC-02) sẽ tích hợp với sensor simulator.
- Test khẳng định nguyên tắc: `test_threshold_change_is_policy_change_not_model_change` và `test_model_card_has_no_thresholds` (ngưỡng chỉ tồn tại duy nhất trong `policy.json`).

## 11. Tái lập, phiên bản & kiểm thử

```
maintai_ml/
├── src/
│   ├── config.py     # cấu hình: features, cấm, khoảng hợp lệ, ngưỡng mục tiêu, protocol
│   ├── data.py       # load, validate, feature engineering, split stratified 60/20/20
│   ├── rules.py      # rule-based baseline (HDF/PWF/OSF/TWF)
│   ├── train.py      # huấn luyện, chọn mô hình + ngưỡng, lưu artifact + model card + policy
│   ├── policy.py     # chính sách ngưỡng (policy.json, policy_version) — tách rời model
│   ├── evaluate.py   # đánh giá test + slice + figure + evaluation.json
│   └── predict.py    # API suy luận fail-safe (chỉ trả score, không chứa ngưỡng)
├── tests/test_ml.py  # 17 test: leakage, protocol, rule, API, policy, tái lập, nhiễu dữ liệu
├── models/           # binary_model.joblib, failure_type_models.joblib, model_card.json, policy.json
└── reports/          # evaluation.json + 3 hình
```

Tái lập: `pip install -r requirements.txt && python3 -m src.train && python3 -m src.evaluate` — chạy lại cho cùng cặp phiên bản `model_version` + `policy_version` (hash model = dữ liệu + features + tham số + seed, **không chứa ngưỡng**), cùng ngưỡng và **cùng mọi quyết định cảnh báo**; xác suất có thể lệch rất nhỏ (~1e-3) khi train trên máy hoặc phiên bản numpy khác (test `TestReproducibility` xác nhận).

Traceability (FR-09): `model_card.json` ghi phiên bản model, mô hình được chọn + điểm val của 3 ứng viên, features, protocol chia, cách xử lý mất cân bằng, phiên bản sklearn; `policy.json` ghi ngưỡng, chính sách phân mức, `policy_version` và `model_version` mà ngưỡng được suy ra từ đó — **hai phiên bản log độc lập**: log dự đoán lưu cả `model_version` lẫn `policy_version` để truy vết chính xác "khi đó chạy model nào, áp ngưỡng nào".

## 12. Hạn chế & việc tiếp theo

1. **AI4I là dữ liệu tổng hợp** sinh từ quy tắc công khai — hiệu năng ở đây không chứng minh giá trị trên xưởng thật (ASM-01); rule core đã cho thấy ngưỡng vật lý rất mạnh khi quy luật cố định.
2. **Không có chiều thời gian** — không mô phỏng được P–F window, drift, hay false alarm theo episode; cần sensor simulator (mục 2.2 CHỦ ĐỀ 3) và đánh giá stream ở tuần tích hợp.
3. **ECE = 0.073** — risk score hiện là pseudo-probability do class weighting; nếu tầng cảnh báo cần xác suất hiệu chỉnh thật, thêm bước hiệu chỉnh (isotonic/sigmoid) fit trên validation ở phiên bản sau.
4. **Hybrid rule + ML:** đã triển khai trong module ML, xem mục 13.
5. Slice loại máy H (5 ca hỏng) không kiểm định được — cần dữ liệu mô phỏng.

## 13. Hybrid luật và ML

Luật vật lý làm lưới an toàn cho mô hình. Module ML chọn và đánh giá bảng quyết định: `src/hybrid.py`, endpoint `/decide`, cấu hình `models/<phiên bản>/hybrid.json` có `hybrid_version` riêng. `/predict` giữ nguyên, chỉ trả điểm.

Từ migration V011, Server áp chính bảng này trong luồng xử lý: `register_model.py` đăng ký `hybrid.json` vào `decision_versions`, `HotPathService` nạp quyết định active cùng policy và ghi `decision_version`, `alert_source` vào mỗi dự đoán. Quyết định ghi kèm `rules_version`, mã băm tham số luật lúc chọn cổng TWF; Server chỉ áp khi giá trị này trùng `RuleEngine.RULES_VERSION`, `tests/test_traceability.py` kiểm hai phía cùng tham số.

**Bảng quyết định**, theo thứ tự ưu tiên:

| # | Điều kiện | Mức | Nguồn |
|---|---|---|---|
| 1 | Điểm ML ≥ ngưỡng alert | INSPECT | ML |
| 2 | Luật lõi HDF, PWF hoặc OSF kích hoạt | INSPECT | RULE |
| 3 | Điểm ML ≥ ngưỡng watch | WATCH | ML |
| 4 | Dao trong cửa sổ mòn 200 đến 240 phút và điểm ML ≥ cổng TWF | WATCH | RULE_TWF |
| 5 | Còn lại | NORMAL | ML |
| | Bản ghi vi phạm data contract | UNRELIABLE | DATA |

**Vì sao cửa sổ mòn dao chỉ lên WATCH:** đưa cả cửa sổ vào INSPECT nâng Recall test lên 0,93 đến 0,96 nhưng Precision rơi xuống 0,29 đến 0,37, dưới mục tiêu 0,50. Trong AI4I, dao hỏng hoặc được thay ngẫu nhiên khi độ mòn trong khoảng này; ngoài đời đây là lịch thay dao, nên nhắc ở mức WATCH là đủ.

**Cổng TWF chọn trên validation:** cổng cao nhất trong lưới 0 đến 0,2 mà Recall ở mức INSPECT hoặc WATCH không thấp hơn khi không có cổng. Kết quả là 0,2: số bản ghi lên WATCH vì luật TWF trên validation giảm từ 57 xuống 25 mà không mất ca hỏng nào.

**Kết quả trên test:**

| | Chỉ ML | Hybrid |
|---|---|---|
| Recall ở mức INSPECT | 0,868 | 0,868 |
| Precision ở mức INSPECT | 0,567 | 0,567 |
| Recall tính cả WATCH | 0,941 | 0,956 |
| Số bản ghi ở mức WATCH | 110 | 142 |
| Ca TWF bắt được ở mức WATCH hoặc INSPECT | 7/10 | 8/10 |

Trên AI4I sạch, luật lõi không bắt thêm ca nào ở mức INSPECT: mô hình đã bắt đủ các ca HDF, PWF, OSF. Giá trị của luật lõi hiện ra khi mô hình xuống cấp:

| Kịch bản lỗi | Recall INSPECT, chỉ ML | Recall INSPECT, hybrid |
|---|---|---|
| Điểm ML giảm 30%, ví dụ hiệu chỉnh lệch sau khi train lại | 0,838 | 0,853 |
| Điểm ML hỏng, ví dụ nạp nhầm file mô hình | 0,000 | 0,838 |
| Cảm biến tốc độ đọc thấp 5% | 0,824 | 0,824 |

Kịch bản cuối cho thấy giới hạn: luật dùng chính các cảm biến mà mô hình dùng, nên khi cảm biến lệch thì luật cũng lệch theo. Trường hợp đó dựa vào giám sát drift, `python -m src.drift_check`.

Số liệu đầy đủ trong `reports/evaluation.json`, khóa `hybrid`; kiểm thử trong `tests/test_hybrid.py`.

### 13.1 Đánh giá trên dữ liệu sinh thêm

Tập test AI4I chỉ có 68 ca hỏng, 10 ca TWF và không có trục thời gian, nên khác biệt giữa ML và hybrid gần như không thấy. Nhóm sinh thêm 3 bộ 100.000 dòng theo đúng quy trình UCI mô tả cho AI4I, sinh tuần tự theo đời dao, mỗi bộ khoảng 3.700 ca hỏng và 500 dao hỏng.

**Độ giống AI4I:** PSI của 5 cảm biến so với phần train từ 0,001 đến 0,094, đều dưới mức WARN 0,1; PSI của điểm rủi ro so với test AI4I là 0,007. Ba điểm UCI không ghi được khớp với phần train: quan hệ tốc độ và mô-men, tỉ lệ loại máy thật 60, 30, 10%, và tương quan −0,703 giữa chênh nhiệt với nhiệt độ không khí.

**Theo bản ghi:**

| Seed | Ca hỏng | Recall INSPECT, ML / hybrid | Thêm ca | McNemar p | Precision INSPECT, ML / hybrid | Recall cả WATCH, ML / hybrid | Tỉ lệ WATCH, ML / hybrid |
|---|---|---|---|---|---|---|---|
| 7 | 3.658 | 0,882 / 0,886 | 15 | 6e-5 | 0,603 / 0,604 | 0,937 / 0,965 | 5,7% / 7,5% |
| 8 | 3.818 | 0,882 / 0,885 | 13 | 2e-4 | 0,595 / 0,596 | 0,937 / 0,963 | 5,9% / 7,6% |
| 9 | 4.156 | 0,902 / 0,904 | 9 | 4e-3 | 0,586 / 0,587 | 0,943 / 0,966 | 6,1% / 7,8% |

**Theo đời dao,** chỉ tính các dao hỏng:

| Seed | Dao hỏng | Báo trước khi hỏng, ML / hybrid | Thêm dao | McNemar p | WATCH mỗi đời dao, ML / hybrid |
|---|---|---|---|---|---|
| 7 | 506 | 88,3% / 91,7% | 17 | 2e-5 | 4,9 / 6,4 |
| 8 | 512 | 87,1% / 89,8% | 14 | 1e-4 | 5,0 / 6,5 |
| 9 | 494 | 89,5% / 91,3% | 9 | 4e-3 | 5,2 / 6,7 |

**Đọc kết quả:**
- Ở INSPECT, hybrid bắt thêm 9 đến 15 ca trên mỗi bộ, đều là PWF ở vùng công suất cực trị mà mô hình ít gặp khi train; luật PWF bắt đủ. Precision không giảm vì luật lõi không báo nhầm.
- Tầng WATCH cho cửa sổ mòn dao báo trước thêm 9 đến 17 con dao hỏng trên khoảng 500, đổi lại khoảng 1,5 lần WATCH mỗi đời dao.
- Hybrid luôn chứa mọi cảnh báo của ML, nên khác biệt chỉ theo một chiều; McNemar ở đây là kiểm định dấu trên các ca chỉ hybrid bắt.

**Giới hạn:** nhãn sinh bằng chính các luật mà hybrid dùng, nên dữ liệu này thiên về luật. Kết quả cho thấy hybrid vá chỗ yếu nào của mô hình trong thế giới AI4I, không chứng minh hiệu quả ở xưởng thật. Dữ liệu chỉ dùng để đánh giá, không dùng để train. Tỉ lệ OSF cao hơn AI4I khoảng 39% và HDF thấp hơn khoảng 24%.

Code và kết quả: `experiments/augmentation/`. Các so sánh mô hình khác, gồm Random Forest, MLP và FT-Transformer: `experiments/model_comparison/`.
