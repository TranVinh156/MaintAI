# Triển khai ML Component

Tài liệu cho Ch. 10 Deploying a Model, Ch. 11 Automating the ML Pipeline và Ch. 24 Versioning. Phần thông tin mô hình và kết quả xem [ml/MODEL_CARD.md](../ml/MODEL_CARD.md).

## 1. Kiến trúc triển khai

```
simulator / máy CNC ─▶ nginx ─▶ api (Server) ──HTTP /predict, timeout 1.500 ms──▶ ml (FastAPI, scikit-learn)
                                   │   ▲
                                   ▼   │ policy active, model_versions
                                 Database
```

| Quyết định | Lý do |
|---|---|
| **Chạy ở server**, một container `ml` riêng | Mô hình nhỏ, khoảng 140 MB RAM; máy CNC chỉ gửi số liệu cảm biến. Cập nhật mô hình ở một chỗ, không phải cài lại trên thiết bị |
| **Tách mô hình khỏi logic cảnh báo** | ML chỉ trả `risk_score`. Server so điểm với ngưỡng của policy active trong database. Đổi ngưỡng là quyết định vận hành, cần người thứ hai duyệt, và không phải phát hành lại mô hình |
| **Server kiểm cặp mô hình và policy** | Policy active ghi `model_version` của nó. ML trả phiên bản khác thì Server báo `POLICY_MODEL_MISMATCH` và chấm bằng Rule Engine. Ngưỡng của mô hình này không bao giờ bị áp cho mô hình khác |
| **Timeout 1.500 ms và dự phòng bằng luật** | ML chậm, lỗi hay tắt thì Server vẫn chấm được bằng Rule Engine; luật lõi luôn chạy song song để nâng mức khi mô hình bỏ sót |
| **Cùng một code đặc trưng** | `engineer_features` dùng chung cho train và serve; `test_serve.py` so kết quả HTTP với kết quả gọi thư viện |
| **Inference không trạng thái** | Mỗi yêu cầu độc lập; chạy thêm container song song được khi cần |
| **Image cài từ file khóa** | `requirements-serve.lock` ghim mọi thư viện; CI cài `requirements-test.lock` cùng phiên bản |

Endpoint: `/predict` cho một bản ghi, kèm giải thích khi `explain=true`; `/predict_batch` cho tối đa 1.000 bản ghi, kết quả từng phần tử giống hệt `/predict`; `/validate`; `/health` báo phiên bản đang phục vụ và nguồn chọn phiên bản.

## 2. Kho mô hình và chọn phiên bản

Cấu trúc đã thống nhất; phần ghi kho do pipeline đảm nhiệm, phần đọc nằm ở `ml/src/registry.py`:

```
ml/models/
  registry.json              {"current": "maintai-ml-b0f0d488"}
  maintai-ml-b0f0d488/       binary_model.joblib, failure_type_models.joblib, model_card.json, policy.json
  maintai-ml-xxxxxxxx/       phiên bản cũ, giữ để rollback
```

Dịch vụ chọn phiên bản **một lần khi khởi động**, theo thứ tự:
1. Biến môi trường `MODEL_VERSION`.
2. Trường `current` trong `registry.json`.
3. Các file đặt thẳng trong `models/`: cách bố trí hiện tại, trước khi pipeline ghi kho.

Phiên bản không tồn tại, thiếu file, hay thư mục và model card ghi hai phiên bản khác nhau thì dịch vụ **không khởi động** và log liệt kê các phiên bản đang có.

## 3. Triển khai và rollback

Mỗi lần đổi phiên bản phải đổi **cả hai phía**: container `ml` và cặp mô hình, policy trong database. Chỉ đổi một phía thì hệ thống an toàn nhưng chạy bằng luật.

**Runbook**, chạy ở thư mục gốc repo:

