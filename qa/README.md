# MaintAI: kiểm thử tự động (QA)

Bộ kiểm thử độc lập với mã nguồn backend. Nó kiểm tra DB và API theo **đặc tả**: db/README.md, hợp đồng trong fe/README.md và kiểu dữ liệu trong fe/src/domain.ts. Bộ này không dựa vào cách backend hiện thực bên trong. Test do đội backend tự viết nằm ở `backend/tests`.

```
qa/
├── run_all.sh            chạy tất cả, ghi báo cáo JUnit ra qa/reports/
├── BUGS.md               sổ bug: mỗi bug có test tái hiện @pytest.mark.bug("ID")
├── dbkit.py              helper DB: áp migration, mở cảnh báo, SET ROLE...
├── db/                   PostgreSQL thật trong Docker (cổng ngẫu nhiên, tự huỷ)
│   ├── test_migrations.py    thứ tự/transaction của migration, seed idempotent, bộ SQL gốc, SECURITY DEFINER, TRUNCATE
│   ├── test_privileges.py    ma trận quyền api/worker/analyst, containment của worker
│   ├── test_alert_lifecycle.py máy trạng thái, MA401/403/409/422, nhãn ADR-13, khớp view với FE
│   ├── test_concurrency.py   2 trưởng ca ACK cùng lúc, 8 luồng mở cảnh báo, ingest trùng seq
│   ├── test_work_orders.py   FK tổ hợp, 1 lệnh đang chạy/cảnh báo, kết quả bắt buộc, chống rò nhãn
│   └── test_outbox.py        V003: cảnh báo → brief → outbox nguyên tử, không giả mạo được event
├── backend_unit/         chỉ cho bản Python cũ (backend/app); tự bỏ qua khi không còn. Bản Java: JUnit ở backend/src/test
│   ├── test_contract.py      mọi nhánh của data contract C2
│   └── test_rules_and_security.py  luật backend == baseline ml/src/rules.py trên 10.000 dòng AI4I; token/mật khẩu
├── api/                  black-box HTTP; tự bỏ qua nếu /api/health không phản hồi
│   ├── schemas.py            kiểm tra Machine/Alert/WorkOrder/Brief theo domain.ts
│   ├── test_auth.py          401/403, dò tài khoản, brute-force OTP, token trong URL
│   ├── test_contract.py      hình dạng response, phân vùng theo khu, không lộ lỗi nội bộ
│   ├── test_cors.py          header Origin như trình duyệt: cùng origin qua nginx phải đạt, origin lạ phải 403
│   └── test_workflow.py      ingest → cảnh báo → giao việc → KTV tiếp nhận → hoàn tất / cảnh báo sai, xung đột 409
└── e2e/                  Bậc 5–6: Playwright trên stack compose riêng (bash qa/e2e/run.sh), xem docs/kiem-thu.md §6
    ├── tests/system/         nginx + SPA, phiên + SSE, smoke mọi màn hình, thời gian thực
    └── tests/acceptance/     AC-01…AC-07: kịch bản Given/When/Then theo vai trò trên trình duyệt thật
```

## Chạy

Cần Docker (cho nhóm db) và Python 3.11 trở lên.

```bash
bash qa/run_all.sh                       # SQL gốc + db + backend_unit + api (api tự bỏ qua nếu chưa chạy)
bash qa/run_all.sh db                    # chỉ một nhóm
cd qa && .venv/Scripts/python -m pytest -m bug -p no:cacheprovider     # chỉ các bug đang mở
cd qa && .venv/Scripts/python -m pytest -m "not bug" -p no:cacheprovider  # chỉ hồi quy (phải xanh)
```

Kiểm thử API khi backend đã chạy (`docker compose up`):

```bash
bash qa/run_all.sh api      # mặc định nginx http://localhost:8080, OTP 123456 (backend phải chạy APP_ENV=dev)
```

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `QA_DATABASE_URL` | (dựng Docker) | dùng DB có sẵn. Phải là superuser, vì test dùng `SET ROLE` |
| `QA_PG_IMAGE` | `postgres:16` | vd `pgvector/pgvector:pg16` |
| `QA_KEEP_DB=1` | | giữ lại container sau khi chạy để điều tra |
| `QA_API_BASE_URL` | `http://localhost:8080` | nginx; gọi thẳng api thì dùng `:8000` |
| `QA_SUP_USER` / `QA_SUP_PASS` | `truongca.a` / `maintai123` | theo `db/seed/mock_data.sql` |
| `QA_TECH_PHONE` / `QA_TECH2_PHONE` | `0900000001` (Khu A) / `0900000002` (Khu B) | `0900000016` dành riêng cho test dò OTP |
| `QA_OTP_CODE` | `123456` | `OTP_DEV_CODE` của backend, chỉ có hiệu lực khi `APP_ENV=dev` |
| `QA_INGEST_KEY` | `mk_ingest_demo_7f3a9c2e5b1d4f60` | |

## Quy ước

- Test DB chạy trong một transaction rồi ROLLBACK. Riêng `test_concurrency.py` có COMMIT thật (đánh dấu `destructive`), nên chỉ chạy trên DB tạm.
- Fixture tự nạp **mọi** migration `V*.sql` theo số thứ tự và mọi seed (`reference` → `demo` → `mock` → phần còn lại). Migration mới vì vậy được kiểm tra ngay mà không phải sửa test.
- Payload ingest chỉ được định nghĩa ở một chỗ, `ingest_payload()` trong `api/test_workflow.py`. Nếu backend chốt định dạng khác, chỉ cần sửa hàm này.
- Khi tìm ra bug: viết test tái hiện, gắn `@pytest.mark.bug("QA-xx-nn")`, ghi vào BUGS.md, rồi giao cho phiên phụ trách.
