# Chỉ tính Ad Revenue vào ROAS, LTV và Score cho đến khi IAP có công thức net

Trạng thái: Accepted (chủ dự án xác nhận 2026-12-15), lệch spec §7.4/§7.6 (S_rev ghi ROAS D7 All).

Doanh thu dùng để tính tiền chỉ lấy `ad_revenue` của Adjust, cho mọi App bất kể monetization. IAP Revenue và
Subscription Revenue về tay sau khi trừ phí store và các khoản khác; công thức đó chưa được định nghĩa, nên số gross
của Adjust không được cộng vào. Thêm nữa, trên dữ liệu thật `revenue_total` (IAP) của com.tomo.livescore bằng khoảng
2 lần ad revenue mọi ngày, dấu hiệu app đang track revenue event trùng với ad revenue: cộng vào sẽ thổi phồng ROAS.

`data-core` gom định nghĩa vào một hằng `metrics::COUNTED_REVENUE = RevenueKind::Ad`; ROAS, LTV, cờ MMP Pending của
analytics và Evaluation đều đọc qua nó, nên Score không còn phụ thuộc `apps.monetization` (bỏ `RevenueStreams`). Một
IAP hay Sub figure còn thiếu không làm chỉ số Pending. IAP/Sub vẫn được lưu và trả riêng (`iap_rev`, `sub_rev`,
`total_rev` của Cohort curve là tổng gross, chỉ để tham khảo). Khi có công thức IAP net: thêm nó vào `CohortTotals`,
đổi `COUNTED_REVENUE`, và viết ADR thay thế ADR này.
