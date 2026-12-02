# Thử nghiệm của team ML

Code và kết quả của các thử nghiệm đứng sau báo cáo, để cả nhóm chạy lại và kiểm tra. Không thuộc dịch vụ, không chạy trong CI; mọi lệnh chạy trong thư mục `ml/`.

Các baseline chính, gồm Logistic Regression, Random Forest, luật đầy đủ và luật lõi, **không nằm ở đây**: chúng thuộc `src/` và được train lại mỗi lần chạy `python -m src.evaluate`, kết quả ở `reports/evaluation.json`, khóa `test.baselines`.

## model_comparison: so Gradient Boosting với mô hình khác

| File | Nội dung | Kết quả |
|---|---|---|
| `compare_models.py` | Gradient Boosting với Random Forest trên test: McNemar, bootstrap ghép cặp, hiệu chỉnh xác suất; sàng lọc thêm Hist Gradient Boosting, Extra Trees, MLP bằng CV trên train và validation | Không ứng viên nào vượt Gradient Boosting; Random Forest không khác biệt có ý nghĩa |
| `dl_compare.py` | MLP và FT-Transformer: CV 5 fold trên train và validation, rồi train trên train, ngưỡng trên validation, báo cáo test qua nhiều seed | `kaggle_results.json`: chạy trên Kaggle GPU T4, 3 seed mỗi fold, 5 seed cuối |
| `gb_vs_ftt.py` | So sánh ghép cặp Gradient Boosting với FT-Transformer, seed chọn theo validation | `gb_vs_ftt.json`: Recall không khác biệt, p = 0,69; Precision 0,567 so với 0,390 |

`dl_compare.py` và `gb_vs_ftt.py` cần PyTorch: `pip install -r experiments/requirements-dl.txt`. FT-Transformer mất 80 đến 170 giây mỗi lần train trên CPU, nên chạy đủ seed thì dùng GPU. Cùng seed nhưng CPU và GPU cho mô hình khác nhau, vì phép tính trên GPU không tất định.

Chạy trên Kaggle: nén `src/`, `data/ai4i2020.csv` và `dl_compare.py` thành một dataset, rồi trong notebook chép vào `/kaggle/working` và chạy `python dl_compare.py /kaggle/working/dl.json --seeds-cv 3 --seeds-final 5`.

## augmentation: dữ liệu sinh kiểu AI4I

| File | Nội dung |
|---|---|
| `generate_ai4i.py` | Sinh dữ liệu theo quy trình UCI mô tả cho AI4I, tuần tự theo đời dao, có cột `tool_id` |
| `evaluate_augmented.py` | Độ giống AI4I qua PSI; ML với hybrid theo bản ghi và theo đời dao |
| `result_100k*.json` | Kết quả 3 bộ 100.000 dòng, seed 7, 8, 9 |

```
python experiments/augmentation/generate_ai4i.py synth.csv --rows 100000 --seed 7
python experiments/augmentation/evaluate_augmented.py synth.csv result.json
```

Kết quả và giới hạn: `REPORT.md` mục 13.1. Nhãn sinh bằng chính các luật mà hybrid dùng, nên dữ liệu này thiên về luật và chỉ dùng để đánh giá, không dùng để train.
