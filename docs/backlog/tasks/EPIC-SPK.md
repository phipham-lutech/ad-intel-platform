# EPIC-SPK — Xác minh API bên ngoài

Xác minh các giả định [Verify] trong spec §18 trước khi viết puller.

## SPK-001 — Xác minh Google Ads: developer-token, asset view, CT/VT install

**Mục tiêu:** Trả lời bằng request thật: có cần header developer-token không; GAQL lấy delivery theo giờ cấp ad và theo asset (ad_group_ad_asset_view); cách tách click-through vs view-through install; app_id của App campaign.

**Trong phạm vi:**
- Script thăm dò trong Backend/scripts/spikes/google/ (không commit credential)
- Báo cáo docs/spikes/SPK-001-google-ads.md: request mẫu, field, giới hạn, kết luận

**Ngoài phạm vi:** Code production

**Tiêu chí chấp nhận:**
- [ ] Báo cáo trả lời đủ 4 câu hỏi kèm ví dụ response đã che dữ liệu nhạy cảm
- [ ] Đề xuất field mapping cho fact_delivery_hourly

**Giả định / rủi ro:**
- Chủ dự án cung cấp credential Google Ads qua .env local

**File sở hữu:** `Backend/scripts/spikes/google/**`, `docs/spikes/SPK-001-*`
**Truy vết:** SPEC-18

## SPK-002 — Xác minh Adjust: creative grain, retention, SKAN, campaign_id_network

**Mục tiêu:** Xác định Adjust Report Service trả được gì: số liệu cấp creative có khớp ad/media không, retention theo Cohort, SKAN, độ trễ, rate limit.

**Trong phạm vi:**
- Script thăm dò Backend/scripts/spikes/adjust/
- Báo cáo docs/spikes/SPK-002-adjust.md

**Ngoài phạm vi:** Code production

**Tiêu chí chấp nhận:**
- [ ] Kết luận rõ: Creative Evaluation dùng chế độ mmp hay platform_only theo từng Ad Platform
- [ ] Danh sách metric/dimension dùng cho FR-ING-03 kèm ví dụ
- [ ] Rate limit và độ trễ đo được

**Giả định / rủi ro:**
- Chủ dự án cung cấp ADJUST_API_TOKEN

**File sở hữu:** `Backend/scripts/spikes/adjust/**`, `docs/spikes/SPK-002-*`
**Truy vết:** SPEC-18, FR-ING-03

## SPK-003 — Xác minh Meta & TikTok: insights cấp ad theo giờ ở quy mô thật

**Mục tiêu:** Đo async insights Meta cấp ad + breakdown giờ (giới hạn dòng, thời gian), cách tách CT/VT install, promoted_object; TikTok report cấp ad theo giờ, video/thumbnail, app_id.

**Trong phạm vi:**
- Script thăm dò Backend/scripts/spikes/meta-tiktok/
- Báo cáo docs/spikes/SPK-003-meta-tiktok.md

**Ngoài phạm vi:** Code production

**Tiêu chí chấp nhận:**
- [ ] Số liệu đo thực tế: số dòng, thời gian job, quota tiêu tốn cho 1 Ad Account lớn
- [ ] Field mapping đề xuất cho 2 nền tảng
- [ ] Cách lấy thumbnail URL ổn định cho pHash

**Giả định / rủi ro:**
- Chủ dự án cung cấp token Meta/TikTok

**File sở hữu:** `Backend/scripts/spikes/meta-tiktok/**`, `docs/spikes/SPK-003-*`
**Truy vết:** SPEC-18

## SPK-004 — Xác minh nguồn tỷ giá bán Vietcombank

**Mục tiêu:** Xác minh endpoint tỷ giá Vietcombank (tỷ giá bán), định dạng, giờ cập nhật, điều khoản; xác nhận open.er-api.com làm dự phòng.

**Trong phạm vi:**
- Báo cáo docs/spikes/SPK-004-fx.md

**Ngoài phạm vi:** Code production

**Tiêu chí chấp nhận:**
- [ ] URL, định dạng, ví dụ parse tỷ giá bán USD
- [ ] Rủi ro điều khoản/độ ổn định được ghi rõ
- [ ] Quyết định nguồn chính/dự phòng

**File sở hữu:** `docs/spikes/SPK-004-*`
**Truy vết:** FR-ING-05
