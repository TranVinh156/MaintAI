# Model card: MaintAI ML Component

> Tài liệu sinh tự động bởi `python -m src.model_card` từ model card và báo cáo đánh giá của phiên bản đang dùng.
> Không sửa tay phần số liệu; sửa phần chữ trong `src/model_card.py`.

## 1. Thông tin mô hình

| Mục | Giá trị |
|---|---|
| Phiên bản mô hình | `maintai-ml-b0f0d488` |
| Phiên bản policy ngưỡng | `maintai-policy-2133c0cc` |
| Ngày train | 2026-10-29T15:21:34 |
| Thuật toán | Gradient Boosting, chọn theo PR-AUC trên validation |
| Đầu vào | 6 trường: loại máy L, M, H và 5 cảm biến: nhiệt độ không khí, nhiệt độ quá trình, tốc độ quay, mô-men xoắn, độ mòn dao |
| Đặc trưng | 12 đặc trưng, gồm 4 đặc trưng vật lý dẫn xuất: công suất, chênh lệch nhiệt độ, độ căng, tỉ lệ độ căng |
| Đầu ra | `risk_score` từ 0 đến 1, điểm theo từng loại hỏng TWF, HDF, PWF, OSF, giải thích 3 đại lượng ảnh hưởng nhất |
| Thư viện | scikit-learn 1.6.1, môi trường khóa trong `requirements-serve.lock` |
| Nhóm phụ trách | Team ML của MaintAI |

Mô hình chỉ trả điểm rủi ro. Server so điểm với ngưỡng trong policy để ra mức cảnh báo:
INSPECT khi điểm từ 0,5551 trở lên, WATCH khi điểm từ 0,3121 đến dưới 0,5551,
còn lại là NORMAL. Đổi ngưỡng là phát hành policy mới và cần người thứ hai duyệt; mô hình giữ nguyên.

## 2. Mục đích sử dụng

**Dùng cho:** cảnh báo sớm nguy cơ hỏng máy CNC trong xưởng, để trưởng ca và kỹ thuật viên ưu tiên kiểm tra.
Mỗi cảnh báo đều có người xem xét trước khi hành động.

**Không dùng cho:**
- Tự động dừng máy hoặc ra quyết định bảo trì khi không có người xem.
- Máy hoặc cảm biến ngoài miền dữ liệu train; bản ghi ngoài khoảng hợp lệ nhận trạng thái UNRELIABLE và không bao giờ bị coi là bình thường.
- Dự đoán thời điểm hỏng hay tuổi thọ còn lại; mô hình chỉ đánh giá rủi ro tại bản ghi hiện tại.
- Thay thế Rule Engine; luật lõi vẫn chạy song song và nâng mức cảnh báo khi mô hình bỏ sót.

## 3. Dữ liệu

| Mục | Giá trị |
|---|---|
| Nguồn | AI4I 2020 Predictive Maintenance, dữ liệu mô phỏng, 10.000 bản ghi |
| Tỉ lệ hỏng | 339 ca, 3,4% |
| Chia dữ liệu | train 6.000, validation 2.000, test 2.000; phân tầng theo nhãn hỏng, seed 42 |
| Số ca hỏng | train 203, validation 68, test 68 |
| Dataset | `ai4i2020-dc6630cd`, license CC BY 4.0, mã băm `dc6630cd9b1f0f85…`; nguồn và giới hạn: `data/DATASHEET.md` |

Ngưỡng chọn trên validation; tập test chỉ dùng để báo cáo kết quả cuối.
Các cột nhãn và định danh bị loại khỏi đặc trưng: UDI, Product ID, Machine failure, TWF, HDF, PWF, OSF, RNF.

## 4. Kết quả trên tập test

Mục tiêu của đề tài: Recall ≥ 85,0%, Precision ≥ 50,0%.

| Chỉ số | Giá trị | Khoảng tin cậy 95% |
|---|---|---|
| Recall | 86,8% | 78,0% đến 94,3% |
| Precision | 56,7% | 47,1% đến 66,7% |
| PR-AUC | 0,892 | |
| Ma trận nhầm lẫn | TP 59, FN 9, FP 45, TN 1887 | |
| Cảnh báo sai trên 1.000 bản ghi | 22,5 | |
| Tỉ lệ bản ghi cần người xem | 5,2% | |

Khoảng tin cậy tính bằng bootstrap 1000 lần. Tập test chỉ có 68 ca hỏng nên khoảng còn rộng:
cận dưới của Recall là 78,0%, thấp hơn mục tiêu.

**So với các phương án khác trên cùng tập test**, mỗi phương án dùng ngưỡng chọn trên validation:

| Phương án | Recall | Precision | Cảnh báo sai | Trên 1.000 bản ghi |
|---|---|---|---|---|
| Logistic Regression | 91,2% | 14,1% | 377 | 188,5 |
| Random Forest | 86,8% | 54,6% | 49 | 24,5 |
| Gradient Boosting **(đang dùng)** | 86,8% | 56,7% | 45 | 22,5 |
| Luật đầy đủ | 95,6% | 30,5% | 148 | 74,0 |
| Luật lõi | 83,8% | 100,0% | 0 | 0,0 |

## 5. Kết quả theo nhóm

**Theo loại hỏng:**

| Loại hỏng | Số ca | Recall |
|---|---|---|
| TWF | 10 | 30,0% |
| HDF | 29 | 100,0% |
| PWF | 13 | 100,0% |
| OSF | 16 | 100,0% |
| RNF_or_unlabeled | 2 | 0,0% |

