# Component Guidelines

Document the components that are actually used in the product. Avoid designing a component catalog for its own sake.

## Buttons
- Define primary, secondary, tertiary/ghost, and destructive variants.
- One visually dominant primary action per local decision area where possible.
- Include hover, focus-visible, active, disabled, and loading states.
- Use labels that describe the action.

## Forms
- Keep labels persistent; do not rely on placeholders as labels.
- Place validation feedback close to the relevant field.
- Explain errors in actionable language.
- Group related fields and preserve a predictable tab order.

## Tables
- Align numeric columns consistently.
- Keep row actions discoverable without overwhelming the row.
- Define sorting, selection, pagination, empty, loading, and error behavior.
- Provide a deliberate small-screen strategy.
- Scrolling (Ads Analytics rule, built into `DataTable`): a list never scrolls down inside itself; the page is the only
  vertical scroll, and the table header sticks under the page header (`--sticky-top`). Page long lists: server paging
  through `pagination`, or `pageSize` when every row is already loaded. Only a table too wide for its frame scrolls
  sideways; its header then does not stick.
- Column spacing (Ads Analytics rule, enforced by `DataTable` `layout="even"` via `useEvenColumns`):
  - Measure each column's real content width, then lay the table out with `table-layout: fixed`.
  - Left inset of the first column = right inset of the last column = 12px, aligned with toolbar and pagination.
  - All remaining width is divided into equal gaps between neighbouring columns, with no upper cap. No column (and no
    trailing area after the last column) may absorb the slack on its own.
  - Minimum gap is 24px. When the content no longer fits, the `grow` column (name, max 480px) shrinks to 180px and
    truncates; set `growMinWidth` to keep long names wider, up to 30% of the table. Beyond that the table scrolls horizontally with the name column pinned.
  - Do not give columns fixed widths (`w-[...]`) to "balance" a table; the layout ignores them.

## Cards and panels
- Use cards when they represent a meaningful unit or interaction boundary.
- Do not wrap every section in a card by default.
- Establish a clear distinction between page surface, panel surface, and overlay.

## Dialogs and popovers
- Use dialogs for focused tasks that require attention.
- Use popovers for contextual, lightweight controls.
- Define dismissal, focus management, keyboard behavior, and mobile fallback.

## Project component inventory
Chưa có code; danh sách dự kiến cho MVP (đường dẫn source thêm khi hiện thực trong `Frontend/`):

| Component | Dùng khi | Không dùng khi |
|---|---|---|
| AppShell (Sidebar + Header) | Mọi trang sau đăng nhập | Trang login, cài 2FA |
| ListToolbar | Bộ lọc đầy đủ của một màn, ngay trên dữ liệu: tìm, Label, App, OS, Ad Platform, ngày; lưu trên URL | Đầu trang hoặc sidebar; màn mà bộ lọc không có tác dụng |
| KpiStrip | 4–6 số tổng quan đọc nhanh, chung một dải nền `--wash`; `leadFirst` cho ô chính nền xanh | Hơn 6 số hoặc số không so sánh được |
| ChartPanel | Một biểu đồ có tiêu đề, legend, trạng thái loading/empty | Trang trí; dữ liệu < 3 điểm (dùng số) |
| DataTable | Danh sách so sánh nhiều chỉ số, sort/lọc/phân trang | Hiển thị 1–3 giá trị (dùng danh sách đơn) |
| Tabs | Chia một tập dữ liệu theo Label/trạng thái, có số đếm | Điều hướng giữa trang khác nhau |
| LabelBadge | Hiện 1 trong 5 Label: chữ cạnh khối màu | Trạng thái khác (dùng StatusDot) |
| GateChecklist | 5 Gate thành 5 ô ✓/✗/– kèm tooltip ngưỡng & giá trị | Ngoài Evaluation |
| ScoreBar | Score 0–100 dạng số + 5 bậc khối | Chỉ số không có thang 0–100 |
| TrustDot | Data Trust: chấm màu + số, tooltip 3 thành phần | — |
| PendingValue | Hiển thị "—" + tooltip cho giá trị Pending | Giá trị bằng 0 thật (hiện 0) |
| Drawer | Xem nhanh chi tiết mà không rời bảng | Luồng nhiều bước (dùng trang) |
| Dialog | Xác nhận thao tác khó đảo ngược, Step-up Auth | Thông báo thường (dùng Toast) |
| Toast | Kết quả ngắn không cần thao tác | Lỗi cần xử lý (dùng banner/inline) |
| EmptyState / Skeleton / ErrorState | Mọi panel có dữ liệu | — |
