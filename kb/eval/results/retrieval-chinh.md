# Đánh giá truy xuất: KB `chinh`

Sinh bởi `KbRetrievalEvalTest` từ `kb/eval/retrieval.json`; không sửa tay. retrieval-v2, k = 5, 15 đoạn truy xuất được (không tính đoạn an toàn), ngưỡng bằng chứng 0.15. Tài liệu: MAN-MILLING@1.0, MAN-COOLANT@1.0, MAN-SAFETY@2.0.

| Nhóm | Ca dương | Hit@1 | Recall@3 | Recall@5 (KTC 95%) | Hit@5 | MRR | Đủ bằng chứng | Ca âm bị chặn | Ngẫu nhiên: Recall@5 / Hit@5 |
|---|---|---|---|---|---|---|---|---|---|
| viet-tay | 8 | 1.000 | 0.900 | **0.925** (0.825–1.000) | 1.000 | 1.000 | 1.000 | 3 ca, 0.333 | 0.333 / 0.699 |
| canh-bao-thuc | 18 | 0.944 | 0.878 | **0.967** (0.933–1.000) | 1.000 | 0.972 | 1.000 | – | 0.333 / 0.647 |
| cau-hoi | 43 | 0.860 | 0.953 | **0.983** (0.953–1.000) | 1.000 | 0.919 | 0.953 | 6 ca, 1.000 | 0.333 / 0.395 |

Nhóm canh-bao-thuc, trọng số theo số cảnh báo có tổ hợp đó (52 cảnh báo): Recall@5 = 0.954.

## Từng ca