```bash
# 1. Đổi phiên bản dịch vụ ML; phiên bản phải có trong image (ml/models/<phiên bản>/)
MODEL_VERSION=maintai-ml-xxxxxxxx docker compose up -d --wait ml

# 2. Đăng ký nếu chưa có và chuyển cặp mô hình, policy trong database; người duyệt khác người làm
python ml/tools/register_model.py ml/models/maintai-ml-xxxxxxxx --by ml.binh --approved-by admin --reason "rollback: <lý do>" \
  | docker compose exec -T db psql -U postgres -d maintai -v ON_ERROR_STOP=1

# 3. Kiểm tra sau tối đa 30 giây, thời gian cache policy của Server
docker compose exec ml python -c "import urllib.request;print(urllib.request.urlopen('http://localhost:8001/health').read().decode())"
#    và các dự đoán mới có mode = ML với đúng model_version, policy_version trong bảng predictions
```

Muốn giữ phiên bản sau khi khởi động lại máy thì ghi `MODEL_VERSION=` vào `.env`. Lịch sử chuyển giai đoạn nằm ở bảng `model_stage_events`.

**Diễn tập ngày 12/11/2026** trên Docker Compose, với phiên bản thứ hai `maintai-ml-ccfb3226` train bằng seed khác:

| Bước | Kết quả quan sát |
|---|---|
| 0. Ban đầu | ML phục vụ `b0f0d488`; 5 bản ghi gửi thử đều `mode=ML`, policy `2133c0cc` |
| 1. Chỉ đổi container ML sang `ccfb3226` | Cả 5 bản ghi `RULE_FALLBACK`: Server phát hiện lệch phiên bản và chấm bằng luật |
| 2. Chuyển cặp trong database | Sau khi cache hết hạn: `mode=ML`, `ccfb3226` với policy `13d94ee7` |
| 3. Rollback hai phía về `b0f0d488` | Hai lệnh xong trong 7 giây; dự đoán trở lại `mode=ML`, `b0f0d488`, `2133c0cc`; `model_stage_events` ghi đủ 4 lần chuyển |
| 4. Triển khai phiên bản không tồn tại | Container không khởi động, log nêu phiên bản yêu cầu và hai phiên bản có sẵn; Server chấm bằng luật cho tới khi sửa lại |

Thời gian rollback toàn phần vì vậy là khoảng 7 giây thao tác cộng tối đa 30 giây cache policy. Trong khoảng đó hệ thống vẫn chấm bằng luật.

## 4. Đưa mô hình mới vào

1. Train: chạy workflow **ml-train** trên GitHub Actions và ghi lý do, hoặc chạy `python -m src.train` và `python -m src.evaluate` ở máy.
2. Workflow dừng nếu Recall hay Precision trên test dưới mục tiêu. Qua cổng thì tải gói artifact: mô hình, báo cáo, `MODEL_CARD.md`, `train_run.json` ghi commit và lý do.
3. Mở PR đưa phiên bản vào `ml/models/<phiên bản>/`, cập nhật `db/seed/demo_data.sql`, review theo checklist ML trong mẫu PR.
4. Sau khi merge, triển khai theo runbook ở mục 3.

## 5. Quy tắc train lại

Mô hình không tự train lại; mỗi lần train là một quyết định có người chịu trách nhiệm. Kích hoạt khi:

| Tín hiệu | Cách đo | Việc làm |
|---|---|---|
| Có dữ liệu mới có nhãn | Kỹ sư ML | Train lại, so với phiên bản đang chạy trên cùng test |
| Drift ALERT | `python -m src.drift_check <cửa sổ>.csv`, mã thoát 2 | Điều tra trước: lỗi cảm biến, đổi đơn vị hay vận hành thật sự khác. Chỉ train lại khi vận hành đổi thật và đã có nhãn mới |
| Drift WARN hai cửa sổ liên tiếp | Mã thoát 1 hai lần | Xử lý như ALERT |
| Tỉ lệ bản ghi lỗi vượt 5% | `unreliable_rate` trong báo cáo drift | Thường là lỗi nguồn dữ liệu; sửa nguồn dữ liệu, vì train lại không giải quyết được |
| Chất lượng theo phản hồi giảm | Nhãn của trưởng ca trong `v_feedback_labels` | Chưa tự động; xem mục Giám sát 7 của ML Test Score |

