# MaintAI: chiến lược kiểm thử tự động

Tài liệu này mô tả các bậc kiểm thử từ Unit đến System Acceptance cho từng component, cách chạy, và quy ước khi viết test mới.

## 1. Các bậc

| Bậc | Tên | Phạm vi | Phụ thuộc ngoài | Chạy ở |
|---|---|---|---|---|
| 0 | Static | Biên dịch, kiểm tra kiểu | không | mọi PR |
| 1 | Unit | Một hàm hoặc một lớp, phụ thuộc thay bằng mock | không | mọi PR |
| 2 | Component | Một component trong ranh giới của nó (lớp web Spring, trang React, ML client) | giả lập (MockMvc, MSW, HTTP server giả) | mọi PR |
| 3 | Integration | Component cùng phụ thuộc thật kề bên (Backend + PostgreSQL, FE App + API giả) | Docker (Testcontainers) | mọi PR |
| 4 | Contract | Hợp đồng giữa các component: FE↔BE (`fe/src/domain.ts`), BE↔ML (`/predict`), thiết bị→ingest (C2) | tuỳ phía | mọi PR (phần đã có) |
| 5 | System | Toàn bộ `docker compose`, black-box qua nginx; cộng thêm hiệu năng và bảo mật | compose | `main` (chưa có trong CI) |
| 6 | System Acceptance | Kịch bản nghiệp vụ theo vai trò (Trưởng ca, KTV, Admin, luồng AI) trên trình duyệt thật | compose + Playwright | nightly (chưa làm) |

## 2. Hiện trạng theo component

| Component | Bậc 1 | Bậc 2 | Bậc 3 | Bậc 4 | Bậc 5 |
|---|---|---|---|---|---|
| **Frontend** (`fe/`) | ✅ `src/lib/*.test.ts`, `src/api.api.test.ts` | ✅ `components/**`, `features/**/*.test.tsx` | ✅ `src/test/flows/` | ✅ một phần (`api.api.test.ts`) | ⬜ Playwright E2E |
| **Backend** (`backend/`) | ✅ `*Test.java` | ✅ `*ComponentTest.java` | ✅ `*IT.java` | ✅ `MlClientComponentTest`, `IngestEnvelopeTest` | ✅ `qa/api` (thủ công) |
| **DB** (`db/`) | ✅ `db/tests/*.sql` | ✅ `qa/db` | — | — | — |
| **ML** (`ml/`) | ✅ `ml/tests` (chưa vào CI) | ⬜ `serve.py` | — | ⬜ | — |
| **Nginx / deploy** | — | — | ✅ IT chạy chính `deploy/migrate.sh` | — | ✅ `qa/api/test_cors.py` |

✅ đã có · ⬜ việc tiếp theo

## 3. Frontend: Vitest + Testing Library + MSW

```bash
cd fe
npm test                # tất cả (demo + api)
npm run test:watch      # chế độ theo dõi khi viết code
npm run test:coverage   # kèm ngưỡng coverage (CI dùng lệnh này)
npm run typecheck       # Bậc 0
```

Có hai project trong [fe/vitest.config.ts](../fe/vitest.config.ts), vì `apiConfigured` được tính một lần lúc import:

- **demo** (`*.test.ts(x)`): không có API, dùng dữ liệu mẫu `src/mocks/demo-data.ts`.
- **api** (`*.api.test.ts(x)`): `VITE_API_BASE_URL=http://api.test`, mọi request đi qua MSW ([src/test/msw.ts](../fe/src/test/msw.ts)). Request không khớp handler nào làm test đỏ.

Các tiện ích cho test:
- `renderInWorkspace(ui)`: render một trang hoặc component cần `useWorkspace()`.
- `renderApp()`: render cả ứng dụng như `main.tsx`.
- `FakeEventSource.emit(type, data)`: giả backend đẩy sự kiện SSE.

Quy ước: truy vấn theo vai trò và nhãn mà người dùng nhìn thấy (`getByRole`, `getByLabelText`), không theo class CSS. Test nằm cạnh file nguồn.

