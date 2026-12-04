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
| **Quyết định hybrid có phiên bản, áp ở Server** | Bảng quyết định của `ml/src/hybrid.py` (luật lõi nâng INSPECT; dao trong cửa sổ mòn và điểm ML từ cổng TWF trở lên thì WATCH) đăng ký vào `decision_versions`, gắn với đúng một policy. Server nạp quyết định active cùng policy trong một truy vấn, áp trong `HotPathService` và ghi `decision_version`, `alert_source` (ML, RULE, RULE_TWF) vào mỗi dự đoán. Quyết định chọn trên bộ luật khác `RuleEngine.RULES_VERSION` thì bị bỏ, Server chỉ dùng policy và luật lõi. Luật nằm ở Server nên vẫn chạy khi ML lỗi |
| **Timeout 1.500 ms và dự phòng bằng luật** | ML chậm, lỗi hay tắt thì Server vẫn chấm được bằng Rule Engine; luật lõi luôn chạy song song để nâng mức khi mô hình bỏ sót |
| **Cùng một code đặc trưng** | `engineer_features` dùng chung cho train và serve; `test_serve.py` so kết quả HTTP với kết quả gọi thư viện |
| **Inference không trạng thái** | Mỗi yêu cầu độc lập; chạy thêm container song song được khi cần |
| **Image cài từ file khóa** | `requirements-serve.lock` ghim mọi thư viện; CI cài `requirements-test.lock` cùng phiên bản |

Endpoint: `/predict` cho một bản ghi, chỉ trả điểm, kèm giải thích khi `explain=true`; `/decide` trả mức cảnh báo hybrid luật và ML theo `hybrid.json` của gói, cùng bảng quyết định với Server, dùng để đánh giá và gỡ lỗi (xem `ml/REPORT.md` mục 13); `/predict_batch` cho tối đa 1.000 bản ghi, kết quả từng phần tử giống hệt `/predict`; `/validate`; `/health` báo phiên bản đang phục vụ, nguồn chọn phiên bản và `manifest_sha256` của gói.

## 2. Kho mô hình và chọn phiên bản

Pipeline ghi kho, `ml/src/registry.py` đọc kho:

```
ml/models/
  registry.json              {"current": "maintai-ml-b0f0d488", "previous": null}
  maintai-ml-b0f0d488/       binary_model.joblib, failure_type_models.joblib, model_card.json, policy.json,
                             hybrid.json, evaluation.json, evaluation.md, MANIFEST.json
  maintai-ml-xxxxxxxx/       phiên bản cũ, giữ để rollback; phiên bản do pipeline tạo có thêm lineage.json
```

**Niêm phong (Ch. 24).** Mỗi thư mục phiên bản có `MANIFEST.json` (`ml/src/manifest.py`): mã băm từng file,
dữ liệu đã train, cách chia, commit, môi trường, policy và hybrid của gói. Phiên bản đã niêm phong **không được
sửa**: đổi ngưỡng, luật hybrid hay báo cáo là ra phiên bản mới qua pipeline. Ba chốt giữ quy tắc này:
- Dịch vụ ML so mọi file với manifest và so scikit-learn với model card **trước khi nạp pickle**; lệch thì không khởi động.
- CI: `ml/tests/test_store_immutable.py` đỏ khi PR thêm, xóa hay đổi file trong một thư mục phiên bản.
- Database: nội dung đã đăng ký của model, policy, quyết định không sửa được (V011, lỗi `MA405`); đăng ký lại cùng
  tên với manifest khác thì `register_model.py` dừng cả transaction.

Mã băm file văn bản tính sau khi đổi CRLF thành LF, nên checkout Windows, CI và image cho cùng kết quả.
Kiểm tay: `cd ml && python -m src.manifest models/<phiên bản>`. Riêng `b0f0d488` được niêm phong bổ sung ngày
2/12/2026; ghi chú trong manifest nêu lần sửa ngày 29/11 (thêm `hybrid.json`) trước khi có niêm phong.

