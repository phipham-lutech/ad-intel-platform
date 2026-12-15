# Doanh thu tính tiền: Ad Revenue cộng IAP/Sub net sau phí store, thuế và refund

Trạng thái: Accepted (chủ dự án xác nhận 2026-12-15). Thay thế ADR 0011. Lệch spec §7.4/§7.6 (S_rev ghi ROAS D7 All).

Bối cảnh và nguồn: `docs/research/2026-12-15-net-revenue-by-monetization.md`. Adjust không trừ gì: `revenue_total`,
`subscription_revenue_total` là đúng số app gửi qua SDK. Phí store đổi theo chương trình (SBP, tầng 15%), theo ngưỡng
USD 1M của tài khoản developer và theo storefront/ngày (EU, Nhật, Google 2026); cả Apple lẫn Google lấy phí trên giá
đã trừ thuế. Trên 7 app đầu tiên, `revenue_total` bám ad revenue mỗi ngày với tỷ lệ ~1.0 (livescore ~2.0): đó là ad
revenue gửi lại thành revenue event, không phải tiền IAP.

Quyết định. Doanh thu tính tiền của một dòng Cohort, mốc Dx:

```
counted = ad_rev
        + iap_rev × share_iap   (chỉ App iap/hybrid và iap_verified = true; ngược lại share 0)
        + sub_rev × share_sub   (chỉ App sub/hybrid; ngược lại share 0)
share   = (1 − refund_rate) × (1 − fee) / (1 + tax_rate)   price_basis = gross_incl_tax (mặc định)
        = (1 − refund_rate) × (1 − fee)                    price_basis = gross_excl_tax
        = (1 − refund_rate)                                price_basis = net (app gửi proceeds)
fee     = dòng app_store_fees của App và stream có effective_from ≤ ngày install gần nhất;
          không có dòng: 30%, riêng sub Android 15%
```

- IAA = `ad_rev`, đúng như chủ dự án xác nhận; Ad Revenue không bao giờ bị trừ phí store.
- Thiếu một số đang được tính thì dòng đó Pending; stream không được tính không bao giờ làm Pending.
- Cấu hình theo App ở `app_revenue_settings` và `app_store_fees` (API `GET/PUT /apps/:id/revenue-settings`, quyền
  `connections.manage`). Mặc định thận trọng: phí cao nhất không chương trình, thuế 0, refund 0, IAP chưa xác minh.
- Phí áp theo **ngày install** (cohort không có ngày giao dịch); sai số chỉ trong N ngày quanh ngày đổi phí.
- Puller luôn gửi `iap_revenue_mode=GROSS_100` để Adjust không tự trừ một tỷ lệ phẳng.

Cài đặt: view `counted_revenue_shares` (khoảng ngày giữa hai lần đổi phí của mỗi App và hai hệ số) và hàm thuần
`counted_revenue` của Postgres; các query cohort của analytics và Evaluation join view theo App và ngày install rồi cộng
`counted_revenue`. `data-core` đọc kết quả qua `metrics::COUNTED_REVENUE = RevenueKind::Counted`. Tính trong SQL vì hệ
số phụ thuộc App và ngày của từng dòng còn query cộng gộp nhiều App; test hiệu năng 4.500 Campaign vẫn p95 < 300 ms.

Chưa làm: hiệu chỉnh hệ số bằng proceeds thật từ App Store Connect / Play Console (`κ_obs` trong báo cáo), tách phí
theo storefront (cần dimension `country` từ Adjust), và màn hình Settings cho cấu hình này.
