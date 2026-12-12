# EPIC-CORE — data-core: chuẩn hóa & ghi

Rust chuẩn hóa, kiểm tra, ghi fact, rollup, phục vụ analytics.

## CORE-006 — Thư viện chỉ số dẫn xuất (Rust, thuần)

**Mục tiêu:** Một nơi duy nhất tính CPM, Link CTR, CPC, CT CVR, MMP CVR, IPM, CPI, Platform CPI, ROAS Dx, LTV Dx, Hook Rate, Velocity, Acceleration.

**Trong phạm vi:**
- crates/data-core/src/metrics: hàm thuần trên struct tử/mẫu số, rust_decimal
- Quy tắc: mẫu 0 → None; đầu vào Pending → Pending; tổng hợp cộng tử/mẫu rồi mới chia

**Ngoài phạm vi:** I/O

**Tiêu chí chấp nhận:**
- [ ] Golden test cho từng công thức §7.2
- [ ] CT CVR không bao giờ > 100% khi click_through ≤ link_clicks; test ca view-through > link clicks
- [ ] Pending ≠ Zero trong mọi hàm

**Phụ thuộc:**
- FND-003 (hard): Crate data-core

**File sở hữu:** `Backend/crates/data-core/src/metrics/**`
**Truy vết:** SPEC-7.2, FR-EVA-01

## CORE-001 — Consumer ingest.raw + khung normalizer (FX, UTC+7, validate)

**Mục tiêu:** Đọc stream, tải Raw Payload từ R2, validate contract, áp FX và quy giờ về UTC+7 trước khi giao cho normalizer từng nguồn.

**Trong phạm vi:**
- XREADGROUP + XAUTOCLAIM message treo
- R2 client (S3 API) đọc theo key
- Trait Normalizer { fn normalize(raw) -> Vec<FactRow> }
- FX lookup theo reporting_date, đánh fx_provisional
- Chuyển giờ theo timezone Ad Account; lệch nửa giờ → cảnh báo

**Ngoài phạm vi:** Mapping từng nền tảng

**Tiêu chí chấp nhận:**
- [ ] Message hỏng → vào dead-letter stream, consumer không chết
- [ ] Ad Account UTC-7 giờ 18:00 ngày 12/12 → reporting 08:00 ngày 13/12 UTC+7 (test)
- [ ] Spend âm/thiếu currency → bị từ chối (FR-ING-06)
- [ ] Ad Account America/Los_Angeles qua 2 ngày đổi DST 2026-03-08 và 2026-11-01: mỗi giờ nguồn map đúng một giờ UTC+7, không mất, không trùng (golden)

**Phụ thuộc:**
- FND-003 (hard): Crate
- CTR-004 (hard): Contract ingest-raw
- CTR-002 (hard): Bảng fx/watermark

**File sở hữu:** `Backend/crates/data-core/src/ingest/**`
**Truy vết:** FR-ING-06, SPEC-3

## CORE-002 — Normalizer Meta, Google, TikTok

**Mục tiêu:** Map Raw Payload từng nền tảng sang FactRow delivery và cấu trúc (campaign/ad/media/app_id).

**Trong phạm vi:**
- Mapping theo spec §7.1 và báo cáo spike
- Upsert cấu trúc campaigns/ads/platform_media

**Ngoài phạm vi:** Ghi DB hàng loạt (CORE-004)

**Tiêu chí chấp nhận:**
- [ ] Toàn bộ golden fixture liên quan pass
- [ ] Google cost_micros → spend chính xác 4 chữ số thập phân
- [ ] Meta VND 23:45 rơi đúng ngày UTC+7

**Phụ thuộc:**
- CORE-001 (hard): Trait normalizer
- CTR-005 (hard): Golden fixtures
- SPK-001 (soft): Tích hợp với output của task này
- SPK-003 (soft): Tích hợp với output của task này

**File sở hữu:** `Backend/crates/data-core/src/normalizers/{meta,google,tiktok}/**`
**Truy vết:** SPEC-7.1

## CORE-003 — Normalizer Adjust → fact_cohort_daily, active revenue, SKAN

**Mục tiêu:** Map dữ liệu Adjust sang Cohort, giữ phân biệt Pending/Zero, khớp campaign theo campaign_id_network.