Dịch vụ chọn phiên bản **một lần khi khởi động**, theo thứ tự:
1. Biến môi trường `MODEL_VERSION`.
2. Trường `current` trong `registry.json`.
3. Các file đặt thẳng trong `models/`: cách bố trí cũ, vẫn đọc được để không gãy các bản checkout cũ.

Phiên bản không tồn tại, thiếu file, lệch niêm phong, hay thư mục và model card ghi hai phiên bản khác nhau thì dịch vụ **không khởi động** và log liệt kê các phiên bản đang có.

`reports/` và `MODEL_CARD.md` luôn là của phiên bản `current`; test đỏ nếu chúng lệch với bản lưu trong kho.

## 3. Triển khai và rollback

Mỗi lần đổi phiên bản phải đổi **cả hai phía**: container `ml` và bộ mô hình, policy, quyết định hybrid trong database. Chỉ đổi một phía thì hệ thống an toàn nhưng chạy bằng luật. `register_model.py` lấy mọi giá trị từ gói đã niêm phong (mã băm dữ liệu là của lúc train, không băm lại file đang có), từ chối gói lệch niêm phong, và chỉ đăng ký quyết định hybrid khi tham số luật hiện tại đúng là tham số lúc chọn cổng TWF.

**Runbook**, chạy ở thư mục gốc repo:

```bash
# 1. Đổi phiên bản dịch vụ ML; phiên bản phải có trong image (ml/models/<phiên bản>/)
MODEL_VERSION=maintai-ml-xxxxxxxx docker compose up -d --wait ml

# 2. Đăng ký nếu chưa có và chuyển mô hình, policy, quyết định hybrid trong database; người duyệt khác người làm
python ml/tools/register_model.py ml/models/maintai-ml-xxxxxxxx --by ml.binh --approved-by admin --reason "rollback: <lý do>" \
  | docker compose exec -T db psql -U postgres -d maintai -v ON_ERROR_STOP=1

# 3. Kiểm tra sau tối đa 30 giây, thời gian cache policy của Server
docker compose exec ml python -c "import urllib.request;print(urllib.request.urlopen('http://localhost:8001/health').read().decode())"
#    và các dự đoán mới có mode = ML với đúng model_version, policy_version, decision_version trong bảng predictions;
#    /api/monitoring/summary trả modelVersion, policyVersion, decisionVersion và số dự đoán theo alert_source trong 24 giờ
```

Muốn giữ phiên bản sau khi khởi động lại máy thì ghi `MODEL_VERSION=` vào `.env`. Lịch sử chuyển giai đoạn nằm ở bảng `model_stage_events`.

**Rollback mã nguồn.** `MODEL_VERSION` chỉ chọn mô hình trong cùng image. Khi lỗi nằm ở mã của dịch vụ ML hay Server,
quay về image cũ. Image được tag theo `IMAGE_TAG` và ghi commit trong nhãn `org.opencontainers.image.revision`;
`/health` của ML trả `code_revision`:

```bash
GIT_SHA=$(git rev-parse HEAD) IMAGE_TAG=$(git rev-parse --short HEAD) docker compose build   # mỗi lần triển khai
IMAGE_TAG=<commit cũ> docker compose up -d --no-build ml api worker                          # rollback image
docker image inspect maintai-ml:<commit> --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'
```

Image cũ chỉ còn nếu chưa bị xóa trên máy chạy; đừng `docker image prune -a` khi chưa chắc không cần quay lại.

**Diễn tập ngày 12/11/2026** trên Docker Compose, với phiên bản thứ hai `maintai-ml-ccfb3226` train bằng seed khác:

