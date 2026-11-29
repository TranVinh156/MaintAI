# Kịch bản demo MaintAI

Một vòng nghiệp vụ trọn vẹn trên hệ thống thật, khoảng **4 phút** ở tốc độ chuẩn (khoảng 5 phút 30 giây với `DEMO_SPEED=1.4` khi vừa chạy vừa thuyết minh): máy phát sinh bất thường → trưởng ca xem và giao việc → kỹ thuật viên nhận việc trên điện thoại, đọc hướng dẫn do AI soạn, hoàn tất → cảnh báo tự đóng.

Toàn bộ thao tác do Playwright thực hiện trên giao diện thật ([maintai.demo.ts](maintai.demo.ts)). Mỗi nút trước khi bấm đều được **khoanh khung đỏ**, camera **zoom vào**, con trỏ lướt tới rồi mới bấm. Vùng màn hình đang được giải thích thì được khoanh và **làm tối phần còn lại**. Phụ đề ở mép trên cho biết đang ở cảnh nào.

| Cửa sổ | Vai trò | Thiết bị giả lập |
|---|---|---|
| Trái | Trưởng ca Khu A, `truongca.a` (Lê Văn Cường) | Máy tính 1440×810 |
| Phải | KTV Khu A, Phan Thanh Bình, `0900000005` | Điện thoại Pixel 7 |

**Bốn thông điệp cần người xem nhớ:**

1. **Phát hiện sớm.** Mô hình AI chấm rủi ro từng bản ghi cảm biến, có luật kỹ thuật kiểm tra chéo. Cảnh báo hiện ngay, không cần tải lại trang.
2. **Giao đúng người.** Giao theo khu hoặc đích danh. Hệ thống chặn người thiếu chứng chỉ an toàn.
3. **Hướng dẫn có kiểm chứng.** AI soạn các bước dựa trên sổ tay và có trích dẫn. Quy định an toàn luôn được chép nguyên văn, AI không được viết lại.
4. **Khép vòng.** Kết quả kiểm tra, checklist và phản hồi về hướng dẫn được lưu vào lịch sử máy.

---

## 1. Chuẩn bị (trước buổi demo 30 phút)

### Chọn stack

| | Phương án A: LLM thật (khuyến nghị khi trình bày) | Phương án B: dự phòng, chạy ổn định |
|---|---|---|
| Stack | Stack dev, `docker compose up -d`, cổng 8080 | Stack E2E, LLM offline tất định, cổng 8090 |
| Nội dung AI | Do Ollama `qwen3.5:9b` soạn trên GPU | Sinh tất định từ đoạn sổ tay truy xuất được |
| Rủi ro | Model nguội thì soạn chậm; kịch bản tự chờ tối đa 5 phút | Gần như không có |
| Lệnh dựng | `docker compose up -d` | `E2E_KEEP=1 bash qa/e2e/run.sh system` (chạy bộ test system khoảng 2–3 phút rồi giữ stack lại), sau đó đặt `QA_API_BASE_URL=http://localhost:8090` khi chạy demo |

Phương án A yêu cầu `.env` có `APP_ENV=dev`, `OTP_DEV_CODE=123456` và `COPILOT_ENABLED=true` (mặc định trong `.env.example`), cùng `COMPOSE_PROFILES=llm` để bật Ollama.

### Danh sách kiểm tra

