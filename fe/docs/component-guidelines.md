# Quy tắc giao diện & component — MaintAI Frontend

Tài liệu này là chuẩn bắt buộc cho mọi thay đổi UI trong `fe/`. Stack: **React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui (style `new-york`, Radix UI)**.

Khi review PR, đối chiếu với mục [Checklist review](#9-checklist-review) ở cuối.

---

## 1. Cấu trúc thư mục & phân tầng

```
src/
├── index.css              # Design tokens (CSS variables) + @theme. Nơi DUY NHẤT định nghĩa màu.
├── lib/
│   ├── utils.ts           # cn() = clsx + tailwind-merge
│   ├── constants.ts       # Hằng số nghiệp vụ (khu, bộ lọc, breakpoint JS…)
│   └── status.ts          # Nhãn + tone của mọi trạng thái (máy / cảnh báo / công việc)
├── mocks/demo-data.ts     # Dữ liệu chế độ xem thử (khi chưa có VITE_API_BASE_URL)
├── app/workspace.tsx      # State + hành động nghiệp vụ (WorkspaceProvider / useWorkspace)
├── app/management.ts      # Hook state + hành động của phân hệ quản lý (máy, nhân viên, ca, công việc, báo cáo)
├── components/
│   ├── ui/                # Tầng 1 — primitive shadcn (Button, Card, Dialog, Table…)
│   ├── common/            # Tầng 2 — component dùng chung của MaintAI (StatusBadge, PageHeader…)
│   └── layout/            # Khung ứng dụng (AppShell: sidebar, topbar)
├── features/<tên>/        # Tầng 3 — trang & khối theo nghiệp vụ (alerts, tasks, overview…)
└── App.tsx                # Chỉ lắp ráp: provider, chọn trang, mount dialog/sheet/toaster
```

**Chiều phụ thuộc chỉ đi một hướng:** `features → common → ui → lib`.

| Tầng | Được import | Không được import |
| --- | --- | --- |
| `components/ui` | `lib/utils`, `radix-ui`, `lucide-react`, `cva` | `common`, `features`, `app`, `domain` |
| `components/common` | `ui`, `lib`, `domain` (chỉ type) | `features`, `app/workspace` |
| `components/layout` | `ui`, `common`, `app/workspace` | `features` |
| `features/*` | mọi thứ ở trên, `features/shared` | feature khác (trừ `features/shared`) |

> Nếu hai feature cần cùng một khối UI → chuyển khối đó xuống `components/common` (nếu thuần trình bày) hoặc `features/shared` (nếu cần `useWorkspace`).

---

## 2. Design tokens

Toàn bộ màu, bo góc, đổ bóng nằm trong `src/index.css` và được Tailwind expose thành utility.

### 2.1 Màu bề mặt & hành động (chuẩn shadcn)

| Token | Utility | Dùng cho |
| --- | --- | --- |
| `--background` | `bg-background` | Nền trang, nền khối con bên trong Card |
| `--card` (paper `#FCFCF4`) | `bg-card` | Panel, sidebar, dialog |
| `--primary` (lime `#BEFF50`) | `bg-primary` | Hành động chính, mục đang chọn |
| `--muted` / `--muted-foreground` | `bg-muted`, `text-muted-foreground` | Header bảng, chữ phụ |
| `--accent` | `bg-accent` | Hover nhẹ |
| `--destructive` | `text-destructive` | Chữ "Hỏng hóc", rủi ro cao |
| `--border`, `--ring` | `border`, `ring-ring` | Viền mảnh, focus ring |

### 2.2 Màu trạng thái nghiệp vụ

Mỗi tone có cặp **`<tone>`** (chữ/icon) và **`<tone>-soft`** (nền): `success`, `warning`, `danger`, `info`, `neutral`. Riêng sơ đồ thiết bị có `machine-active | machine-abnormal | machine-off | machine-degraded | machine-no-data`.

### 2.3 Quy tắc

1. **Cấm mã màu thô** trong `.tsx`: không `#xxx`, `rgb()`, `bg-[#…]`, `text-red-500`, `bg-yellow-100`… Luôn dùng token.
2. Cần màu mới → thêm biến vào `:root` **và** map trong `@theme inline`, đặt tên theo *ý nghĩa* (`--warning-soft`), không theo *màu* (`--yellow-light`).
3. Độ trong suốt dùng modifier của Tailwind (`bg-warning-soft/45`, `text-foreground/75`), không tạo token mới chỉ để đổi opacity.
4. Bo góc theo thang: `rounded-sm` 9px (input) · `rounded-md` 12px · `rounded-lg` 16px (khối con) · `rounded-xl` 20px · `rounded-2xl` 22px (panel) · `rounded-full` (nút, badge, chip).
5. Đổ bóng: chỉ `shadow-overlay` (dialog, sheet, popover, toast) và `shadow-raised` (thẻ đăng nhập). Panel **không** đổ bóng, chỉ dùng viền.

---

## 3. Tầng `components/ui` — primitive shadcn

- Thêm component bằng CLI, **đúng phiên bản đã khoá**:
  ```bash
  npx shadcn@4.23.0 add <tên>
  ```
  Sau khi thêm, **kiểm tra import `cn`**: phải là `@/lib/utils` (CLI từng sinh nhầm `from "cn"` và tự cài package `cn`; nếu gặp, sửa import và `npm uninstall cn`). Bỏ dòng `"use client"` (không dùng RSC) và bỏ phụ thuộc `next-themes`.
- File trong `ui/` là **mã của dự án**, được phép sửa để khớp thiết kế, nhưng:
  - Biến thể mới → thêm vào `cva` `variants` (ví dụ `Button variant="destructive-outline"`, `Toggle variant="chip"`, `TabsList variant="accent"`, `Badge variant="warning"`), **không** dùng className override ở nơi gọi.
  - Giữ nguyên API của shadcn (tên props, `data-slot`, `asChild`) để tài liệu shadcn vẫn áp dụng được.
  - Ghi chú ngắn ở đầu file nếu biến thể có quy ước dùng riêng.
- Không đặt logic nghiệp vụ, chữ tiếng Việt cố định (trừ nhãn a11y như "Đóng") hay import `domain` trong `ui/`.

### Biến thể đã chuẩn hoá

| Component | Variant | Khi nào dùng |
| --- | --- | --- |
| `Button` | `default` | Hành động chính. **Tối đa 1** nút `default` trong một vùng hành động |
|  | `outline` | Hành động phụ |
|  | `destructive-outline` | Hành động rủi ro (chuyển cấp). Không dùng nền đỏ đặc cho luồng thường |
|  | `secondary` | Trạng thái đã xong / không bấm được (ví dụ "Đã tiếp nhận") |
|  | `link` | Nút quay lại, "Xem chi tiết" trong bảng. Luôn không padding |
|  | `size="icon"` | Nút chỉ có icon; **bắt buộc** `aria-label` |
| `Badge` | `danger · warning · success · info · neutral` | Trạng thái — gọi qua `<StatusBadge>`, không chọn tay |
|  | `outline` | Số đếm, nhãn trung tính |
| `Card` | `panel` (mặc định) | Khối cấp 1 trên trang |
|  | `inset` | Khối con nằm trong một Card (nền trắng, bo 16px) |
| `SelectTrigger` | `field` (mặc định) | Ô chọn trong form |
|  | `filter` | Bộ lọc trên toolbar (pill) — dùng qua `<AreaSelect>` |
| `ToggleGroup` | `variant="chip"` | Bộ lọc trạng thái, lựa chọn phản hồi |
| `TabsList` | `default` | Chuyển nội dung trong trang |
|  | `accent` | Bộ chọn chính, tab đang chọn tô lime (chọn vai trò) |
| `Alert` | `success · destructive · default` | Banner trạng thái / lỗi tải dữ liệu |

---

## 4. Tầng `components/common` — component dùng chung

| Component | Vai trò |
| --- | --- |
| `PageHeader` | Tiêu đề trang (h1 duy nhất), mô tả, eyebrow, slot `actions` cho toolbar |
| `StatusBadge` | Badge trạng thái máy / cảnh báo / công việc. Tone và nhãn lấy từ `lib/status` |
| `MachineStatusDot` | Chấm trạng thái trên sơ đồ và chú giải |
| `AreaSelect` | Bộ lọc khu (pill), có/không "Tất cả khu" |
| `SearchInput` | Ô tìm kiếm pill có icon |
| `Stat` | Chỉ số (nhãn + số); `layout="boxed"` cho ô có khung |
| `Field` | Label + control + hint. **Mọi input trong form phải bọc bằng `Field`** |
| `ChecklistItem` | Checkbox + nhãn cho checklist |
| `NoteBlock` | Khối ghi chú nhỏ có tiêu đề |
| `TableCard` | Card chứa `<Table>` (không padding, cắt góc) |
| `EmptyState`, `BackButton`, `Eyebrow`, `Brand` | Như tên |
| `ToneBadge` | Badge theo tone cho trạng thái của phân hệ quản lý (ca, máy backend…). Tone lấy từ `lib/status` |
| `PriorityBadge` | Mức ưu tiên công việc (Khẩn / Thường / Thấp) |
| `SkillBadge` | Kỹ năng / chứng chỉ; đỏ = hết hạn, vàng = hết hạn trong 30 ngày |
| `OriginBadge` | Nguồn gốc nội dung khuyến nghị: **AI soạn** (LLM) / Nguyên văn sổ tay / Checklist chuẩn / Hệ thống. Nội dung do LLM sinh luôn phải gắn badge này |
| `DescriptionList` | Lưới cặp nhãn – giá trị (hồ sơ máy, công việc) |
| `ProgressBar` | Thanh tiến độ mảnh trên `<progress>` (tiến độ checklist công việc) |

Quy tắc:

1. Component trong `common/` **chỉ nhận props**, không gọi `useWorkspace()`, không fetch API.
2. Đây là nơi **duy nhất** (ngoài `ui/`) được tinh chỉnh giao diện của primitive bằng className (ví dụ `SearchInput` làm `Input` thành pill).
3. Trước khi viết một khối mới trong feature, kiểm tra bảng trên. Nếu một mẫu UI lặp lại ≥ 2 lần ở 2 feature → tách vào `common/`.

---

## 5. Tầng `features/*` — trang & khối nghiệp vụ

1. **Một file = một component export chính** (`AlertsPage.tsx` export `AlertsPage`). Component con chỉ dùng nội bộ có thể khai báo trong cùng file, không export.
2. Đọc state và hành động qua `useWorkspace()`; không tạo bản sao state nghiệp vụ cục bộ. State thuần UI (form đăng nhập, hover…) được giữ cục bộ bằng `useState`.
3. Logic nghiệp vụ (gọi API, đổi trạng thái, toast) nằm trong `app/workspace.tsx` (luồng cảnh báo – công việc) hoặc `app/management.ts` (phân hệ quản lý), **không** nằm trong `onClick` inline dài. Handler trong JSX tối đa 1 câu lệnh hoặc gọi một hàm có tên.
4. **className ở feature chỉ dùng cho bố cục**: `grid`, `flex`, `gap-*`, `col-span-*`, `w-*`, `max-w-*`, `m*-`, `order-*`, breakpoint. **Không** override màu, viền, bo góc, cỡ chữ của primitive (`<Button className="bg-red-500 rounded-none">` ❌). Cần kiểu khác → thêm variant ở `ui/` hoặc tạo component ở `common/`.
5. Phần tử HTML thô (`div`, `span`, `h3`…) trong feature được dùng token để trình bày, nhưng nếu khối đó có ≥ 4 utility thị giác và xuất hiện ở > 1 chỗ → tách component.
6. Không hard-code nhãn trạng thái hay map trạng thái → màu trong feature. Dùng `statusLabel`, `statusTone`, `formatRisk`, `alertPredictionLabel` từ `lib/status`.
7. Dữ liệu mẫu chỉ import từ `@/mocks/demo-data`.

---

## 6. Overlay, phản hồi & trạng thái rỗng

| Nhu cầu | Dùng | Không dùng |
| --- | --- | --- |
| Xác nhận một bước nghiệp vụ | `Dialog` (`WorkflowDialog`) | `window.confirm/alert` |
| Hồ sơ đầy đủ của một đối tượng (máy, công việc, cảnh báo) | Trang riêng cả màn hình + `BackButton` (`MachineDetailPage`, mở bằng `openMachine(code, tab)`) | `Sheet` bên phải |
| Xem nhanh / sửa nhỏ không rời danh sách | `Sheet side="right"` hoặc `Dialog` | Trang mới |
| Điều hướng mobile | `Sheet side="left"` trong `AppShell` | Drawer tự viết |
| Thông báo kết quả hành động | `toast.success()` / `toast.error()` từ `sonner` | State `toast` tự quản |
| Lỗi tải dữ liệu cả trang | `<Alert variant="destructive">` | Toast |
| Lỗi validate trong form | Chữ `text-danger` + `role="alert"` ngay dưới field | Toast |
| Đang tải một khối | `Skeleton` | Spinner toàn trang |
| Danh sách rỗng | `EmptyState` | Bảng trống không lời giải thích |

- Chỉ mount **một** `<Toaster />` (đã có trong `App.tsx`).
- Dialog / Sheet luôn có `DialogTitle` / `SheetTitle`; nếu không muốn hiển thị thì thêm class `sr-only`, không xoá. Mỗi dialog có `DialogDescription` (có thể `sr-only`).
- Nút hành động chính của dialog đặt trong `DialogFooter`.

---

## 7. Accessibility (bắt buộc)

1. Mọi control tương tác là `button`/`a`/primitive Radix. **Không** gắn `onClick` lên `div`/`span`/`tr` mà không có phương án bàn phím. Ngoại lệ: hàng bảng mở rộng ở Giám sát thiết bị (đã có nút "Chi tiết" thay thế).
2. Nút chỉ có icon → `aria-label`. Icon trang trí → `aria-hidden`.
3. Input có `id` và được nối với `Label` qua `Field htmlFor`.
4. Không tắt focus ring. Focus dùng `focus-visible:ring-[3px] focus-visible:ring-ring` (đã có sẵn trong primitive).
5. Trạng thái không chỉ biểu đạt bằng màu: badge luôn có chữ; máy mất dữ liệu dùng vòng rỗng thay vì chấm đặc.
6. Mục điều hướng đang chọn dùng `aria-current="page"`.

---

## 8. Responsive, quy ước code & đặt tên

**Responsive:** mobile-first, dùng breakpoint Tailwind (`sm` 640 · `md` 768 · `lg` 1024 · `xl` 1280). Sidebar hiện từ `md`; layout hai cột bật từ `lg`/`xl`. Bảng đặt `min-w-*` trên `<Table>` để cuộn ngang trên mobile, không ép co cột. Chỉ dùng `window.matchMedia` khi bắt buộc phải xử lý trong JS, với query lấy từ `lib/constants`. Cấm viết `@media` trong CSS cho component.

**CSS:** không thêm file `.css` mới, không viết class CSS tuỳ biến. `index.css` chỉ chứa token, `@theme`, `@layer base`.

**className:** luôn ghép bằng `cn()` khi có điều kiện, không nối chuỗi template. Giá trị tuỳ ý (`text-[13px]`, `tracking-[-.8px]`) chỉ dùng để khớp thiết kế typographic; nếu một giá trị lặp lại ≥ 3 nơi → đưa vào component hoặc token.

**Đặt tên:**
- Component `PascalCase`, file trùng tên component (`StatusBadge.tsx`); file trong `ui/` theo shadcn (`kebab-case.tsx`).
- Hook `useXxx`, handler `onXxx` (props) / động từ (`openAlert`, `assignWork`) trong workspace.
- Props boolean dạng tính từ: `disabled`, `highlighted`, `wide`. Không dùng `isXxx` cho props.

**Ngôn ngữ:** chữ hiển thị tiếng Việt có dấu; comment tiếng Việt; tên biến/hàm tiếng Anh.

**Icon:** chỉ `lucide-react`. Kích thước mặc định do primitive quyết định (`size-4`); muốn khác thì dùng class `size-*`, không dùng prop `size={…}`.

---

## 9. Checklist review

- [ ] Không có mã màu thô / màu palette Tailwind mặc định (`grep -rnE "#[0-9a-fA-F]{3,6}|(bg|text|border)-(red|yellow|green|gray|slate)-" src --include=*.tsx` phải rỗng ngoài `index.css`).
- [ ] Không có file `.css` mới, không `style={{…}}` cho màu/kích thước.
- [ ] Trạng thái hiển thị qua `StatusBadge` / `lib/status`.
- [ ] className trên primitive ở `features/` chỉ là bố cục.
- [ ] Biến thể mới (nếu có) được thêm vào `cva` của primitive và ghi vào bảng ở mục 3.
- [ ] Input có `Field` + `id`; nút icon có `aria-label`; dialog có title.
- [ ] Phản hồi hành động dùng `toast`, lỗi trang dùng `Alert`.
- [ ] Không import chéo giữa các feature (trừ `features/shared`).
- [ ] `npm run build` qua, không cảnh báo mới trong console trình duyệt.
- [ ] Đã xem ở 390px và ≥ 1280px.
