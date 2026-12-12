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
- App shell: sidebar trái cố định + header lọc dính + vùng nội dung cuộn.
- Sidebar width / collapsed width: 232px / 64px (thu gọn tự động ở 1024–1279px, có nút thu gọn thủ công).
- Header height: 56px.
- Main content max width: không giới hạn tới 1920px (bảng cần chiều ngang); trên 1920 giới hạn 1920 và căn giữa.
- Default page padding: 24px (≥1280), 16px (<1280).
- Khoảng cách giữa các khối trang: 16px; trong panel: 16px padding, 12px giữa các phần tử.
- Radius: 8px panel/dialog, 6px input/nút, 4px badge. Không bo lớn hơn.
- Elevation: panel không shadow (chỉ viền); menu/popover `0 4px 12px rgb(17 26 46 / 0.08)`; dialog/drawer
  `0 12px 32px rgb(17 26 46 / 0.16)`.
- Breakpoints: 1024 / 1280 / 1440 / 1920.
- Table overflow strategy: cuộn ngang trong panel, cột đầu (checkbox + tên) dính trái, header dính trên; dòng 40px.
- Mobile navigation behavior: <1024 sidebar thành drawer mở bằng nút menu; chỉ Overview được tối ưu cho mobile.
