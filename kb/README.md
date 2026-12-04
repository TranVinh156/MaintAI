# Knowledge base của Copilot

Sổ tay mà worker truy xuất để soạn hướng dẫn kiểm tra (RAG). Thư mục này là nguồn sự thật: DB chỉ nạp lại nội dung
ở đây, kèm mã băm để biết nội dung trong DB có đúng là bản đã duyệt không. Nội dung lấy từ tài liệu công khai được
phép dùng lại (TC 9-524 của Lục quân Hoa Kỳ, OSHA); nguồn, giấy phép và giới hạn ở [SOURCES.md](SOURCES.md).

```
kb/
├── manuals/<MÃ>-<phiên bản>.md   một tài liệu, ví dụ MAN-CNC-1.0.md
├── kb.json                       phiên bản KB nào gồm tài liệu nào, ngưỡng bằng chứng, seed nào nạp
├── eval/retrieval.json           bộ ca đánh giá truy xuất (KbRetrievalEvalTest, chạy trên CI)
├── eval/results/                 Recall@k và từng ca, do test sinh ra (commit cùng thay đổi KB/Retrieval/bộ ca)
├── SOURCES.md                    nguồn gốc, giấy phép, cách dịch từng tài liệu
└── tools/kb_build.py             tính mã băm, đặt tên phiên bản, sinh khối SQL cho seed
```

## Định dạng sổ tay

```
# MAN-CNC 1.0 | Sổ tay bảo trì máy CNC

Tài liệu mẫu: có
Loại máy: tất cả                     (hoặc L, M)

## S4.2 | Mục 4.2 · Kiểm tra độ mòn dụng cụ

Trang: 18
An toàn: có                          (chỉ với đoạn an toàn: được chèn nguyên văn vào mọi brief)

Nội dung đoạn. Nhiều đoạn văn thì cách nhau bằng dòng trống.

Ý chính:
- Một ý ngắn.
```

Mỗi mục `##` là một đoạn (chunk) mà worker truy xuất và LLM trích dẫn.

## Phiên bản

- **Tài liệu:** mã băm nội dung (`kb_documents.content_sha256`) tính từ tiêu đề, loại máy, từng đoạn và ý chính.
  Định nghĩa nằm ở hàm SQL `fn_kb_document_canonical` (migration V012); `kb_build.py` tính giống hệt từ file `.md`,
  và `qa/db/test_kb_versions.py` kiểm hai bên từng byte.
- **Phiên bản KB:** tên là `kb-<8 hex>` của ngưỡng bằng chứng và danh sách tài liệu kèm mã băm. Cùng tên là cùng nội
  dung, ở mọi môi trường. Hiện dùng một phiên bản cho mọi môi trường (`chinh` trong `kb.json`: `MAN-MILLING 1.0`,
  `MAN-COOLANT 1.0`, `MAN-SAFETY 2.0`), seed trong `db/seed/demo_data.sql`. Các KB mẫu cũ (`kb-demo-1`,
  `kb-a883a552`, `kb-c863a989`) chỉ còn ở trạng thái archived trên DB đã chạy trước đây.
- **Khóa:** phiên bản KB đã rời trạng thái `building` thì không thêm, bớt, sửa tài liệu, đoạn, ý chính hay ngưỡng
  (lỗi `MA405`). Chỉ kích hoạt được phiên bản có tên đúng mã băm và mọi tài liệu khớp mã băm (lỗi `MA423`).
- **Worker:** trước mỗi lần soạn brief gọi `fn_kb_version_problems`; lệch thì không dùng cache, không gọi LLM, hiển
  thị checklist chuẩn và ghi log lý do.

## Sửa hay thêm sổ tay

1. Không sửa file của một tài liệu đã nạp vào KB nào: tạo phiên bản tài liệu mới, ví dụ `MAN-CNC-1.1.md` với dòng
   đầu `# MAN-CNC 1.1 | ...`. Seed dừng với thông báo rõ ràng nếu DB đã có `MAN-CNC@1.0` với nội dung khác.