Cửa sổ kiểm tra đề xuất: dữ liệu một tuần, xuất từ `sensor_readings` thành CSV có cột `Type` và 5 cột cảm biến theo tên AI4I. Ngưỡng PSI 0,1 và 0,2 cách xa nhiễu lấy mẫu: 30 cửa sổ ngẫu nhiên từ tập train có PSI lớn nhất 0,022.

## 6. Hiệu năng

Đo ngày 12/11/2026 bằng `ml/tools/load_test.py` từ một container khác cùng mạng compose. Máy Docker 16 CPU, container `ml` không giới hạn tài nguyên, một tiến trình uvicorn. `/predict` gọi với `explain=true` đúng như Server.

| Kiểu gọi | Đồng thời | p50 | p95 | Thông lượng |
|---|---|---|---|---|
| `/predict` | 1 | 12,8 ms | 16,6 ms | 76 yêu cầu/giây |
| `/predict` | 10 | 147 ms | 220 ms | 66 yêu cầu/giây |
| `/predict` | 50 | 687 ms | 861 ms | 71 yêu cầu/giây |
| `/predict_batch`, 100 bản ghi | 1 | 13,2 ms | 16,5 ms | khoảng 7.300 bản ghi/giây |

Tài nguyên: RAM khoảng 125 đến 140 MB, CPU đỉnh khoảng 125%.

Nhận xét:
- Thông lượng dừng ở khoảng 70 yêu cầu/giây vì một tiến trình Python xử lý tuần tự; tăng đồng thời chỉ làm hàng đợi dài ra. Ở 50 yêu cầu đồng thời p95 là 861 ms, vẫn dưới timeout 1.500 ms nhưng đã gần.
- Tải thật nhỏ hơn rất nhiều: 47 máy, mỗi máy một bản ghi mỗi 10 phút, tức khoảng 0,08 yêu cầu/giây; chế độ demo 30 giây là khoảng 1,6 yêu cầu/giây.
- Gọi theo lô rẻ hơn khoảng 100 lần trên mỗi bản ghi, vì chi phí chủ yếu nằm ở mỗi lần gọi mô hình. Seed dữ liệu lịch sử và đánh giá lại hàng loạt nên dùng `/predict_batch`.
- Cần nhiều hơn thì chạy thêm worker uvicorn hoặc thêm container `ml`; dịch vụ không trạng thái nên không phải sửa code.

## 7. Một nguồn code ML

Nguồn chính là `ml/` trong repo này, vì Docker Compose build từ đây. Repo `maintai-ml` là bản sao để làm việc riêng phần ML.

```bash
cd ml
python tools/sync_check.py ../../maintai-ml          # báo khác biệt, mã thoát 1 nếu lệch
python tools/sync_check.py ../../maintai-ml --write  # sao từ nguồn chính sang, rồi commit ở maintai-ml
```

README, `.gitignore` và workflow CI là file riêng của từng repo nên được bỏ qua.

## 8. Còn thiếu

- Lệnh `python -m src.pipeline` có cổng phát hành và ghi kho `models/<phiên bản>/`; khi xong, workflow `ml-train` gọi thẳng lệnh này.
- `model_version` băm dữ liệu, đặc trưng, tham số và seed cấu hình; chưa gồm commit code và tham số `seed` truyền vào lúc chạy. Train lại trên máy khác với cùng code cho ra cùng tên phiên bản dù mô hình hơi khác. Việc ghi commit vào model card thuộc B2.
- Chưa có canary: phiên bản mới nhận toàn bộ lưu lượng ngay khi chuyển.
