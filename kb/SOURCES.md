# Nguồn của knowledge base

KB đang dùng (`kb-8c32b1b1`, khai báo `chinh` trong [kb.json](kb.json)) chỉ lấy từ tài liệu được phép dùng lại. Mỗi
đoạn ghi trang hoặc điều khoản gốc ở dòng `Trang:` (giao diện hiển thị là "Trang …").

| Tài liệu KB | Nguồn gốc | Vì sao được dùng lại | Phần đã dùng |
|---|---|---|---|
| `MAN-MILLING 1.0` | TC 9-524 *Fundamentals of Machine Tools*, Headquarters, Department of the Army, 29/10/1996 | Trang bìa ghi nguyên văn: "DISTRIBUTION RESTRICTION: Approved for public release; distribution is unlimited." | Ch. 1: General Shop Safety (tr. 1-12), Electrical Safety và Safety Rules for Machine Tools (tr. 1-13). Ch. 8: Safety Rules for Milling Machines (tr. 8-2, 8-3), Care and Maintenance of Milling Cutters (tr. 8-8), General Milling Operations: Setup (tr. 8-18), Speeds for Milling Cutters (tr. 8-19), Feeds for Milling và rung (tr. 8-20), Cutting Oils (tr. 8-21) |
| `MAN-COOLANT 1.0` | OSHA, *Metalworking Fluids: Safety and Health Best Practices Manual*, U.S. Department of Labor, https://www.osha.gov/metalworking-fluids/manual | Tài liệu của cơ quan liên bang Hoa Kỳ (17 U.S.C. §105), trang không có thông báo bản quyền. Hình 1 đến 4 của sổ tay là của bên thứ ba và **không** được dùng | Mục B (công dụng, dấu hiệu dung dịch hỏng, mức bể), mục H (nồng độ, dầu lẫn, lọc, nước pha, vệ sinh và thay dung dịch), phụ lục 7 (danh mục theo dõi) |
| `MAN-SAFETY 2.0` | 29 CFR 1910.147 *The control of hazardous energy (lockout/tagout)*, 1910.133 *Eye and face protection* (https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147); TC 9-524 tr. 1-12, 1-13 | Văn bản quy phạm liên bang Hoa Kỳ, không có bản quyền; TC 9-524 như trên | 1910.147(d) trình tự khóa, treo thẻ; 1910.147(e) gỡ khóa; PPE theo TC 9-524 và 1910.133(a)(1) |

## Cách lấy và dịch

- TC 9-524 chỉ có bản quét không lớp chữ (bản trên archive.org và machinetoolhelp.com, EverySpec có liệt kê). Ngày
  2/12/2026 đã OCR trang bìa, chương 1 và chương 8 bằng `ocrmypdf` trong container không mạng, rồi đối chiếu từng
  đoạn dùng với ảnh quét của trang 1-12, 1-13, 8-2, 8-3, 8-8, 8-18 đến 8-21. Việc đối chiếu đã sửa hai số trang mà
  OCR đặt sai (đoạn rung ở tr. 8-20; quy tắc không đổi tốc độ khi máy chạy ở tr. 8-18). Số trang là số in trên trang.
- Văn bản OSHA đọc trực tiếp từ osha.gov ngày 2/12/2026.
- Nội dung là bản **dịch sát nghĩa, có rút gọn** sang tiếng Việt do nhóm thực hiện, không phải bản dịch chính thức.
  Không thêm thông tin ngoài nguồn, trừ quy đổi đơn vị "6 feet (khoảng 1,8 m)". Với 1910.147 và sổ tay dung dịch, một
  số câu dịch từ đoạn trích của điều khoản; trước khi dùng ở xưởng nên đối chiếu lại nguyên văn tại địa chỉ trên.

## Giới hạn

- TC 9-524 viết cho máy phay vạn năng năm 1996, không riêng cho máy CNC; không có thông số giới hạn của một model máy cụ
  thể. Hướng dẫn vì vậy dừng ở "kiểm tra gì, xử lý theo hướng nào"; con số cụ thể vẫn phải lấy từ sổ tay của nhà sản
  xuất máy.
- OSHA là quy định của Hoa Kỳ. Ở Việt Nam, yêu cầu pháp lý về an toàn (Luật An toàn, vệ sinh lao động và các quy
  chuẩn liên quan) phải được bộ phận an toàn của xưởng đối chiếu; nội dung ở đây dùng như hướng dẫn kỹ thuật.
- Sổ tay của hãng máy (Haas, DMG Mori…) có bản quyền nên không chép vào repo. Muốn dùng, xưởng phải có quyền sử dụng
  và đưa vào KB như một tài liệu nội bộ.

## Sổ tay mẫu cũ

`MAN-CNC-1.0`, `MAN-SAFETY-1.0`, `MAN-COOLING-1.0`, `MAN-SPINDLE-1.0`, `MAN-TOOLING-1.0` là nội dung mẫu nhóm tự viết
cho bản demo (đánh dấu "Tài liệu mẫu: có"), không có nguồn thật. Chúng còn trong `manuals/` để truy vết các phiên bản
KB đã lưu trữ trên DB cũ (`kb-demo-1`, `kb-a883a552`, `kb-c863a989`); seed không nạp chúng vào DB mới.
