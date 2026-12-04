# Datasheet: dữ liệu của MaintAI ML

Theo mẫu *Datasheets for Datasets* (Gebru và cộng sự). Danh sách máy đọc được, kèm mã băm, ở
[datasets.json](datasets.json); kiểm bằng `python -m src.datasets` trong thư mục `ml/`.

| dataset_id | Loại | Dùng cho |
|---|---|---|
| `ai4i2020-dc6630cd` | reference | Train, validation, test của mọi phiên bản mô hình; simulator và seed lịch sử phát lại các dòng của file này |

## ai4i2020-dc6630cd

**Động cơ.** AI4I 2020 Predictive Maintenance Dataset do S. Matzka (HTW Berlin) công bố năm 2020 trên UCI
Machine Learning Repository, dataset 601, DOI 10.24432/C5HS5C, license CC BY 4.0. Đây là dữ liệu **mô phỏng**:
tác giả tạo ra vì dữ liệu bảo trì thật khó có và khó công bố.

**Thành phần.** 10.000 dòng, mỗi dòng một thời điểm của một máy phay, 14 cột:

| Nhóm | Cột | Ghi chú |
|---|---|---|
| Định danh | `UDI`, `Product ID` | Cấm dùng làm đặc trưng |
| Đặc trưng | `Type` (L 6.000, M 2.997, H 1.003), nhiệt độ không khí 295,3 đến 304,5 K, nhiệt độ quá trình 305,7 đến 313,8 K, tốc độ quay 1.168 đến 2.886 rpm, mô-men 3,8 đến 76,6 Nm, độ mòn dao 0 đến 253 phút | Không có ô trống |
| Nhãn | `Machine failure` (339 dòng, 3,39%) và 5 loại: TWF 46, HDF 115, PWF 95, OSF 98, RNF 19 | Cấm dùng làm đặc trưng |

**Cách tạo dữ liệu**, theo mô tả của tác giả: nhiệt độ là bước ngẫu nhiên đã chuẩn hóa, nhiệt độ quá trình bằng
nhiệt độ không khí cộng khoảng 10 K; tốc độ quay tính từ công suất danh định cộng nhiễu; mô-men phân phối chuẩn
quanh 40 Nm; máy loại H, M, L cộng 5, 3, 2 phút mòn dao mỗi lần dùng. Các loại hỏng sinh ra từ luật vật lý: mòn dao
trong khoảng 200 đến 240 phút (TWF), chênh nhiệt dưới 8,6 K khi tốc độ dưới 1.380 rpm (HDF), công suất ngoài
3.500 đến 9.000 W (PWF), tích mòn dao và mô-men vượt 11.000, 12.000, 13.000 minNm theo loại máy (OSF), và hỏng
ngẫu nhiên (RNF). `ml/src/config.py` `RULES` dùng đúng các ngưỡng này cho Rule Engine.

**Điểm bất thường đã biết** (đo trên file, không sửa file):
- 18 trong 19 dòng RNF có `Machine failure = 0`; MaintAI loại RNF khỏi phạm vi dự đoán.
- 9 dòng `Machine failure = 1` không có loại hỏng nào.
- 24 dòng có từ hai loại hỏng trở lên.
- Không có trục thời gian thật: các dòng độc lập, không theo từng máy, nên không học được xu hướng theo thời gian.

**Cách dùng trong MaintAI.** Chia train, validation, test 60/20/20, phân tầng theo `Machine failure`, seed 42
(`ml/src/config.py`). Ngưỡng chọn trên validation, test chỉ để báo cáo. Data contract của dịch vụ là khoảng hợp lệ
bao trọn miền của file này (`VALID_RANGES`), định danh `maintai-contract-…` (`ml/src/data.py` `contract_version()`).

**Giới hạn khi dùng.**
- Kết quả trên AI4I không chứng minh mô hình chạy tốt trên máy thật; cần dữ liệu vận hành và giám sát drift.
- Simulator và seed lịch sử phát lại chính các dòng này, kể cả dòng của tập test. Số liệu đo trên bản demo vì vậy
  không độc lập với tập train, chỉ dùng để kiểm hệ thống chạy đúng, không dùng để đánh giá mô hình.

**Phân phối và bảo trì.** File được chép nguyên vào repo và đánh dấu `-text` trong `.gitattributes` để Git không đổi
CRLF; mã băm là của nguyên byte. Không sửa file đã đăng ký: dữ liệu mới là dataset mới, đăng ký bằng
`python -m src.datasets register` qua pull request và thêm một mục vào trang này.

## Dữ liệu vận hành

Dữ liệu xuất từ hệ thống đang chạy (`python -m src.extract`, xem `docs/trien-khai-ml.md` mục 4) được đăng ký với
loại `operational`. Nhãn của loại này lấy từ kết quả đóng cảnh báo (`v_feedback_labels`), nên **chỉ có ở những bản
ghi mà hệ thống đã cảnh báo**: không dùng trực tiếp để train hay đánh giá Recall, vì các ca hỏng bị bỏ sót không có
nhãn. Mỗi dataset vận hành phải thêm một mục ở đây: khoảng thời gian, máy, số nhãn, vấn đề đã biết.
