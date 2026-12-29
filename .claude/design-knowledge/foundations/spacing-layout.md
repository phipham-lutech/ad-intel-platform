# Spacing and Layout

## Principles
- Adopt a base spacing unit and a limited scale.
- Align page regions to shared anchors.
- Use consistent page gutters and section gaps.
- Define navigation and content widths intentionally.
- Prefer responsive grid/flex constraints over brittle absolute positioning.
- Avoid nesting containers and cards without a clear grouping need.

## Starter spacing scale
4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 px.

## Layout decisions to document
- App shell: sidebar nằm trên nền trang + một tấm trắng chứa đầu trang và nội dung cuộn. Đầu trang không có bộ lọc;
  bộ lọc nằm trong màn (`ListToolbar`).
- Sidebar width / collapsed width: 236px / 76px (thu gọn tự động ở 1024–1279px, có nút thu gọn thủ công).
- Header height: 72px.
- Main content max width: không giới hạn tới 1920px (bảng cần chiều ngang); trên 1920 giới hạn 1920 và căn giữa.
- Default page padding: 28px (≥1024), 16px (<1024).
- Khoảng cách giữa các khối trang: 24px; trong panel: 16px padding, 12px giữa các phần tử.
- Radius: 20px tấm nội dung/dialog/drawer, 14px panel, 10px input/nút, 7px badge, 3px khối.
- Elevation: panel không shadow; menu/popover `--shadow-menu`; dialog/drawer `--shadow-dialog`.
- Breakpoints: 1024 / 1280 / 1440 / 1920.
- Table overflow strategy: cuộn ngang trong panel, cột đầu (checkbox + tên) dính trái, header dính trên; dòng 48px.
- Mobile navigation behavior: <1024 sidebar thành drawer mở bằng nút menu; chỉ Overview được tối ưu cho mobile.