- [ ] `curl http://localhost:8080/api/health` trả 200 (phương án B dùng cổng 8090).
- [ ] Phương án A: làm nóng model. Chạy tập dượt một lần (lệnh bên dưới) để Ollama nạp model vào GPU. Lần đầu nạp chậm do CUDA JIT.
- [ ] Tập dượt nhanh: `DEMO_SPEED=0.4 npm run demo:video`, khoảng 2 phút. Lần tập này đóng cảnh báo của nó khi chạy xong, nên không làm bẩn lần chạy thật.
- [ ] Màn hình 1920×1080, Windows scale 100%. Nếu scale 125% trở lên, xem mục [Xử lý sự cố](#5-xử-lý-sự-cố).
- [ ] Tắt thông báo Windows (Focus assist) và đóng các cửa sổ che màn hình.
- [ ] Nếu cần quay video: mở OBS hoặc Xbox Game Bar (`Win+Alt+R`), quay toàn màn hình. Kịch bản cũng tự xuất video riêng cho từng vai trò (mục 4).

---

## 2. Chạy

Chạy từ thư mục `qa/e2e` (lần đầu: `npm ci && npx playwright install chromium`).

```bash
# Git Bash
cd qa/e2e
npm run demo                                   # hai cửa sổ cạnh nhau: trình chiếu trực tiếp hoặc quay OBS
npm run demo:video                             # không mở cửa sổ, chỉ xuất video
DEMO_SPEED=1.4 npm run demo                    # chậm hơn, khi vừa chạy vừa thuyết minh
DEMO_SNAPSHOTS=1 npm run demo:video            # thêm ảnh chụp từng bước (dùng cho slide/báo cáo)
QA_API_BASE_URL=http://localhost:8090 npm run demo   # chạy trên stack E2E (phương án B)
```

```powershell
# PowerShell
cd qa/e2e
$env:DEMO_SPEED = "1.4"; npm run demo
Remove-Item Env:DEMO_SPEED
```

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DEMO_SPEED` | `1` | Hệ số cho mọi khoảng dừng: `0.4` để tập nhanh, `1.4` để thuyết minh chậm |
| `DEMO_TECH` | `binh` | KTV thao tác trên điện thoại, là khoá trong `TECH` của [support/env.ts](../support/env.ts). Khu của KTV quyết định khu của cảnh báo |
| `QA_SUP_USER` | `truongca.a` | Trưởng ca. Phải cùng khu với KTV (`truongca.b` cho Khu B…) |
| `QA_API_BASE_URL` | `http://localhost:8080` | Địa chỉ nginx của stack |
| `DEMO_SNAPSHOTS` | tắt | `1`: lưu ảnh ở thời điểm zoom sâu nhất của mỗi thao tác |
| `DEMO_VIDEO` | bật | `0`: không ghi video |
| `DEMO_DESKTOP` | `1440x810` | Khung nhìn của cửa sổ trưởng ca (video luôn rộng 1920 px) |
| `DEMO_PHONE_X` | rộng khung trưởng ca + 24 | Toạ độ x của cửa sổ điện thoại |
| `DEMO_BRIEF_TIMEOUT_S` | `300` | Thời gian chờ tối đa để AI soạn xong hướng dẫn |
| `DEMO_END_HOLD_S` | `6` | Thời gian giữ thẻ kết thúc trước khi đóng cửa sổ |

---

## 3. Kịch bản từng cảnh

Cột *Mốc* là thời điểm cảnh bắt đầu trong video ở `DEMO_SPEED=1`, đo trên stack E2E. Khi chạy, mốc thật được in ra terminal (`[demo] 02:38  Cảnh 9 · …`), và với LLM thật thì cảnh 9 có thể dài hơn. Cột *Khoanh/zoom* liệt kê những gì hiện trên màn hình. Cột *Lời dẫn* là gợi ý cho người thuyết trình nói thêm, ngoài phụ đề đã hiện sẵn trong video.

| # | Mốc | Cửa sổ | Khoanh/zoom (theo thứ tự) | Lời dẫn gợi ý |
|---|---|---|---|---|
| 0 | 00:00 | Cả hai | Thẻ tiêu đề MaintAI | "MaintAI giúp xưởng CNC phát hiện sớm nguy cơ hỏng máy và đưa đúng hướng dẫn tới đúng kỹ thuật viên. Chúng tôi sẽ đi qua một ca xử lý sự cố thật từ đầu đến cuối." |
| 1 | 00:05 | Trưởng ca | Ô *Tên đăng nhập* → ô *Mật khẩu* → nút **Đăng nhập** | "Trưởng ca Khu A đăng nhập. Mỗi vai trò có không gian làm việc riêng: trưởng ca theo dõi toàn xưởng và giao việc, còn KTV chỉ thấy việc của khu mình và việc được giao đích danh." |
| 2 | 00:18 | Trưởng ca | Sơ đồ thiết bị (làm tối nền) → *Tình trạng máy* → *Ca hiện tại* → *Cảnh báo cần chú ý* → bộ lọc **Chọn khu** → **Khu A** | "Màn tổng quan gom mọi thứ trưởng ca cần vào một chỗ: mặt bằng xưởng theo luồng chữ U, mỗi ô là một máy và màu thể hiện trạng thái; ai đang trực khu nào; cảnh báo mới nhất. Lọc Khu A để xem chi tiết từng dãy máy." |
| 3 | 00:41 | Điện thoại | Tab **Kỹ thuật viên** → ô *Số điện thoại* → **Nhận mã OTP** → ô *Mã xác thực* → **Xác nhận và đăng nhập** | "KTV ở xưởng dùng điện thoại, đăng nhập bằng số điện thoại và OTP nên không phải nhớ mật khẩu. Để chống dò mã, mỗi số chỉ được xin OTP lại sau 30 giây." |
| 4 | 00:57 | Trưởng ca | Zoom vào ô máy (đang xanh) → **cảm biến gửi bản ghi bất thường** → ô chuyển đỏ | "Cảm biến của máy này gửi một bản ghi: nhiệt độ quá trình chỉ cao hơn môi trường 7 K và tốc độ quay thấp. Đây là dấu hiệu tản nhiệt kém (HDF). Mô hình AI chấm điểm rủi ro, luật kỹ thuật kiểm tra chéo kết quả, và cảnh báo hiện ngay trên màn hình qua kết nối thời gian thực, không cần tải lại trang." |
| 5 | 01:07 | Trưởng ca | Bấm **ô máy** → *Kết quả dự đoán* → *Thông số cảm biến* → **Mở cảnh báo** → *Điểm rủi ro* → *Yếu tố ảnh hưởng* | "Trưởng ca không phải tin AI một cách mù quáng. Màn chi tiết cho thấy điểm rủi ro, loại hỏng được gợi ý và các yếu tố ảnh hưởng: dữ liệu nào khiến mô hình cảnh báo." |
| 6 | 01:33 | Trưởng ca | **Xem checklist gợi ý** → thẻ *Checklist kiểm tra* → ô *Yêu cầu bổ sung* (gõ) → ưu tiên **Khẩn** → *Cách giao việc* → **Xác nhận checklist** → hộp thoại → **Giao việc cho Khu A** → toast | "Hệ thống gợi ý checklist chuẩn theo loại hỏng. Trưởng ca có thể bổ sung yêu cầu riêng và chọn mức ưu tiên, rồi giao cho cả khu hoặc cho đích danh một người. Nếu người được giao thiếu chứng chỉ an toàn bắt buộc, hệ thống chặn ngay ở tầng cơ sở dữ liệu." |
| 7 | 02:13 | Điện thoại | Thẻ việc mới (vừa xuất hiện) → bấm vào thẻ → *Thông tin công việc* → **Tiếp nhận** | "Ngay lúc trưởng ca bấm giao, việc đã hiện trên điện thoại của mọi KTV Khu A. KTV phải bấm Tiếp nhận thì mới thấy checklist, để luôn biết ai đang chịu trách nhiệm." |
| 8 | 02:27 | Trưởng ca | Menu **Cảnh báo** → ô tìm kiếm (gõ mã cảnh báo) → dòng cảnh báo *Đang xử lý* | "Phía trưởng ca, trạng thái tự chuyển sang Đang xử lý. Không cần gọi điện hỏi ai đang làm." |
| 9 | 02:38 | Điện thoại | Tab **Hướng dẫn bảo trì** → khối *An toàn · LOTO* (nhãn *Nguyên văn sổ tay*) → bước có nhãn *AI soạn* → **Mục x** (mở sổ tay) → đoạn trích gốc → **Đóng** → **Phù hợp** → **Ghi nhận phản hồi** | "Trong lúc trưởng ca giao việc, worker đã tìm các đoạn sổ tay liên quan (RAG), cho LLM soạn hướng dẫn rồi qua bộ kiểm tra Guard. Quy định an toàn như khoá nguồn LOTO và đồ bảo hộ luôn đứng đầu và được chép nguyên văn. Những bước do AI viết đều gắn nhãn *AI soạn* và có nút mở đúng mục sổ tay để đối chiếu. KTV đánh giá mức độ phù hợp, và phản hồi này giúp cải thiện hướng dẫn về sau." |
| 10 | 03:12 | Điện thoại | Tab **Checklist** → tích từng mục (gồm yêu cầu bổ sung của trưởng ca) → ô *Kết quả kiểm tra thực tế* (gõ) → **Hoàn tất kiểm tra** → **Lưu kết quả và đóng cảnh báo** | "KTV tích từng mục đã làm, kể cả yêu cầu bổ sung của trưởng ca, rồi ghi kết quả thực tế. Chưa tích đủ hoặc chưa ghi kết quả thì không hoàn tất được." |
| 11 | 03:45 | Trưởng ca | Dòng cảnh báo *Đã đóng* → menu **Lịch sử cảnh báo** → tìm theo mã máy → dòng *Đã ghi nhận kết quả* → thẻ kết thúc | "Cảnh báo tự đóng trên mọi màn hình. Mọi bước, từ phát hiện, giao việc, tiếp nhận, hướng dẫn, phản hồi đến kết quả, đều được lưu vào lịch sử máy để truy vết và làm dữ liệu cải thiện mô hình." |

**Nếu AI chưa soạn xong ở cảnh 9:** phụ đề hiện "AI đang soạn hướng dẫn…" và kịch bản chờ, tối đa `DEMO_BRIEF_TIMEOUT_S`. Trong lúc chờ, người thuyết trình có thể giải thích luồng Outbox → Worker → RAG → LLM → Guard.

**Nếu LLM lỗi hoặc Copilot bị tắt:** hệ thống tự trả về checklist chuẩn (fallback). Kịch bản nhận ra trường hợp này, bỏ qua phần *AI soạn* và hiện phụ đề giải thích. Đây cũng là một điểm đáng nói: AI hỏng thì KTV vẫn có hướng dẫn an toàn.

### Câu hỏi hay gặp sau demo

| Câu hỏi | Trả lời ngắn |
|---|---|
| AI dự đoán sai thì sao? | Luật kỹ thuật kiểm tra chéo kết quả của mô hình (doer-checker). KTV có nút *Đánh dấu cảnh báo sai*, nhãn đó được lưu lại làm dữ liệu cải thiện mô hình. |
| LLM bịa nội dung nguy hiểm thì sao? | Khối an toàn không đi qua LLM mà được chép nguyên văn từ sổ tay. Guard kiểm tra đầu ra của LLM, bước nào AI viết thì gắn nhãn và kèm trích dẫn để KTV đối chiếu. |
| Mất mạng hoặc LLM chậm? | Hướng dẫn được soạn bất đồng bộ qua Outbox, không chặn việc giao và nhận việc. LLM lỗi thì hệ thống dùng checklist chuẩn. |
| Vì sao không cần tải lại trang? | Server đẩy sự kiện tới trình duyệt qua SSE: cảnh báo mới, việc mới, đổi trạng thái. |

---

## 4. Đầu ra

Mỗi lần chạy tạo một thư mục `qa/e2e/demo-output/<thời điểm>/` (đã có trong .gitignore):

| File | Nội dung |
|---|---|
| `truong-ca.webm` | Video cửa sổ trưởng ca, 1440×810 (16:9), phủ kín khung hình |
| `ky-thuat-vien.webm` | Video cửa sổ điện thoại, 412×838, phủ kín khung hình |
| `anh/*.png` | Ảnh từng bước khi bật `DEMO_SNAPSHOTS=1`, đánh số theo thứ tự. Ảnh nét hơn video: trưởng ca 1920×1080, điện thoại khoảng 1080×2200 |
| `trace-*.zip` | Chỉ có khi kịch bản dừng giữa chừng. Xem bằng `npx playwright show-trace <file>` |

Playwright ghi video đúng bằng khung nhìn của trang, không theo độ phân giải màn hình, nên kích thước video bằng kích thước khung nhìn. Nếu đặt khung video lớn hơn khung nhìn, phần thừa sẽ bị tô xám.

Hai video bắt đầu gần như cùng lúc. Có thể ghép cạnh nhau rồi phóng lên Full HD thành một file MP4 bằng ffmpeg bản đầy đủ (bản kèm Playwright không có bộ mã hoá H.264):

```bash
ffmpeg -i truong-ca.webm -i ky-thuat-vien.webm \
  -filter_complex "[1:v]scale=-2:810[p];[0:v][p]hstack=inputs=2,scale=-2:1080:flags=lanczos" \
  -c:v libx264 -crf 18 -pix_fmt yuv420p maintai-demo.mp4
```

Video Playwright được ghi từ ảnh chụp màn hình nên chất lượng thấp hơn quay bằng OBS. Khi cần video đẹp, đúng Full HD để trình chiếu, chạy `npm run demo` rồi quay toàn màn hình bằng OBS.

---

## 5. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Stack MaintAI chưa sẵn sàng ở …` | Stack chưa chạy hoặc chưa healthy: `docker compose up -d`, đợi `/api/health` trả 200. |
| Đứng 30 giây ở cảnh 3 | Số KTV vừa xin OTP (chẳng hạn vì vừa chạy tập dượt). Kịch bản tự chờ hết thời gian chặn. Muốn tránh thì đợi 30 giây giữa hai lần chạy. |
| `không còn máy trống cảnh báo` | Mọi máy của khu đều đang có cảnh báo mở. Đóng bớt cảnh báo trên giao diện, hoặc dựng lại stack sạch (`docker compose down -v && docker compose up -d`). |
| Cảnh 9 chờ lâu hoặc không thấy nhãn *AI soạn* | Model chưa được làm nóng, hoặc `COPILOT_ENABLED=false`. Xem log: `docker compose logs worker --tail 50`. |
| Hai cửa sổ chồng lên nhau | Windows đang scale 125% trở lên nên màn hình hẹp hơn 1920 điểm. Thu nhỏ khung trưởng ca và dời điện thoại, ví dụ với scale 125% (màn hình còn 1536 điểm): `DEMO_DESKTOP=1080x608 DEMO_PHONE_X=1100 npm run demo`. Dưới khoảng 1280 điểm, ô máy trên mặt bằng sẽ thấp và có thể mất mã máy. |
| Kịch bản dừng giữa chừng | Cảnh báo đang làm dở được tự đóng, chạy lại được ngay. Xem nguyên nhân trong `trace-*.zip`. |

---

## 6. Sửa hoặc thêm cảnh

Hiệu ứng nằm trong [director.ts](director.ts). Mỗi vai trò có một `Director` (`desk` cho trưởng ca, `phone` cho KTV) với các thao tác:

```ts
await desk.caption('Cảnh 12 · Báo cáo', 'Lời dẫn hiện ở mép trên.');            // phụ đề; (null, null) để ẩn
await desk.spotlight(locator, 'Chú thích cạnh khung');                        // khoanh + làm tối nền + zoom, không bấm
await desk.click(locator, { note: 'Bấm nút này' });                           // khoanh + zoom + con trỏ + bấm thật
await desk.type(locator, 'nội dung');                                         // khoanh + zoom + gõ từng ký tự
await phone.check(checkbox);                                                  // tích checkbox, nhịp nhanh
await desk.click(dropdown, { zoom: false });                                  // dropdown/popover: không zoom
await desk.spotlight(a, 'A', { keepZoom: true }); await desk.spotlight(b, 'B'); // lia camera thẳng từ A sang B
await desk.card('Tiêu đề', 'Phụ đề', 3000);                                   // thẻ toàn màn hình
```

Camera zoom bằng cách co giãn `<body>`. Khi đang zoom, Radix Select và các popover định vị theo toạ độ màn hình sẽ bị lệch, nên với các phần tử đó luôn truyền `{ zoom: false }`.
