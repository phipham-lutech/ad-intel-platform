# Visual QA — Prototype AdIntel MVP

- Ngày: 2026-12-13
- Công cụ: Playwright (Chromium), ảnh chụp thật, phục vụ qua `python3 -m http.server 4173` trong `docs/design/prototype/`
- Ảnh: `docs/design/prototype/.screenshots/` (không commit)
- Số lượt: 2 lượt sửa + chụp lại

| Route | Viewport | Ảnh |
|---|---|---|
| `#/overview` | 1440×900, 390×844 | overview-1440.png, overview-390-pass2.png |
| `#/campaigns` | 1440×900 | campaigns-1440.png, campaigns-1440-pass2.png |
| `#/campaigns/c2` | 1440×900 | campaign-detail-1440.png, campaign-detail-1440-pass2.png |
| `#/insights` | 1440×900 | insights-1440.png |
| `#/health` | 1440×900 | health-1440.png |
| `#/settings` (+ grant/revoke + Step-up) | 1440×900 | settings-1440.png, settings-stepup-1440.png |

## Lỗi tìm thấy & xử lý

| Mức | Vị trí | Bằng chứng | Xử lý |
|---|---|---|---|
| P0 | Mọi route (mobile) | Dialog Step-up còn che Overview sau khi rời Settings | Xóa overlay/toast khi đổi route — **đã sửa, đã chụp lại** |
| P1 | Campaign detail · Gợi ý AI | Gợi ý ghi "ROAS D7 51.2%, CPI $0.92" trong khi KPI của campaign là 90.8% / $3.14 | Gợi ý, verdict và Cohort curve lấy số từ chính campaign — **đã sửa** |
| P1 | Campaigns · bảng 1440px | Cột Label bị đẩy ra ngoài, Trust bị cắt (scrollWidth 1234 > 1158) | Đưa Label lên cạnh tên, padding ô 12→10px, tên 250px — **đã sửa, scrollWidth = clientWidth** |
| P1 | Header ≥1024px | Nút menu (hamburger) hiện trên desktop do `.btn` ghi đè `display` | Tăng độ ưu tiên selector — **đã sửa** |
| P1 | Header 390px | 4 bộ lọc tràn ngang, bị cắt | Header xuống 2 dòng, mỗi select 50% — **đã sửa, docW = 390** |
| P2 | Overview · sidebar | Nền trắng sidebar dừng ở 900px khi trang dài | Vẽ nền sidebar ở `.shell` — **đã sửa** |
| P2 | Campaign detail · Gợi ý AI | Dấu "•" của dòng đầu tách riêng một dòng | Đổi bullet sang `position:absolute` — **đã sửa** |
| P2 | Campaign detail · bảng Creatives | Cờ PLATFORM bị cắt ở mép phải | Chuyển thành chữ "platform-only" ở dòng phụ — **đã sửa** |
| P2 | Overview · legend biểu đồ ở 390px | Legend bị ép chữ trong panel-head | `panel-head` wrap trên mobile — **đã sửa** |

## Còn lại (chấp nhận cho prototype)

- P3: select khoảng ngày ở 390px cắt chữ "30 ngày · 13/11–12/". Bản thật sẽ dùng date-range picker riêng.
- P3: badge `underperform` sát mép phải bảng Creatives trong trang chi tiết Campaign.
- Chưa kiểm: `#/creatives` ở 1440 bằng ảnh, tablet 1024px, bàn phím/screen reader đầy đủ. Be Vietnam Pro hiển thị số đều cột
  (quan sát trên ảnh các cột số thẳng hàng), nhưng chưa đo `tnum` bằng công cụ.
- Favicon 404 trong console (không ảnh hưởng).
