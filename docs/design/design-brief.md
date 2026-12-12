# Design Brief — AdIntel MVP

- Ngày: 2026-12-13 · Trạng thái: proposed (chờ duyệt qua prototype)
- Nguồn: spec `docs/specs/2026-12-13-adintel-mvp-design.md` §13, ảnh tham chiếu analytics dashboard, logo công ty
- Ghi chú: thư mục `templates/` mà skill nhắc tới chưa tồn tại; brief viết theo đúng mục output của skill.

## 1. Bối cảnh

- Loại: data-heavy operations, công cụ nội bộ. Kiểu dùng: monitoring hằng ngày + exploratory khi đào vào Campaign/
  Creative.
- Người dùng: UA operator/media buyer (chuyên gia, dùng nhiều lần/ngày, màn hình desktop 1440–1920), admin (cấu hình,
  ít dùng), viewer (quản lý, xem số).
- Rủi ro: số liệu tiền; quyết định scale/cắt ngân sách dựa trên Label. Sai hiển thị (Pending hiện thành 0, so chéo nền
  tảng) gây quyết định sai.

## 2. Việc chính (theo tần suất)

1. Quét xem hôm nay Campaign/Creative nào đổi Label, Spend có bất thường không.
2. So sánh Campaign trong cùng App/OS/Ad Platform theo Spend, CPI, ROAS D7, Score; lọc theo Label.
3. Đào một Campaign: Gate nào trượt, Cohort curve, xu hướng, Creative con, Recommendation của AI.
4. Duyệt Insight (Lift) do AI đề xuất.
5. Xử lý cảnh báo dữ liệu (Gap, Anomaly Hold, Unmapped/Orphan Campaign).
6. (Admin) Kết nối nguồn, Formula Version, User/Role/Permission matrix.

## 3. Thứ bậc thông tin

| Mức | Nội dung |
|---|---|
| Luôn thấy | Bộ lọc toàn cục (App, OS, Ad Platform, khoảng ngày), Label, Spend, CPI, ROAS D7, Score, cảnh báo Data Trust thấp |
| Một cú click | Gate chi tiết, Component Score, Cohort curve, Creative con, Recommendation |
| Ẩn tới khi cần | Raw ID, Formula Version đang dùng, nguồn Attribute, lịch sử Label, audit |

Hành động chính mỗi màn: Overview → không có (màn đọc); Campaign detail → "Recommendation"; Insights → "Confirm";
Data Health → "Release" Anomaly Hold; Permission matrix → "Save" (Step-up Auth).

## 4. Hướng thiết kế

- **Density: compact-balanced.** Bảng compact (dòng 40px, chữ 13px), vùng KPI và tiêu đề balanced. Lý do: người dùng
  chuyên gia cần quét so sánh nhiều dòng; KPI cần đọc trong 1 giây.
- **Tone: enterprise, technical, trung tính.** Màu thương hiệu chỉ cho hành động, trạng thái active và series chính
  của biểu đồ; còn lại là nền trung tính xanh-xám.
- **Layout: navigation shell + table-first.** Sidebar trái cố định, header lọc dính trên đầu, nội dung fluid (không
  giới hạn max-width dưới 1920px) vì bảng nhiều cột cần chiều ngang.
- **Nhấn mạnh bằng: typography số + căn cột + màu trạng thái.** Không gradient, không card lồng card, không blob.
- **Ít chữ:** nhãn 1–2 từ; giải thích đặt trong tooltip (icon ⓘ) hoặc trang chi tiết; không câu dẫn ở đầu trang;
  thuật ngữ & tên chỉ số tiếng Anh, khung giao diện tiếng Việt.

## 5. Học gì từ ảnh tham chiếu, không chép gì

Học:
- KPI strip là **một dải viền chung chia cột bằng divider**, không 6 card rời — gọn, dễ so.
- Mỗi KPI: nhãn nhỏ → số lớn → dòng so sánh nhỏ (vs kỳ trước) có màu tăng/giảm.
- Sidebar nền sáng, mục active có nền nhạt + vạch trái màu thương hiệu.
- Tabs ngay trên bảng; Filter / Sort / Export gom về phải cùng hàng tabs.
- Status pill nhỏ trong cột cuối; checkbox chọn dòng; menu "…" cho thao tác dòng.