| Bước | Kết quả quan sát |
|---|---|
| 0. Ban đầu | ML phục vụ `b0f0d488`; 5 bản ghi gửi thử đều `mode=ML`, policy `2133c0cc` |
| 1. Chỉ đổi container ML sang `ccfb3226` | Cả 5 bản ghi `RULE_FALLBACK`: Server phát hiện lệch phiên bản và chấm bằng luật |
| 2. Chuyển cặp trong database | Sau khi cache hết hạn: `mode=ML`, `ccfb3226` với policy `13d94ee7` |
| 3. Rollback hai phía về `b0f0d488` | Hai lệnh xong trong 7 giây; dự đoán trở lại `mode=ML`, `b0f0d488`, `2133c0cc`; `model_stage_events` ghi đủ 4 lần chuyển |
| 4. Triển khai phiên bản không tồn tại | Container không khởi động, log nêu phiên bản yêu cầu và hai phiên bản có sẵn; Server chấm bằng luật cho tới khi sửa lại |

Thời gian rollback toàn phần vì vậy là khoảng 7 giây thao tác cộng tối đa 30 giây cache policy. Trong khoảng đó hệ thống vẫn chấm bằng luật.

## 4. Pipeline và đưa mô hình mới vào

```bash
cd ml
python -m src.pipeline --reason "dữ liệu tháng 11"            # đóng gói vào kho, chưa đổi phiên bản đang dùng
python -m src.pipeline --reason "dữ liệu tháng 11" --promote  # đóng gói và trỏ registry.json sang phiên bản mới
```

| Bước | Đầu vào | Đầu ra | Dừng khi |
|---|---|---|---|
| 1. `validate_data` | `data/ai4i2020.csv` | `runs/<id>/data_report.json` kèm `dataset_id` | Thiếu cột, UDI trùng, nhãn ngoài 0 và 1, bản ghi vi phạm data contract, dưới 100 ca hỏng, tỉ lệ hỏng ngoài 0,5% đến 20%; file chưa đăng ký trong `data/datasets.json` |
| 2. `train` | Dữ liệu đã kiểm | Ứng viên trong `runs/<id>/candidate/` | Lỗi khi train |
| 3. `evaluate` | Ứng viên | `candidate/reports/evaluation.json` | Lỗi khi đánh giá |
| 4. `gate` | Báo cáo | Kết quả cổng | Recall dưới 0,85 hoặc Precision dưới 0,50 trên test; phiên bản đang dùng giữ nguyên |
| 5. `package` | Ứng viên đã qua cổng | `models/<phiên bản>/` kèm `lineage.json`, đã niêm phong | Lỗi ghi kho; phiên bản cùng tên trong kho lệch niêm phong |

Mỗi lần chạy ghi `runs/<id>/run.json` sau từng bước: lý do, commit, từng bước với thời gian và kết quả, phiên bản,
lỗi kèm traceback. `runs/` không vào Git, nên bước `package` chép nhật ký tới trước nó vào `lineage.json` bên trong
gói: phiên bản nào cũng truy được lần chạy, lý do và dữ liệu đã tạo ra nó.
Pipeline đầy đủ chạy khoảng 17 giây trên máy dev. Đóng gói **không bao giờ ghi đè**: thư mục phiên bản được ghi
vào tên tạm rồi đổi tên một lần, và phiên bản đã có thì giữ nguyên.

**Cùng tên phiên bản, mô hình khác:** `model_version` băm dữ liệu, đặc trưng, tham số và seed. Train lại với
đầu vào không đổi trên máy khác cho cùng tên nhưng điểm lệch tới 0,0055, đo được khi chạy lại `b0f0d488`. Khi đó
pipeline giữ bản đã có trong kho, vì bản đó đã được đánh giá, đăng ký vào database và đang phục vụ; nhật ký ghi
trạng thái `kept_existing`. Commit code và đủ phiên bản thư viện được ghi trong model card để truy vết.

**Quy trình đưa vào:**
1. Chạy workflow **ml-train** trên GitHub Actions và ghi lý do, hoặc chạy pipeline ở máy.
2. Job đỏ nếu một bước dừng; nhật ký `runs/` vẫn được tải lên. Qua hết thì tải gói gồm kho, báo cáo, `MODEL_CARD.md`.
3. Mở PR đưa `ml/models/<phiên bản>/` và `registry.json` vào repo, sinh lại khối đăng ký trong seed bằng
   `python ml/tools/register_model.py ml/models/<phiên bản> --write-seed db/seed/demo_data.sql` (không sửa tay;
   `test_traceability.py` so khối trong seed với đầu ra của lệnh), review theo checklist ML trong mẫu PR.
