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
| FilterBar | Lọc toàn cục App/OS/Platform/ngày, lưu trên URL | Lọc cục bộ của một bảng (dùng toolbar bảng) |
| KpiStrip | 4–6 số tổng quan đọc nhanh, chung một viền, chia cột bằng divider | Hơn 6 số hoặc số không so sánh được |
| ChartPanel | Một biểu đồ có tiêu đề, legend, trạng thái loading/empty | Trang trí; dữ liệu < 3 điểm (dùng số) |
| DataTable | Danh sách so sánh nhiều chỉ số, sort/lọc/phân trang | Hiển thị 1–3 giá trị (dùng danh sách đơn) |
| Tabs | Chia một tập dữ liệu theo Label/trạng thái, có số đếm | Điều hướng giữa trang khác nhau |
| LabelBadge | Hiện 1 trong 5 Label | Trạng thái khác (dùng StatusDot) |
| GateChecklist | 5 Gate ✓/✗/– kèm tooltip ngưỡng & giá trị | Ngoài Evaluation |
| ScoreBar | Score 0–100 dạng số + thanh mảnh | Chỉ số không có thang 0–100 |
| TrustDot | Data Trust: chấm màu + số, tooltip 3 thành phần | — |
| PendingValue | Hiển thị "—" + tooltip cho giá trị Pending | Giá trị bằng 0 thật (hiện 0) |
| Drawer | Xem nhanh chi tiết mà không rời bảng | Luồng nhiều bước (dùng trang) |
| Dialog | Xác nhận thao tác khó đảo ngược, Step-up Auth | Thông báo thường (dùng Toast) |
| Toast | Kết quả ngắn không cần thao tác | Lỗi cần xử lý (dùng banner/inline) |
| EmptyState / Skeleton / ErrorState | Mọi panel có dữ liệu | — |