Không chép:
- Thẻ quảng cáo "Upgrade Plan", widget "user per minute", cờ quốc gia, nền chấm bi sau biểu đồ.
- Pill trạng thái nhiều màu không có quy ước (High/Optimal/Success) — ở đây chỉ 5 Label có định nghĩa.
- Biểu đồ đường nhọn chồng 2 series cùng tông — dùng tông tách biệt rõ và có legend.

## 6. Bố cục & component

```
┌ Sidebar 232 ─┬ Header 56: [App ▾][OS ▾][Platform ▾][Date range ▾]          [Data Trust ●][🔔][avatar] ┐
│ logo         ├──────────────────────────────────────────────────────────────────────────────────────┤
│ Overview     │ Page title (20/600) · meta nhỏ                                    [action phụ][primary] │
│ Campaigns    │ KPI strip (1 hàng, 6 ô)                                                               │
│ Creatives    │ [Chart chính 2/3]                         [Chart phụ / danh sách 1/3]                 │
│ Insights     │ Tabs Label | count        ……………………………… Search · Filter · Columns · Export              │
│ Data Health ③│ Table (sticky header, cột số căn phải, tabular-nums)                                   │
│ ──────       │ Pagination                                                                              │
│ Settings     │                                                                                         │
│ user         │                                                                                         │
└──────────────┴──────────────────────────────────────────────────────────────────────────────────────┘
```

- Component dùng thật: Sidebar nav, FilterBar (select, date range), KpiStrip, ChartPanel, Tabs, DataTable,
  LabelBadge, GateChecklist (5 icon ✓/✗/– kèm tooltip), ScoreBar, TrustDot, Drawer (chi tiết nhanh), Dialog (xác
  nhận, Step-up Auth), Toast, EmptyState, Skeleton.
- Panel: chỉ dùng viền 1px + nền trắng, bo 8px, không shadow; shadow chỉ cho overlay (menu, dialog, drawer).

## 7. Tương tác & responsive

- Bộ lọc toàn cục lưu trên URL (chia sẻ link được) và giữ khi đổi trang.
- Click dòng bảng → trang chi tiết; ô Gate hover → tooltip nêu ngưỡng và giá trị.
- Pending hiển thị "—" màu muted + tooltip "Pending", **không bao giờ** hiển thị 0.
- Hook Rate chỉ hiện khi lọc một Ad Platform; khi "All platforms" cột bị ẩn kèm tooltip lý do (không so chéo).
- Breakpoint: ≥ 1280 đầy đủ; 1024–1279 sidebar thu về 64 (icon + tooltip), KPI strip 3×2; < 1024 chỉ Overview
  (KPI 2 cột, chart full width), bảng cuộn ngang có cột tên cố định.

## 8. Accessibility

- Contrast chữ ≥ 4.5:1 (đã đo token, xem `color-system.md`); màu nhạt #77C3FC chỉ làm fill biểu đồ, không làm chữ.
- Label/Gate luôn có chữ hoặc icon kèm màu, không dùng màu đơn thuần.
- Focus ring 2px màu primary, offset 2px; mọi control bàn phím được; icon-only có `aria-label` + tooltip.
- Tôn trọng `prefers-reduced-motion`.

## 9. Giả định / câu hỏi mở

- Chỉ light theme ở MVP (dark mode chưa cần).
- Logo dạng khối vuông xanh dùng làm mark trên sidebar; chưa có wordmark → tạm dùng chữ "AdIntel".
- Màu 3 Ad Platform trong biểu đồ dùng palette trung tính-phân biệt (không dùng màu thương hiệu của Meta/Google/TikTok).

## 10. Rủi ro hình ảnh cần kiểm qua screenshot

- Bảng Campaign 10+ cột ở 1440px có tràn không.
- Be Vietnam Pro có hỗ trợ `tnum` (số đều cột) không.
- Tên Campaign dài (80+ ký tự) cắt gọn có giữ đọc được.
- 3 tông xanh của logo đặt cạnh nhau trong biểu đồ có phân biệt được không.
