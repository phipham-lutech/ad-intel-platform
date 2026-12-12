# Visual QA FE-007 — Cài đặt: Kết nối, Apps, Naming, Formula, FX

- Ngày: 2026-12-13
- Công cụ: Playwright (Chromium headless) chụp từ vite dev server có MSW (`/settings/<mục>`)
- Viewport: 1440x900, 1024x768; thêm 390x844 để kiểm tràn ngang (không bắt buộc cho màn Cài đặt)
- Ảnh: `<mục>-1440.png`, `<mục>-1024.png` cho connections, apps, naming, formula, fx; `connections-drawer-*`, `formula-drawer-*`

## Đo được

- `document.scrollWidth == clientWidth` ở cả 5 route và 2 drawer, tại 1440, 1024 và 390
- Console không có lỗi ở cả ba viewport

## Lỗi tìm thấy và đã xử lý (lượt 1 → lượt 2)

| Mức | Vị trí                       | Bằng chứng                                                          | Xử lý                                                                                                                       |
| --- | ---------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| P1  | Formula · bảng version, 1024 | Cột Thao tác (Kích hoạt, nhân bản) bị cắt, phải cuộn ngang mới thấy | Bỏ cột "Kích hoạt lúc" thành dòng phụ dưới trạng thái, trọng số xuống 2 dòng, nút "Nhân bản" ngắn hơn; chụp lại thấy đủ nút |
| P2  | Naming · panel Thử tên, 1440 | Select Version lệch hàng với ô Tên mẫu do dòng gợi ý                | Căn `items-start`, nút Thử cách đỉnh 22px; chụp lại                                                                         |

## Còn lại

- Bảng FX 40 dòng mock cuộn trong khung 70vh của DataTable; chưa kiểm với dữ liệu thật
- 390px chỉ kiểm tràn ngang, chưa rà từng màn bằng mắt ngoài Naming
- Chưa kiểm bằng screen reader; kiểm bàn phím chỉ qua test Vitest (drawer, dialog, form)
