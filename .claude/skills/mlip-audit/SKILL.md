---
name: mlip-audit
description: Đối chiếu hệ thống MaintAI với từng chương của sách "Machine Learning in Production" (Christian Kästner, https://mlip-cmu.github.io/book/) và viết phân tích thiếu sót bằng tiếng Việt — tư tưởng của chương, hiện trạng hệ thống có dẫn chứng file:dòng và số liệu đo được, thiếu sót, chỉ dẫn khắc phục cụ thể. Dùng skill này mỗi khi người dùng muốn tiếp tục phân tích theo sách: "tiếp chương 5", "chương tiếp theo", "phân tích chương N", "so sánh hệ thống với sách MLiP", "audit theo Kästner", hoặc hỏi các thiếu sót đã tìm được (G1, G2, …), kể cả khi họ không nhắc tên sách.
---

# Đối chiếu MaintAI với sách Machine Learning in Production

Người dùng đang đối chiếu MaintAI **từng chương một** với sách của Kästner. Mỗi lượt làm **một chương**, viết bằng tiếng Việt, ngay trong chat (không tạo file tài liệu trừ khi được yêu cầu). Tiến độ (chương nào đã xong) nằm trong `references/chapters.md`; trạng thái thiếu sót trong `references/gap-register.md`.

## Đọc trước khi làm

1. [references/chapters.md](references/chapters.md): 29 chương, URL, chương nào đã xong → xác định chương cần làm.
2. [references/gap-register.md](references/gap-register.md): sổ thiếu sót G1… đã báo cáo. Không báo lại thiếu sót đã có; tham chiếu bằng mã (ví dụ "xem G9"), hoặc ghi "bổ sung cho Gx" nếu có bằng chứng mới.
3. [references/system-map.md](references/system-map.md): kiến trúc, file quan trọng, số liệu nền đã đo. Giúp khỏi khảo sát lại từ đầu, nhưng code có thể đã đổi: **kiểm lại bằng Grep/Read trước khi trích dẫn số dòng**.

## Quy trình cho một chương

1. **Đọc chương.** Gọi agent `web-fetch` (hoặc WebFetch nếu có) với URL của chương. Yêu cầu tóm tắt *trung thành, toàn bộ chương*: tiêu đề mục theo thứ tự, mọi khái niệm kèm định nghĩa theo thuật ngữ của chương, mọi ví dụ và điều nó minh hoạ, các câu hỏi/checklist chương đặt ra cho nhóm, tối đa 4 trích dẫn ngắn nguyên văn, Summary và Further Readings; đánh dấu phần không đọc được; không thêm kiến thức ML chung chung không có trong chương. Nêu rõ bối cảnh hệ thống (bộ phân loại Gradient Boosting trên dữ liệu cảm biến dạng bảng + RAG/LLM sinh checklist bảo trì) để tóm tắt tập trung vào phần liên quan.
2. **Khảo sát song song** những phần hệ thống mà chương đề cập (dùng system-map để biết chỗ cần xem). Yêu cầu gốc của đề bài nằm ở `docs/CHỦ ĐỀ 3.docx` (FR-01…FR-10, tiêu chí chất lượng, bảng rủi ro) và `docs/Thiết-kế-kiến-trúc.pdf` (giả định, tải, kiến trúc); trích docx bằng `python -c` đọc `word/document.xml` qua `zipfile`.
3. **Kiểm chứng mọi khẳng định.** Trước khi viết "không có X" hãy grep để chắc chắn; nếu không tìm thấy thì viết "không tìm thấy trong repo". Lý do: người dùng sẽ hành động theo phân tích này, một khẳng định sai làm mất uy tín toàn bộ báo cáo.
4. **Đo khi đo được.** Khi chương nói về chất lượng model/hệ thống, chạy script thay vì phỏng đoán — ở Chương 2, giả thuyết ban đầu ("chính sách kết hợp ML|luật cho số khác ML") đã sai và số đo cho ra phát hiện đúng hơn. Xem mục "Công cụ đo" bên dưới.
5. **Viết phân tích** theo đúng khung bên dưới.
6. **Cập nhật trạng thái** (để lần sau tiếp tục được):
   - thêm các G mới vào `references/gap-register.md`;
   - đánh dấu chương đã xong trong `references/chapters.md`;
   - nếu phát hiện sự thật hệ thống mới đáng nhớ (số đo, file quan trọng), thêm vào `references/system-map.md`;
   - cập nhật dòng tiến độ trong memory `mlip-book-audit.md` nếu memory có sẵn.

## Khung trình bày (giữ nhất quán giữa các chương)

```
# Chương N: <Tên chương tiếng Anh> (<tên tiếng Việt nếu cần>)

Nguồn: <URL>

## 1. Tư tưởng của chương
- Gạch đầu dòng các ý chính, dùng thuật ngữ của chương; 1–3 trích dẫn ngắn nguyên văn kèm dịch.
- (Nếu cần) bối cảnh MaintAI: ví dụ đề bài bắt buộc ML + LLM nên câu hỏi là "dùng ở đâu, vai trò gì".

## 2. Đối chiếu / bản đồ
- Bảng: khái niệm hoặc tiêu chí của chương → MaintAI → đánh giá (✅ / ⚠️ / ❌ + mã G).
- "Những điểm làm đúng tinh thần chương" — ngắn, có link file.

## 3. Thiếu sót và chỉ dẫn
### G<n>. <Tiêu đề nêu vấn đề> (ưu tiên cao nếu có)
- **Tư tưởng chương:** …
- **Hiện trạng:** dẫn chứng bằng link [file.java:42](path#L42), số liệu đo được (bảng nếu nhiều số).
- **Chỉ dẫn:** các bước đánh số, cụ thể đến mức người khác làm theo được (tên file/bảng/cột/endpoint đề xuất).

## 4. Thứ tự ưu tiên
Danh sách ngắn kèm lý do một vế.

Câu kết: đã cập nhật trạng thái; chương tiếp theo là … (một câu gợi ý vì sao chương đó đáng chú ý với MaintAI).
```

Quy ước:
- **Mã G đánh số liên tục giữa các chương** (chương mới bắt đầu từ G kế tiếp trong gap-register) để sau này gộp thành một danh sách.
- Link file theo dạng markdown đường dẫn tương đối từ gốc repo, có `#L<dòng>`; không bọc tên file trong backtick.
- Tách rõ điều chương nói và suy luận của mình mở rộng từ chương (ví dụ: "đây là suy luận của tôi, chương không bàn trực tiếp").
- AI4I là dữ liệu tổng hợp sinh từ chính các luật vật lý: khi một kết luận dựa vào số đo trên AI4I (ví dụ luật đạt precision 1.0), ghi chú rằng phải đánh giá lại trên dữ liệu thật; điều giữ lại là *phương pháp*.
- Phần chương sau sẽ phân tích sâu thì chỉ nhắc và ghi "chi tiết ở Chương X", tránh viết trước.
- Văn phong: câu đầy đủ, gạch đầu dòng ngắn, bảng cho số liệu; không lặp lại nội dung đã báo ở chương trước.

## Khi người dùng kéo code mới / hỏi "đã sửa được gì"

1. `git fetch` rồi xem `git log HEAD..origin/main`; nếu có thay đổi chưa commit thì sao lưu diff vào scratchpad, `git stash`, `git merge --ff-only`, `git stash pop`, gộp xung đột bằng tay (giữ cả hai phía), rồi `git restore --staged .` để trả về trạng thái chưa stage như cũ. Giữ stash tới khi người dùng xác nhận.
2. Với từng G đang `mở`: grep/đọc code mới theo cột "Hướng xử lý"; chạy `pytest` của ml/ và hai script đo để biết số liệu có đổi không.
3. Báo cáo dạng bảng: Đã sửa / Một phần / Chưa, dẫn chứng file:dòng, phần còn thiếu so với chỉ dẫn; tách riêng **phát hiện mới** (kể cả khi audit cũ nêu sai — đính chính công khai).
4. Cập nhật cột Trạng thái (`đã sửa <ngày>` / `một phần <ngày> — …`) và mục "Bổ sung bằng chứng" trong gap-register; cập nhật system-map.

## Công cụ đo

Python của máy không có scikit-learn; Docker có thể không chạy. Tạo venv tạm trong thư mục scratchpad (không trong repo):

```bash
python -m venv "<scratchpad>/mlenv"
"<scratchpad>/mlenv/Scripts/python" -m pip install -q -r ml/requirements-test.lock   # Windows; Linux/mac: bin/python
```

Script đi kèm (chạy với thư mục làm việc là `ml/`, để `src` import được):

- `scripts/system_policy_eval.py` — đánh giá **chính sách cảnh báo đang chạy** (ML ≥ ngưỡng alert HOẶC luật cốt lõi) so với ML riêng và luật riêng trên val/test; số cảnh báo luật "nâng mức"; độ lệch hiệu chỉnh theo nhóm INSPECT/WATCH.
- `scripts/alert_probe.py` — các phép đo khác đã dùng: chỉ số trên train/val/test (phát hiện đánh giá trên dữ liệu đã huấn luyện), phân rã cảnh báo theo loại hỏng dự đoán, số chữ ký brief khác nhau (khoá cache của worker) trên toàn bộ AI4I.

```bash
# PYTHONIOENCODING: console Windows mặc định không in được tiếng Việt
cd ml && PYTHONIOENCODING=utf-8 "<scratchpad>/mlenv/Scripts/python" ../.claude/skills/mlip-audit/scripts/system_policy_eval.py
cd ml && PYTHONIOENCODING=utf-8 "<scratchpad>/mlenv/Scripts/python" ../.claude/skills/mlip-audit/scripts/alert_probe.py --all
```

Nếu model hoặc policy đã đổi (khác `maintai-ml-b0f0d488` / `maintai-policy-2133c0cc`), chạy lại cả hai script và cập nhật bảng "Số liệu nền" trong system-map trước khi trích dẫn số cũ.

Hai script nạp model qua `src.registry.resolve()` (kho `ml/models/<phiên bản>/` + `registry.json`, có từ 2026-11-12; repo cũ thì đọc `models/` phẳng). Muốn đo một phiên bản khác: đặt biến `MODEL_VERSION=<phiên bản>`. Cài môi trường bằng file khoá `ml/requirements-test.lock` (có cả pytest, ruff) thay vì `requirements.txt`.

Khi chương cần phép đo mới (ví dụ slice, drift giả lập, độ trễ), viết script mới vào `scripts/` cùng kiểu, để chương sau dùng lại.
