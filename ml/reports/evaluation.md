# MaintAI: kết quả đánh giá trên test set

Model `maintai-ml-b0f0d488` · policy `maintai-policy-2133c0cc` · protocol `random_stratified` · sklearn 1.6.1

Mục tiêu: Recall ≥ 0.85, Precision ≥ 0.5. Khoảng tin cậy 95% bằng bootstrap.

| Phương pháp | TP | FN | FP | Recall | Precision | F1 | Cảnh báo sai / 1.000 | Đạt cả 2 mục tiêu |
|---|---|---|---|---|---|---|---|---|
| Logistic Regression | 62 | 6 | 377 | 0.912 [0.844, 0.971] | 0.141 [0.111, 0.177] | 0.245 | 188.5 / 195.1 | Không |
| Random Forest | 59 | 9 | 49 | 0.868 [0.782, 0.944] | 0.546 [0.456, 0.644] | 0.670 | 24.5 / 25.4 | Có |
| Gradient Boosting (mô hình chính) | 59 | 9 | 45 | 0.868 [0.780, 0.943] | 0.567 [0.471, 0.667] | 0.686 | 22.5 / 23.3 | Có |
| Luật đầy đủ | 65 | 3 | 148 | 0.956 [0.904, 1.000] | 0.305 [0.245, 0.375] | 0.463 | 74.0 / 76.6 | Không |
| Luật lõi | 57 | 11 | 0 | 0.838 [0.747, 0.925] | 1.000 [1.000, 1.000] | 0.912 | 0.0 / 0.0 | Không |

Cột cảnh báo sai: chia cho mọi bản ghi / chia cho bản ghi bình thường.

## Ca khó (mô hình chính)

| Nhóm | Số bản ghi | Ca hỏng | Recall | Cảnh báo sai |
|---|---|---|---|---|
| twf_window | 172 | 24 | 0.750 [0.556, 0.909] | 30 |
| near_hdf | 88 | 31 | 0.968 [0.893, 1.000] | 16 |
| near_pwf | 31 | 10 | 1.000 [1.000, 1.000] | 3 |
| near_osf | 20 | 6 | 1.000 [1.000, 1.000] | 3 |
| near_threshold | 31 | 1 | 0.000 [0.000, 0.000] | 15 |

## Hybrid luật và ML (`maintai-hybrid-57cc692f`, cổng TWF 0.2)

| Cách quyết định | Recall INSPECT | Precision INSPECT | Recall INSPECT hoặc WATCH | Số WATCH | TWF bắt được |
|---|---|---|---|---|---|
| Chỉ ML | 0.868 | 0.567 | 0.941 | 110 | 7/10 |
| Hybrid | 0.868 | 0.567 | 0.956 | 142 | 8/10 |

| Kịch bản lỗi | Recall INSPECT, chỉ ML | Recall INSPECT, hybrid |
|---|---|---|
| điểm ML giảm 30%, ví dụ hiệu chỉnh lệch sau khi train lại | 0.838 | 0.853 |
| điểm ML hỏng, ví dụ nạp nhầm file mô hình | 0.000 | 0.838 |
| cảm biến tốc độ đọc thấp 5% | 0.824 | 0.824 |
