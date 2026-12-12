# Visual QA FE-005 Insights + Lift

- Route: `/insights`, mock API (MSW), Chromium headless, viewport 1440x900 and 1024x768
- Ảnh: `insights-1440.png`, `insights-1024.png`, `insights-drawer-1440.png`, `insights-drawer-1024.png`, `lift-platform-only-1440.png`, `lift-platform-only-1024.png`
- Overview 390 không áp dụng cho task này (chỉ trang Insights); mobile 390 của Insights không chụp.

## Đã đo

- `document.documentElement.scrollWidth` bằng chiều rộng viewport ở cả 1440 và 1024 (không tràn ngang trang).
- Console không có lỗi ở cả hai viewport.

## Lỗi tìm thấy và đã xử lý

| Mức | Vị trí | Bằng chứng | Xử lý |
|---|---|---|---|
| P1 | Bảng Lift ở 1024 | Cột Khoảng tin cậy nằm ngoài vùng nhìn thấy, phải cuộn ngang mới thấy | Đưa Lift và Khoảng tin cậy ngay sau Thuộc tính, gộp Win Rate có/không và OS/Ad Platform |
| P2 | Hàng Insight ở 1024 | Dấu "·" mồ côi cuối dòng metadata khi xuống dòng | Bỏ dấu phân cách, dùng khoảng cách |

## Còn lại

- Ở 1024 bảng Lift vẫn cuộn ngang trong khung để xem App, OS/Ad Platform, Cohort; Lift và CI nhìn thấy không cần cuộn.
- Ngày tạo Insight xuống dòng riêng ở 1024 khi câu nhận định dài.
- Chưa kiểm bằng screen reader; kiểm bàn phím chỉ qua test Testing Library (tab, nút duyệt/bỏ, drawer, dialog).
- Ảnh chụp fullPage làm nền sidebar dừng ở 900px, do cách chụp, không phải lỗi giao diện.
- Số liệu và Insight lấy từ mock, chưa đối chiếu với API thật.