**Theo loại máy:**

| Loại máy | Số ca hỏng | Recall |
|---|---|---|
| L | 38 | 89,5% |
| M | 25 | 84,0% |
| H | 5 | 80,0% |

**Ca khó:**

| Nhóm | Số bản ghi | Số ca hỏng | Recall | Cảnh báo sai |
|---|---|---|---|---|
| twf_window | 172 | 24 | 75,0% | 30 |
| near_hdf | 88 | 31 | 96,8% | 16 |
| near_pwf | 31 | 10 | 100,0% | 3 |
| near_osf | 20 | 6 | 100,0% | 3 |
| near_threshold | 31 | 1 | 0,0% | 15 |

## 6. Giới hạn và rủi ro

- **Hỏng do mòn dao TWF bị bỏ sót nhiều:** Recall chỉ 30,0% trên 10 ca. Hybrid ở mục 7 bổ sung luật cửa sổ mòn dao ở mức WATCH.
- **Mẫu nhỏ ở một số nhóm:** máy loại H chỉ có 5 ca hỏng trên test; con số Recall của nhóm này chưa đủ tin cậy.
- **Ngưỡng không có biên an toàn:** ngưỡng cảnh báo trùng điểm của một ca hỏng trên validation; dữ liệu thay đổi nhẹ có thể làm mất ca đó.
- **Dữ liệu mô phỏng:** AI4I 2020 không phải dữ liệu xưởng thật. Cần giám sát drift khi chạy thật và train lại theo quy tắc trong `docs/trien-khai-ml.md`.
- **Sai đơn vị cảm biến** như mô-men tính bằng kNm vẫn qua được kiểm tra khoảng hợp lệ ở một số giá trị; việc phát hiện dựa vào giám sát drift.
- **Giải thích là xấp xỉ:** thay từng đại lượng bằng trung vị của tập train rồi đo mức điểm giảm; chỉ nên dùng để gợi ý hướng kiểm tra.

## 7. Hybrid luật và ML

Mức cảnh báo cuối theo bảng quyết định `maintai-hybrid-57cc692f`. Server nạp bảng này từ `decision_versions` và áp trong luồng xử lý; `/decide` của dịch vụ ML cho cùng kết quả, dùng để đánh giá và gỡ lỗi:
- INSPECT khi điểm ML từ ngưỡng alert trở lên, **hoặc luật lõi HDF, PWF, OSF kích hoạt**.
- WATCH khi điểm ML từ ngưỡng watch trở lên, hoặc dao trong cửa sổ mòn 200 đến 240 phút và điểm ML từ 0,20 trở lên. Mức cổng này chọn trên validation.
- Cửa sổ mòn dao chỉ đẩy lên WATCH, vì đưa vào INSPECT làm Precision rơi dưới mục tiêu.

| Trên tập test | Chỉ ML | Hybrid |
|---|---|---|
| Recall ở mức INSPECT | 86,8% | 86,8% |
| Precision ở mức INSPECT | 56,7% | 56,7% |
| Recall tính cả WATCH | 94,1% | 95,6% |
| Số bản ghi ở mức WATCH | 110 | 142 |
| Ca TWF bắt được ở mức WATCH hoặc INSPECT | 7/10 | 8/10 |

**Lưới an toàn khi ML xuống cấp**, Recall ở mức INSPECT:

| Kịch bản | Chỉ ML | Hybrid |
|---|---|---|
| điểm ML giảm 30%, ví dụ hiệu chỉnh lệch sau khi train lại | 83,8% | 85,3% |
| điểm ML hỏng, ví dụ nạp nhầm file mô hình | 0,0% | 83,8% |
| cảm biến tốc độ đọc thấp 5% | 82,3% | 82,3% |

Luật dùng chính các cảm biến mà mô hình dùng, nên khi cảm biến lệch thì luật cũng lệch theo; trường hợp đó dựa vào giám sát drift.

## 8. Triển khai

- Dịch vụ FastAPI trong container `ml`, endpoint `/predict` chỉ trả điểm, `/decide` trả mức cảnh báo hybrid, `/predict_batch`, `/validate`, `/health`.
- Phiên bản chọn bằng biến `MODEL_VERSION`; phiên bản không hợp lệ, lệch niêm phong hoặc khác phiên bản scikit-learn thì dịch vụ không khởi động.
- Server ngắt chờ sau 1.500 ms và chuyển sang Rule Engine khi ML lỗi, chậm hoặc lệch phiên bản với policy.
- Latency, thông lượng, tài nguyên và quy trình rollback: xem `docs/trien-khai-ml.md` trong repo MaintAI.

## 9. Truy vết

| Mục | Giá trị |
|---|---|
| Protocol chia | {"type": "random_stratified", "seed": 42, "train": 0.6, "val": 0.2, "test": 0.2} |
| Môi trường đánh giá | Python 3.13.3, scikit-learn 1.6.1, numpy 2.2.6, pandas 2.3.3 |
| Gói mô hình | `MANIFEST.json` niêm phong mã băm từng file, dữ liệu train, commit và môi trường; dịch vụ ML kiểm trước khi nạp, `/health` trả `manifest_sha256` |
| Mỗi dự đoán | Bảng `predictions` của Server lưu `model_version`, `policy_version`, `decision_version`, `alert_source` và điểm; bản ghi gốc ở `sensor_readings`, nối qua `reading_id` |