**Trong phạm vi:**
- Khớp campaign/creative qua adjust_campaign_map và external_id
- Finalized khi quá cohort_max_window_days

**Ngoài phạm vi:** Phát hiện orphan (EVA-006)

**Tiêu chí chấp nhận:**
- [ ] Fixture Adjust NULL vs 0 → DB NULL vs 0
- [ ] SKAN chỉ vào fact_skan_daily

**Phụ thuộc:**
- CORE-001 (hard): Trait
- CTR-005 (hard): Fixtures
- SPK-002 (soft): Tích hợp với output của task này

**File sở hữu:** `Backend/crates/data-core/src/normalizers/adjust/**`
**Truy vết:** FR-ING-03, SPEC-7.5b

## CORE-004 — Writer: COPY + upsert có điều kiện, watermark, revision, Anomaly Hold

**Mục tiêu:** Ghi fact hiệu quả và an toàn: chỉ cập nhật khi khác, ghi revision, giữ lô bất thường.

**Trong phạm vi:**
- COPY vào bảng UNLOGGED staging → INSERT ON CONFLICT … WHERE IS DISTINCT FROM
- spend_revisions + phát spend.revised khi Spend 7 ngày đổi
- Anomaly rule FR-ING-08 → anomaly_holds, watermark anomaly_hold, không ghi fact; nhả thủ công/tự nhả
- Watermark ok sau khi ghi

**Ngoài phạm vi:** Rollup

**Tiêu chí chấp nhận:**
- [ ] Ghi lại payload y hệt → 0 dòng UPDATE (đếm qua pg_stat)
- [ ] Spend > 300% TB 7 ngày → lô bị giữ, fact không đổi
- [ ] Revision T-5 → có spend_revisions và event

**Phụ thuộc:**
- CORE-001 (hard): Pipeline
- CTR-002 (hard): Bảng

**File sở hữu:** `Backend/crates/data-core/src/writer/**`, `Backend/crates/data-core/src/anomaly/**`
**Truy vết:** FR-ING-08, SPEC-9.3

## CORE-005 — Rollup và tính lại khi FX/mapping đổi

**Mục tiêu:** Duy trì agg_app_hourly_spend, agg_campaign_daily, agg_creative_daily; tính lại khi fx.updated, mapping.changed, spend.revised.

**Trong phạm vi:**
- Rollup tăng dần theo watermark
- Campaign app_id NULL không vào agg_app_hourly_spend
- Xóa cache Cost Export liên quan

**Ngoài phạm vi:** Analytics HTTP

**Tiêu chí chấp nhận:**
- [ ] Sau fx.updated, spend_usd của ngày đó trong rollup đổi đúng
- [ ] Gán App cho campaign unmapped → Spend xuất hiện trong rollup app đó

**Phụ thuộc:**
- CORE-004 (hard): Fact đã ghi

**File sở hữu:** `Backend/crates/data-core/src/rollup/**`
**Truy vết:** SPEC-9.1, SPEC-7.5b

## CORE-007 — Analytics HTTP nội bộ (/internal/analytics/*)

**Mục tiêu:** Phục vụ mọi số liệu dashboard (đã chia tử/mẫu ở Rust) theo contract analytics-*.v1, nhận allowedAppIds.

**Trong phạm vi:**
- overview, campaign-list (sort/filter/cursor), campaign-detail (gates, components, cohort curve, velocity), creative-list, creative-detail
- Token nội bộ, chỉ nghe mạng Docker
- Hook Rate chỉ trả khi lọc 1 Ad Platform

**Ngoài phạm vi:** Xác thực user (api làm)

**Tiêu chí chấp nhận:**
- [ ] Response khớp contract (test contract)
- [ ] allowedAppIds rỗng → 0 dòng, không phải 'tất cả'
- [ ] p95 < 300ms cho campaign-list 4,500 campaign trên dữ liệu mẫu

**Phụ thuộc:**
- CORE-006 (hard): Công thức
- CORE-005 (hard): Rollup
- CTR-004 (hard): Contract analytics
- EVA-004 (soft): Dữ liệu evaluation để hiển thị

**File sở hữu:** `Backend/crates/data-core/src/http/analytics/**`
**Truy vết:** ADR-0001, SPEC-8.1