| Nhóm | Ca | Đoạn đúng | Top-5 (đoạn đúng in đậm) | Hạng đúng đầu tiên | Recall@5 | Độ phủ đoạn đầu |
|---|---|---|---|---|---|---|
| viet-tay | TWF-mon-dao | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.576 |
| viet-tay | TWF-mon-dao-momen | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.411 |
| viet-tay | HDF-tan-nhiet | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1, MILLING S2 | **MILLING S9**, **COOLANT S1**, **MILLING S1**, MILLING S4, **MILLING S2** | 1 | 0.800 | 0.203 |
| viet-tay | HDF-nhiet-do | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1, MILLING S2 | **MILLING S9**, **COOLANT S1**, **MILLING S1**, MILLING S4, MILLING S6 | 1 | 0.600 | 0.234 |
| viet-tay | PWF-cong-suat | MILLING S3, MILLING S7 | **MILLING S7**, **MILLING S3**, MILLING S1, MILLING S6, MILLING S5 | 1 | 1.000 | 0.230 |
| viet-tay | PWF-toc-do | MILLING S3, MILLING S7 | **MILLING S7**, **MILLING S3**, MILLING S1, MILLING S6, MILLING S5 | 1 | 1.000 | 0.333 |
| viet-tay | OSF-qua-tai | MILLING S3, MILLING S4, MILLING S1 | **MILLING S3**, **MILLING S1**, **MILLING S4**, MILLING S8, MILLING S2 | 1 | 1.000 | 0.221 |
| viet-tay | OSF-momen | MILLING S3, MILLING S4, MILLING S1 | **MILLING S3**, **MILLING S1**, **MILLING S4**, MILLING S8, MILLING S2 | 1 | 1.000 | 0.303 |
| viet-tay | AM-thuy-luc | (ca âm) | MILLING S3, MILLING S9, MILLING S1, MILLING S5, COOLANT S2 | – | – | 0.076 (dưới ngưỡng) |
| viet-tay | AM-dieu-khien | (ca âm) | SAFETY S3, MILLING S8, MILLING S6, MILLING S3, MILLING S7 | – | – | 0.158 |
| viet-tay | AM-khi-nen | (ca âm) | MILLING S6, MILLING S7, COOLANT S5, COOLANT S2, MILLING S3 | – | – | 0.243 |
| canh-bao-thuc | thuc-HDF-01 | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1, MILLING S2 | **MILLING S9**, **COOLANT S1**, **MILLING S1**, **COOLANT S2**, MILLING S6 | 1 | 0.800 | 0.209 |
| canh-bao-thuc | thuc-HDF-02 | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1, MILLING S2 | **COOLANT S1**, **MILLING S1**, **MILLING S9**, **COOLANT S2**, MILLING S6 | 1 | 0.800 | 0.151 |
| canh-bao-thuc | thuc-HDF-03 | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1, MILLING S2 | **MILLING S9**, **COOLANT S1**, **MILLING S1**, **COOLANT S2**, MILLING S6 | 1 | 0.800 | 0.209 |
| canh-bao-thuc | thuc-OSF-01 | MILLING S3, MILLING S4, MILLING S1 | **MILLING S3**, **MILLING S1**, **MILLING S4**, MILLING S8, MILLING S2 | 1 | 1.000 | 0.230 |
| canh-bao-thuc | thuc-OSF-02 | MILLING S3, MILLING S4, MILLING S1 | **MILLING S3**, **MILLING S1**, **MILLING S4**, MILLING S8, MILLING S2 | 1 | 1.000 | 0.272 |
| canh-bao-thuc | thuc-PWF-01 | MILLING S3, MILLING S7 | **MILLING S7**, MILLING S1, MILLING S6, **MILLING S3**, MILLING S5 | 1 | 1.000 | 0.201 |
| canh-bao-thuc | thuc-PWF-02 | MILLING S3, MILLING S7 | **MILLING S7**, MILLING S1, MILLING S6, **MILLING S3**, MILLING S5 | 1 | 1.000 | 0.190 |
| canh-bao-thuc | thuc-PWF-03 | MILLING S3, MILLING S7 | MILLING S1, **MILLING S7**, **MILLING S3**, MILLING S6, MILLING S4 | 2 | 1.000 | 0.189 |
| canh-bao-thuc | thuc-PWF-04 | MILLING S3, MILLING S7 | **MILLING S7**, MILLING S1, **MILLING S3**, MILLING S6, MILLING S4 | 1 | 1.000 | 0.194 |
| canh-bao-thuc | thuc-TWF-01 | MILLING S1, MILLING S2 | **MILLING S1**, MILLING S9, **MILLING S2**, MILLING S4, MILLING S6 | 1 | 1.000 | 0.361 |
| canh-bao-thuc | thuc-TWF-02 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.448 |
| canh-bao-thuc | thuc-TWF-03 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.382 |
| canh-bao-thuc | thuc-TWF-04 | MILLING S1, MILLING S2 | **MILLING S1**, MILLING S9, **MILLING S2**, MILLING S4, MILLING S6 | 1 | 1.000 | 0.361 |
| canh-bao-thuc | thuc-TWF-05 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S6 | 1 | 1.000 | 0.386 |
| canh-bao-thuc | thuc-TWF-06 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S4, MILLING S9, MILLING S3 | 1 | 1.000 | 0.420 |
| canh-bao-thuc | thuc-TWF-07 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S3, MILLING S4, MILLING S8 | 1 | 1.000 | 0.396 |
| canh-bao-thuc | thuc-TWF-08 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.448 |
| canh-bao-thuc | thuc-TWF-09 | MILLING S1, MILLING S2 | **MILLING S1**, **MILLING S2**, MILLING S9, MILLING S4, MILLING S3 | 1 | 1.000 | 0.448 |
| cau-hoi | Q01-dao-cun | MILLING S1 | **MILLING S1**, MILLING S2, MILLING S3, MILLING S4, MILLING S5 | 1 | 1.000 | 0.165 |
| cau-hoi | Q02-cat-dao | MILLING S1 | **MILLING S1**, MILLING S5, MILLING S8, MILLING S3, SAFETY S3 | 1 | 1.000 | 0.357 |
| cau-hoi | Q03-mon-nhanh | MILLING S1 | **MILLING S1**, MILLING S2, MILLING S3, MILLING S4, MILLING S6 | 1 | 1.000 | 0.441 |
| cau-hoi | Q04-het-tuoi-tho | MILLING S1 | **MILLING S1**, COOLANT S1, MILLING S2, COOLANT S5, MILLING S3 | 1 | 1.000 | 0.304 |
| cau-hoi | Q05-toc-do-vat-lieu-dao | MILLING S2 | **MILLING S2**, MILLING S1, MILLING S8, MILLING S3, MILLING S9 | 1 | 1.000 | 0.465 |
| cau-hoi | Q06-tho-tinh | MILLING S2 | **MILLING S2**, MILLING S3, MILLING S9, MILLING S4, COOLANT S2 | 1 | 1.000 | 0.289 |
| cau-hoi | Q07-tang-toc-dau-cat | MILLING S2 | **MILLING S2**, MILLING S4, MILLING S1, MILLING S3, MILLING S8 | 1 | 1.000 | 0.221 |
| cau-hoi | Q08-luc-cat | MILLING S3 | **MILLING S3**, MILLING S2, MILLING S9, MILLING S1, MILLING S5 | 1 | 1.000 | 0.340 |
| cau-hoi | Q09-qua-tai-cat-sau | MILLING S3 | **MILLING S3**, MILLING S1, MILLING S5, MILLING S4, MILLING S2 | 1 | 1.000 | 0.241 |
| cau-hoi | Q10-dao-ngon-nho | MILLING S3 | **MILLING S3**, MILLING S8, MILLING S2, MILLING S1, MILLING S5 | 1 | 1.000 | 0.717 |
| cau-hoi | Q11-cong-suat-vuot | MILLING S3, MILLING S1 | **MILLING S3**, MILLING S8, SAFETY S3, COOLANT S2, MILLING S5 | 1 | 0.500 | 0.192 |
| cau-hoi | Q12-momen-lon | MILLING S3, MILLING S1 | **MILLING S1**, SAFETY S3, **MILLING S3**, COOLANT S2, MILLING S4 | 1 | 1.000 | 0.148 (dưới ngưỡng) |
| cau-hoi | Q13-rung-keu | MILLING S4 | **MILLING S4**, MILLING S3, MILLING S8, MILLING S5, MILLING S1 | 1 | 1.000 | 0.219 |
| cau-hoi | Q14-tieng-rit | MILLING S4 | **MILLING S4**, COOLANT S4, MILLING S8, MILLING S1, MILLING S3 | 1 | 1.000 | 0.222 |
| cau-hoi | Q15-banh-rang-mon | MILLING S4 | **MILLING S4**, MILLING S6, COOLANT S2, MILLING S3, MILLING S5 | 1 | 1.000 | 0.538 |
| cau-hoi | Q16-thay-dao-dut-tay | MILLING S5 | **MILLING S5**, MILLING S8, MILLING S3, MILLING S6, MILLING S1 | 1 | 1.000 | 0.443 |
| cau-hoi | Q17-do-khi-chay | MILLING S5, MILLING S6 | **MILLING S6**, **MILLING S5**, MILLING S8, MILLING S3, MILLING S7 | 1 | 1.000 | 0.600 |
| cau-hoi | Q18-phoi-dai | MILLING S6, MILLING S5 | **MILLING S6**, MILLING S9, **MILLING S5**, COOLANT S3, COOLANT S5 | 1 | 1.000 | 0.161 |
| cau-hoi | Q19-tam-che | MILLING S6 | **MILLING S6**, MILLING S7, MILLING S5, MILLING S3, MILLING S1 | 1 | 1.000 | 0.479 |
| cau-hoi | Q20-tra-dau-khi-chay | MILLING S6 | **MILLING S6**, MILLING S5, MILLING S8, SAFETY S3, MILLING S7 | 1 | 1.000 | 0.565 |
| cau-hoi | Q21-sung-khi-nen | MILLING S6 | **MILLING S6**, MILLING S5, MILLING S8, MILLING S3, MILLING S9 | 1 | 1.000 | 0.235 |
| cau-hoi | Q22-dau-tran-san | MILLING S6, MILLING S5 | COOLANT S1, **MILLING S6**, MILLING S9, COOLANT S4, **MILLING S5** | 2 | 1.000 | 0.107 (dưới ngưỡng) |
| cau-hoi | Q23-ngat-dien | MILLING S7 | **MILLING S7**, MILLING S6, MILLING S5, MILLING S8, MILLING S1 | 1 | 1.000 | 0.333 |
| cau-hoi | Q24-chuyen-day-dai | MILLING S7 | **MILLING S7**, MILLING S6, MILLING S8, MILLING S1, COOLANT S3 | 1 | 1.000 | 0.354 |
| cau-hoi | Q25-truoc-khi-ga | MILLING S8 | **MILLING S8**, MILLING S5, MILLING S3, MILLING S1, SAFETY S3 | 1 | 1.000 | 0.465 |
| cau-hoi | Q26-doi-luong-an-dao | MILLING S8 | **MILLING S8**, MILLING S6, MILLING S3, MILLING S5, MILLING S7 | 1 | 1.000 | 0.361 |
| cau-hoi | Q27-kep-phoi | MILLING S8, MILLING S3 | **MILLING S8**, **MILLING S3**, MILLING S1, MILLING S5, MILLING S6 | 1 | 1.000 | 0.365 |
| cau-hoi | Q28-dung-dich-cat-tinh | MILLING S9 | COOLANT S1, **MILLING S9**, COOLANT S3, MILLING S2, COOLANT S2 | 2 | 1.000 | 0.359 |
| cau-hoi | Q29-gang-kho | MILLING S9 | **MILLING S9**, COOLANT S1, COOLANT S5, MILLING S1, COOLANT S4 | 1 | 1.000 | 0.391 |
| cau-hoi | Q30-dan-dau-cat | MILLING S9 | **MILLING S9**, COOLANT S5, MILLING S5, MILLING S3, MILLING S1 | 1 | 1.000 | 0.277 |
| cau-hoi | Q31-tac-dung-dung-dich | COOLANT S1, MILLING S9 | **COOLANT S1**, **MILLING S9**, MILLING S3, COOLANT S4, COOLANT S3 | 1 | 1.000 | 0.365 |
| cau-hoi | Q32-tan-nhiet-kem | MILLING S9, COOLANT S1, COOLANT S2, MILLING S1 | SAFETY S3, **COOLANT S2**, **MILLING S9**, **MILLING S1**, MILLING S8 | 2 | 0.750 | 0.155 |
| cau-hoi | Q33-muc-be | COOLANT S2 | **COOLANT S2**, COOLANT S4, COOLANT S5, MILLING S9, SAFETY S3 | 1 | 1.000 | 0.494 |
| cau-hoi | Q34-qua-dac | COOLANT S2 | COOLANT S1, MILLING S9, **COOLANT S2**, COOLANT S3, COOLANT S4 | 3 | 1.000 | 0.172 |
| cau-hoi | Q35-dau-lan | COOLANT S3 | COOLANT S1, MILLING S9, **COOLANT S3**, COOLANT S4, COOLANT S2 | 3 | 1.000 | 0.155 |
| cau-hoi | Q36-nuoc-pha | COOLANT S3 | **COOLANT S3**, MILLING S9, COOLANT S1, COOLANT S2, COOLANT S4 | 1 | 1.000 | 0.357 |
| cau-hoi | Q37-mui-hoi | COOLANT S4 | **COOLANT S4**, COOLANT S1, MILLING S9, COOLANT S3, COOLANT S5 | 1 | 1.000 | 0.320 |
| cau-hoi | Q38-doi-mau | COOLANT S4 | **COOLANT S4**, COOLANT S3, MILLING S6, MILLING S9, COOLANT S5 | 1 | 1.000 | 0.419 |
| cau-hoi | Q39-khi-nao-thay | COOLANT S5, COOLANT S4 | MILLING S9, COOLANT S1, **COOLANT S5**, MILLING S6, **COOLANT S4** | 3 | 1.000 | 0.315 |
| cau-hoi | Q40-nap-moi | COOLANT S5 | **COOLANT S5**, COOLANT S2, MILLING S9, COOLANT S3, SAFETY S3 | 1 | 1.000 | 0.425 |
| cau-hoi | Q41-vi-khuan | COOLANT S5, COOLANT S3 | **COOLANT S3**, **COOLANT S5**, MILLING S9, COOLANT S1, COOLANT S2 | 1 | 1.000 | 0.447 |
| cau-hoi | Q42-chay-lai | SAFETY S3 | **SAFETY S3**, COOLANT S2, MILLING S8, MILLING S6, MILLING S1 | 1 | 1.000 | 0.448 |
| cau-hoi | Q43-go-khoa | SAFETY S3 | **SAFETY S3**, MILLING S7, MILLING S6, MILLING S4, MILLING S1 | 1 | 1.000 | 0.302 |
| cau-hoi | QA1-vong-bi | (ca âm) | MILLING S8, MILLING S9, COOLANT S5, MILLING S5, SAFETY S3 | – | – | 0.145 (dưới ngưỡng) |
| cau-hoi | QA2-thuy-luc | (ca âm) | MILLING S1, COOLANT S2, MILLING S8, SAFETY S3, MILLING S3 | – | – | 0.131 (dưới ngưỡng) |
| cau-hoi | QA3-tham-so-cnc | (ca âm) | MILLING S6, MILLING S7, SAFETY S3, MILLING S5, MILLING S1 | – | – | 0.054 (dưới ngưỡng) |
| cau-hoi | QA4-hieu-chuan | (ca âm) | MILLING S9, MILLING S8, MILLING S1, MILLING S7, COOLANT S4 | – | – | 0.104 (dưới ngưỡng) |
| cau-hoi | QA5-may-nen-khi | (ca âm) | MILLING S1, MILLING S6, MILLING S9, COOLANT S2, MILLING S3 | – | – | 0.109 (dưới ngưỡng) |
| cau-hoi | QA6-servo | (ca âm) | MILLING S3, MILLING S1, SAFETY S3, MILLING S8, MILLING S6 | – | – | 0.067 (dưới ngưỡng) |