2. Sửa `kb.json`: trỏ phiên bản KB sang tài liệu mới hoặc đổi `evidence_threshold`.
3. `python kb/tools/kb_build.py` để xem tên phiên bản mới, rồi `python kb/tools/kb_build.py --write-seeds` để sinh
   lại khối trong file seed khai báo ở `kb.json` (hiện là `db/seed/demo_data.sql`). Không sửa tay khối đó.
4. Đổi KB làm đổi khóa cache của brief: nội dung cũ không được phục vụ lại, brief mới được soạn trên KB mới.

Đổi ngưỡng bằng SQL trên một DB đang chạy (không qua seed): tạo phiên bản mới với tên
`fn_kb_version_name(ngưỡng, ARRAY[id tài liệu])`, trạng thái `building`, gắn tài liệu, rồi kích hoạt và lưu trữ phiên
bản cũ trong cùng transaction.

## Đánh giá truy xuất

`KbRetrievalEvalTest` (backend, chạy trên CI) đọc sổ tay ở đây và chạy đúng `Retrieval` của worker, với các ca trong
`eval/retrieval.json`, cho mọi phiên bản trong `kb.json`. Bộ ca có ba nhóm:

- **`viet-tay` và `canh-bao-thuc`:** truy vấn như worker dựng, từ loại hỏng và yếu tố rủi ro. `canh-bao-thuc` gồm mọi
  tổ hợp có trong cảnh báo thật, kèm số cảnh báo. Đoạn đúng lấy từ `relevant_by_failure_type`.
  - Ca dương phải có đoạn đúng trong top-5, và độ phủ đoạn đầu không dưới ngưỡng bằng chứng. Nếu không, worker sẽ báo
    thiếu bằng chứng.
  - Ca âm (câu KB không trả lời được) phải có đoạn đầu dưới ngưỡng, trừ ca ghi rõ là giới hạn đã biết.
- **`cau-hoi`:** câu hỏi tự nhiên của kỹ thuật viên, mỗi câu tự ghi đoạn đúng. Nhóm này dành cho bộ câu hỏi đánh giá
  chung: thêm câu mới vào đây mà không phải sửa test.

Test tính Recall@1/3/5, Hit@1/5, MRR, tỉ lệ đủ bằng chứng và tỉ lệ ca âm bị chặn. Recall@5 có KTC 95% bootstrap, đặt
cạnh mốc xếp hạng ngẫu nhiên. Mỗi nhóm có mức sàn ở `floors`, chỉ nâng, không hạ.

Kết quả ghi vào `eval/results/retrieval-<phiên bản>.{md,json}`. File không có dấu thời gian, nên chỉ đổi khi sổ tay,
`kb.json`, `Retrieval` hay bộ ca đổi; commit file cùng thay đổi đó. Cách đọc kết quả và giới hạn ở
[docs/kiem-thu.md §5.2](../docs/kiem-thu.md).

**Quy tắc gán nhãn:**
- Viết nhãn theo nội dung sổ tay trước khi chạy test, không sửa nhãn theo kết quả.
- Đoạn an toàn không bao giờ là nhãn, vì nó không tham gia truy xuất (test báo lỗi nếu gặp).

Đổi sổ tay, `kb.json` hay `Retrieval` thì chạy lại test này trước khi sinh seed. Ngưỡng của phiên bản hiện tại được
hiệu chỉnh trên các ca truy vấn worker; cách chọn ghi ở `threshold_note` trong `kb.json`. `eval_metrics` trong DB vẫn
để trống (`retrieval_eval: null`): kết quả nằm ở `eval/results/`, không chép tay vào seed.

**Giới hạn:** đo độ phủ thuật ngữ không tách hẳn được câu hỏi liên quan và không liên quan trên KB nhỏ này. Một ca âm
(van khí nén) vượt ngưỡng vì sổ tay có nhắc khí nén và nguồn điện. Muốn tách tốt hơn cần truy xuất theo nghĩa
(embedding) hoặc thêm nhiều tài liệu.
