# Visual QA FE-004: Creatives và Creative detail

- Công cụ: Playwright (Chromium headless) trên Vite dev server với MSW mock API, dữ liệu mock có trạng thái.
- Viewport: 1440x900 và 1024x768. Màn hình mobile ngoài phạm vi (spec §13: mobile chỉ cần Overview).
- Ảnh: thư mục này, 3 lượt sửa và chụp lại.

| Route / trạng thái | 1440 | 1024 |
|---|---|---|
| `/creatives` (bảng) | creatives-table-1440.png | creatives-table-1024.png |
| `/creatives?platform=tiktok` (có cột Hook Rate) | creatives-table-tiktok-1440.png | creatives-table-tiktok-1024.png |
| `/creatives` (lưới) | creatives-grid-1440.png | creatives-grid-1024.png |
| Chọn 2 creative và hộp thoại gộp | creatives-merge-dialog-1440.png | creatives-merge-dialog-1024.png |
| Trạng thái rỗng | creatives-empty-1440.png | creatives-empty-1024.png |
| `/creatives/:id` | creative-detail-1440.png | creative-detail-1024.png |
| `/creatives/:id` sửa Attribute (Xác nhận, ô trống) | creative-detail-edit-1440.png | creative-detail-edit-1024.png |
| Lọc Attribute với giá trị nhập tự do | creatives-attribute-filter-1440.png | creatives-attribute-filter-1024.png |

## Lỗi tìm thấy và xử lý

| Mức | Vị trí | Bằng chứng | Xử lý |
|---|---|---|---|
| P1 | Bảng 1440 | Cột Attribute bị cắt ở mép phải (chip "+8") | Chỉ 1 chip kèm "+N", tên tối đa 220px |
| | | | scrollWidth = clientWidth = 1158 |
| P1 | Lưới | Thumbnail tỉ lệ 4:5 quá lớn, mỗi hàng gần cả màn hình | Thumbnail vuông, 4 cột ở 1024, 6 cột ở 1440 |
| P1 | Chi tiết 1024 | Panel Preview chiếm cả chiều ngang, trống | Cột preview 17rem từ breakpoint lg |
| P2 | Chi tiết, bảng Evaluation 1024 | Cột Peer và Ngày bị cắt | Bỏ hai cột này khỏi bảng |
| P2 | Nút gộp | Hiện "Gộp 0 creative" khi chưa chọn | Chưa chọn thì chỉ ghi "Gộp creative" |
| P2 | Trạng thái rỗng | Hiện phân trang "0-0" | Ẩn phân trang khi không có dòng ở trang đầu |
| P2 | Ô giá trị Attribute (lượt 3) | Tam giác datalist mặc định của Chromium lệch với chevron | Ẩn chỉ báo datalist |

## Lượt 3 (sau commit a6a9712)

- Chụp lại trạng thái sửa Attribute: ô "Xác nhận" (đã tick ở Format) và gợi ý khi xóa trống giá trị CTA.
  Bảng Attribute không tràn: scrollWidth = clientWidth (870 ở 1440, 638 ở 1024).
- Ô giá trị lọc Attribute là input tự do có gợi ý; lọc `hook_type = story` cho 5 dòng.
  Trang không cuộn ngang ở cả hai viewport (scrollWidth = innerWidth).

## Còn lại

- 1024: bảng danh sách cuộn ngang (scrollWidth 1057 > clientWidth 926), cột Creative cố định bên trái.
  Theo design brief (§7) đây là hành vi chấp nhận được.
- Ảnh fullPage của trang chi tiết: nền sidebar dừng ở 900px do sidebar `h-screen` sticky của app shell (FE-001),
  không thuộc task này.
- Chưa đo bằng công cụ: contrast chữ chip nguồn Attribute, hoạt động với screen reader.
  Bàn phím: hàng bảng, lưới, dialog dùng component nền FE-001 đã có test.
- Thumbnail là ảnh SVG sinh trong mock, chưa kiểm với ảnh thật và tỉ lệ 9:16.
- Danh sách gợi ý datalist chỉ hiện khi focus; ảnh headless không chụp được popup gợi ý.
