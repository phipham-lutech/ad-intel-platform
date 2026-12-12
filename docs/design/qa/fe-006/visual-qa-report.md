# Visual QA — FE-006 Sức khỏe dữ liệu

- Ngày: 2026-12-13
- Route: `/health` và `/health?platform=meta`
- Công cụ: Playwright (Chromium headless shell), ảnh chụp thật từ `vite` dev server với MSW mock
  (`createDataHealthHandlers`), font đã tải xong trước khi chụp
- Viewport: 1440×900, 1024×768 (bắt buộc); 390×844 (tham khảo, task chỉ yêu cầu 390 cho Overview).
  Ảnh chụp toàn trang bằng cách nới chiều cao viewport theo `scrollHeight`
- Số lượt: 2 (pass1 = trước khi sửa, pass2 = sau khi sửa)

| Route                   | Viewport | Ảnh pass1                  | Ảnh pass2                  |
| ----------------------- | -------- | -------------------------- | -------------------------- |
| `/health`               | 1440     | health-1440-pass1.png      | health-1440-pass2.png      |
| `/health`               | 1024     | health-1024-pass1.png      | health-1024-pass2.png      |
| `/health`               | 390      | health-390-pass1.png       | health-390-pass2.png       |
| `/health?platform=meta` | 1440     | health-meta-1440-pass1.png | health-meta-1440-pass2.png |

Đo bằng script: `document.documentElement.scrollWidth` so với viewport, và `scrollWidth/clientWidth` của khung bảng.

## Lỗi tìm thấy và xử lý

1. **P1 · Trang ở 390px.** Pass1 `docW = 853 > 390`, cả trang cuộn ngang. Nhãn giờ của heatmap
   (`position:absolute`) thoát khỏi khung `overflow-x-auto` không có `position`.
   Sửa: khung heatmap thêm `relative`. **Đã sửa, pass2 `docW = 390`.**
2. **P1 · Tabs cảnh báo ở 390px.** Tablist tràn ra ngoài panel (tab "FX provisional" ở x = 915).
   Sửa: tablist `min-w-0 overflow-x-auto`, tab `shrink-0 whitespace-nowrap`. **Đã sửa, tab cuộn trong panel.**
3. **P1 · Bảng cảnh báo ở 1024px.** Khung bảng `scrollWidth 968 > clientWidth 926`; cột Hành động bị cắt,
   nút "Xử lý trong Cài đặt" không thấy được. Sửa: chi tiết `ref` cắt ở 220px dưới `xl`, 360px từ `xl`.
   **Đã sửa, pass2 926 = 926, nút hiện đủ.**
4. **P2 · Tabs cảnh báo ở 1024px.** Nhãn tab xuống 2–3 dòng ("Untracked / Ad / Account"), lệch với số đếm.
   Sửa: `whitespace-nowrap`. **Đã sửa, một dòng.**
5. **P2 · Cột "giờ cần chú ý" của heatmap ở 1440px.** "1 giờ cần / chú ý" xuống 2 dòng, dòng heatmap cao gấp đôi.
   Sửa: cột `w-28 whitespace-nowrap`. **Đã sửa, pass2 một dòng.**
6. **P3 · Tiêu đề cột cuối heatmap.** `sr-only` đọc là "Ad Account", trùng cột đầu.
   Sửa: đổi thành "Số giờ cần chú ý". **Đã sửa.**

## Kiểm tra các sửa từ review

- Meta trang tách cửa sổ: "Cảnh báo đang mở · Gap trong 7 ngày" và "Heatmap 48 giờ · UTC+7" (thấy trong mọi ảnh pass2).
- `platform=meta` (health-meta-1440-pass2.png): Untracked Ad Account về 0 vì alert có
  `ref.platform = tiktok`; dòng ghi chú
  "Orphan Campaign, Unmapped Campaign, FX provisional và Enrichment không lọc theo Ad Platform" hiện ngay dưới strip;
  heatmap chỉ còn 2 Ad Account Meta.

## Còn lại

- P3 (390px, ngoài yêu cầu): bảng cảnh báo và heatmap cuộn ngang bên trong panel; chỉ thấy cột Loại và Đối tượng,
  heatmap thấy khoảng 12 giờ đầu. Không có gợi ý cuộn. Chấp nhận cho màn hình vận hành dùng trên desktop.
- Chưa chụp trạng thái loading, error, empty và dialog Nhả lô; các trạng thái này có test Vitest nhưng chưa có ảnh.
- Chưa kiểm bàn phím và screen reader thật; chưa kiểm dark mode.
- Ảnh dùng dữ liệu mock, chưa chạy với API thật.
- Mục deferred: DEF-059 đến DEF-062 trong `docs/backlog/deferred-issues.json`.