## 4. Backend: JUnit 5 + Mockito + MockMvc + Testcontainers

```bash
bash backend/scripts/test.sh              # Bậc 1+2 (mvn test), không cần DB, khoảng 1 phút
bash backend/scripts/test.sh component    # chỉ @Tag("component")
bash backend/scripts/test.sh it           # Bậc 1+2+3 (mvn verify), cần Docker, khoảng 1,5 phút
bash backend/scripts/test.sh -- -Dtest=HotPathDecisionTest
```

Script chạy Maven trong Docker, nên không cần cài JDK. Báo cáo nằm ở `backend/test-reports/`, coverage ở `site/jacoco-merged/index.html`. Nếu có JDK 21 và Maven, chạy `mvn verify` trong `backend/` cũng được.

| Hậu tố | Bậc | Plugin | Ví dụ |
|---|---|---|---|
| `*Test` | 1 | surefire | `HotPathDecisionTest`: doer-checker, dự phòng luật, FR-08, mock ML/policy |
| `*ComponentTest` (`@Tag("component")`) | 2 | surefire | `OperationsControllerComponentTest`: `@WebMvcTest`, 401/403/422/409/500, CORS, X-Trace-Id |
| `*IT` | 3 | failsafe | `WorkOrderLifecycleIT`: ingest → cảnh báo → giao → tiếp nhận → hoàn tất trên PostgreSQL thật |

Integration test ([IntegrationTestBase](../backend/src/test/java/com/maintai/support/IntegrationTestBase.java)):
- Dựng `postgres:16` và chạy **chính** `deploy/migrate.sh` (migrations + seed + tài khoản DB). Backend kết nối bằng `maintai_api_login`, nên quyền GRANT của V002 cũng được kiểm.
- ML là một HTTP server giả ([StubHttpServer](../backend/src/test/java/com/maintai/support/StubHttpServer.java)). Mặc định nó trả 503 để hot path dùng Rule Engine; test nào cần ML thì tự đặt `ML.respond(...)`.
- Mọi lớp `*IT` dùng chung một Spring context và một DB, nên dữ liệu dùng chung. Mỗi test lấy máy riêng qua `freeMachine()` và seq riêng qua `nextSeq()`. Không giả định thứ tự chạy.

Ngưỡng coverage dòng của unit và IT gộp lại nằm ở `coverage.line.minimum` trong `pom.xml`, hiện là 0.40 (thực tế đang 41,6%).

## 5. DB, ML, System

- DB: `bash qa/run_all.sh db` (xem [qa/README.md](../qa/README.md)).
- System (Bậc 5): `docker compose up -d --build` rồi `bash qa/run_all.sh api`.
- ML: `cd ml && python -m pytest tests`.

## 6. Quy ước chung

- **Bug tìm được:** viết test tái hiện, ghi vào [qa/BUGS.md](../qa/BUGS.md) với mã `QA-<khu>-<số>`. Test được giữ lại làm hồi quy sau khi bug được sửa.
- **Coverage chỉ tăng:** khi coverage thực tế vượt ngưỡng đáng kể, nâng ngưỡng trong `fe/vitest.config.ts` hoặc `backend/pom.xml`. Không hạ ngưỡng để PR qua được.
- **Không mạng ngoài:** test Bậc 1–3 không gọi LLM, ML thật hay Internet.
- **Ổn định:** không `sleep` cố định. FE dùng `findBy*` hoặc `waitFor`, backend chờ theo điều kiện.

## 7. Việc tiếp theo

1. ML: test `serve.py` qua `TestClient` (Bậc 2) và cổng chất lượng model đọc `ml/reports/evaluation.json`; đưa `ml/tests` vào CI.
2. Worker: IT cho `OutboxWorker` với LLM offline (outbox → brief → Guard).
3. Bậc 5: job CI chạy `docker compose` cùng `qa/api`, thêm Playwright E2E qua nginx.
4. Bậc 6: kịch bản nghiệm thu Given/When/Then theo [thiet-ke-phan-he-quan-ly.md](thiet-ke-phan-he-quan-ly.md), chạy bằng Playwright.
