# Campaign drawer, tab Chi tiết: bố cục lại

Ngày: 2026-12-17. Người dùng: Media Buyer, UA Lead. Bổ sung cho `2026-12-16-campaign-drawer-creatives-spec.md`.

## Vấn đề

- Bảng "Số liệu theo ngày" và "Theo quốc gia" có 18–19 cột, tràn ngang trong drawer (1120px) và trên tablet/mobile.
  Bảng quốc gia liệt kê hàng chục nước $0 Spend trong một khung cuộn dọc riêng.
- Biểu đồ Velocity chỉ có cột và đường, người xem không biết đọc thế nào là tốt hay xấu.
- Gate chỉ có tên (Days, Spend…) và số thực tế/ngưỡng, không giải thích.
- Creatives và Recommendation bị ép nửa chiều rộng, tên Creative bị cắt.

## Bố cục (từ trên xuống)

1. Số liệu theo ngày — một hàng.
2. Theo quốc gia — một hàng.
3. Cohort ROAS | Velocity · ROAS D7 — hai cột từ container 4xl, căn trên (không kéo giãn chiều cao).
4. Gates | Score — hai cột từ container 4xl.
5. Creatives — một hàng, thêm cột Impr, CTR, IPM, Score.
6. Recommendation — một hàng.

## Bảng số liệu (ngày và quốc gia)

- Không scroll ngang. Bảng đo bề rộng container; nếu tràn, ẩn dần cột theo thứ tự ưu tiên thấp nhất trước:
  Spend > ROAS Dn > ROAS D0 > Installs > CPI > Doanh thu Dn > CTR > IPM/Meta báo > Doanh thu D0 > CPM > Impr > Tuổi >
  Clicks. Cột đầu (Ngày/Quốc gia) luôn hiện. Header nhóm (Delivery, Install, D0, Dn) tính lại colSpan theo cột đang hiện.
- Ads/IAP/Sub không nằm trong bảng; mỗi dòng có nút mở rộng (chevron, `aria-expanded`) hiện đủ mọi chỉ số theo 4 nhóm,
  gồm cả cột đang bị ẩn. Bấm cả dòng cũng mở rộng.
- Mặc định sort Spend giảm dần. Mọi cột có nút sort (icon ArrowUpDown/ArrowUp/ArrowDown, `aria-sort`). Bấm cột mới:
  số → giảm dần, Quốc gia → A–Z, Ngày → mới nhất. Bấm lại cùng cột: đảo chiều. Giá trị Pending/không có luôn xếp cuối.
- Dòng Tổng ghim ngay dưới header, không tham gia sort.
- Hiện 10 dòng; nút "Xem thêm 10" thêm 10 dòng, kèm "Đang hiện x/y". Hiện hết thì có "Thu gọn".
- Không còn khung cuộn dọc riêng; drawer cuộn.

## Velocity · ROAS D7

- Dòng chú thích dưới biểu đồ: cột = ROAS D7 hôm nay trừ hôm qua (điểm %), xanh tăng, đỏ giảm; đường = cột hôm nay trừ
  cột hôm qua (tăng tốc hay chậm lại).
- Nút "Đánh giá" ở header panel, bật/tắt khối nhận định ngay dưới biểu đồ. Nhận định do luật cố định ở frontend sinh ra
  từ chính các điểm trên biểu đồ, không gọi AI:
  - Đà gần đây = trung bình Velocity 3 ngày cuối; ngưỡng đi ngang ±1 pt/ngày.
  - Đà > +1 pt: Acceleration cuối ≥ 0 → **Đang tăng tốc** (tốt); < 0 → **Tăng nhưng chậm lại** (theo dõi).
  - Đà < −1 pt: Acceleration cuối ≤ 0 → **Đang giảm nhanh dần** (xấu); > 0 → **Giảm nhưng chậm lại** (theo dõi).
  - Đi ngang: biên độ trung bình |Velocity| > 3 pt → **Dao động mạnh** (theo dõi); ngược lại **Ổn định** (trung tính).
  - Kèm các dòng: ROAS D7 hiện tại so với break-even 100%; số ngày tăng/giảm và tổng thay đổi trong khoảng; ý nghĩa
    Velocity và Acceleration của ngày cuối; cảnh báo khi Acceleration âm từ 3 ngày liên tiếp (dấu hiệu fatigued theo
    mục 7.6 spec MVP); gợi ý hành động theo nhận định.
  - Dưới 3 điểm có Velocity → "Chưa đủ dữ liệu để đánh giá".

## Gates

- Mỗi Gate có nút icon Info sau tên. Hover, focus bàn phím hoặc bấm (cả cảm ứng) đều mở tooltip: Gate đo gì, điều kiện
  đạt, thực tế/ngưỡng hiện tại, trạng thái. Áp dụng cho mọi nơi dùng GateChecklist dạng list.

## Trạng thái

Loading skeleton, lỗi có Thử lại, rỗng, Pending (dấu gạch + tooltip lý do) giữ nguyên như trước cho từng khối.

## Chưa giải quyết

- Nhận định Velocity là luật cố định; nếu cần diễn giải bằng AI thì nối vào luồng Recommendation sau.
- Ngưỡng ±1 pt và 3 pt chưa hiệu chỉnh trên dữ liệu thật.