4. Sau khi merge, triển khai theo runbook ở mục 3.

### 4.1 Dữ liệu có phiên bản

**Sổ đăng ký dataset** (`ml/src/datasets.py`, `ml/data/datasets.json`): mỗi file dữ liệu có `dataset_id` dạng
`<tên>-<8 hex mã băm nguyên byte>`, kèm nguồn, license, số dòng, cột. Thông tin cho người đọc ở
[ml/data/DATASHEET.md](../ml/data/DATASHEET.md). Pipeline chỉ train trên file đã đăng ký; model card, `evaluation.json`,
`MANIFEST.json` và `lineage.json` ghi `dataset_id`. File đã đăng ký không được sửa: `tests/test_datasets.py` đỏ khi
nội dung lệch mã băm; `.gitattributes` đánh dấu `ml/data/*.csv -text` để Git không đổi CRLF/LF.

```bash
cd ml
python -m src.datasets                                    # kiểm mọi dataset đã đăng ký
python -m src.datasets register data/x.csv --name ... --source ... --license ... --description ...
```

**Data contract có phiên bản:** `maintai-contract-<8 hex>` của tên đặc trưng, khoảng hợp lệ và loại máy
(`ml/src/data.py contract_version()`, backend `DataContract.CONTRACT_VERSION`). `/predict` trả giá trị này trong mỗi
kết quả, `/health` cũng vậy. Server thấy khác thì chấm bằng Rule Engine với `error_code = CONTRACT_MISMATCH`, kể cả
khi ML trả UNRELIABLE, vì khi đó hai phía hiểu bản ghi khác nhau. `tests/test_traceability.py` kiểm hai phía cùng
khoảng hợp lệ và cùng giá trị. Thứ tự triển khai khi đổi contract: ML và Server cùng một đợt; trong lúc lệch, hệ thống
chấm bằng luật.

**Xuất dữ liệu vận hành** (G36) để lần train đầu trên dữ liệu thật tái tạo được:

```bash
cd ml
python -m src.extract --from 2026-11-01 --to 2026-12-01 --psql "docker compose exec -T db psql -U postgres -d maintai"
```

Truy vấn chạy dưới vai trò chỉ đọc `maintai_analyst`, lấy bản ghi cảm biến trong khoảng `[từ, tới)` theo giờ Việt
Nam, kèm dự đoán phục vụ và nhãn từ kết quả đóng cảnh báo. File ghi vào `ml/data/operational/<dataset_id>.csv` (không
vào image ML) và đăng ký loại `operational`, ghi cả khoảng thời gian, mã băm truy vấn, commit. Xuất lại cùng khoảng
mà dữ liệu không đổi thì ra cùng `dataset_id`. Nhãn chỉ có ở bản ghi đã gây cảnh báo, nên dataset này chưa dùng
trực tiếp để train hay đo Recall được (xem datasheet). Khi dữ liệu vận hành vượt vài chục MB thì chuyển nội dung sang
DVC, giữ `datasets.json` trong Git.

Simulator và seed lịch sử ghi log `dataset_id` của file đang phát lại (`Ai4iDataset.describe()`).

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

- Chưa có canary: phiên bản mới nhận toàn bộ lưu lượng ngay khi chuyển.
- Model card của `b0f0d488` được train trước khi có B2 nên chưa có commit và danh sách thư viện; phiên bản train từ pipeline sẽ có.
- Pipeline chưa so ứng viên với phiên bản đang dùng; cổng chỉ so với mục tiêu của đề tài.
- Dataset vận hành có nhãn lệch (chỉ ca đã cảnh báo); chưa có quy trình gán nhãn bổ sung để dùng cho train.
