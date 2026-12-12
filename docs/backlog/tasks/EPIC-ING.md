# EPIC-ING — Ingestion (workers)

Kéo dữ liệu theo Lookback Tier, lưu Raw Payload R2, chạy bù, backfill.

## ING-001 — Worker runtime: BullMQ, rate limit, lock, R2 raw store, ingest stream

**Mục tiêu:** Khung chung cho mọi puller: queue, giới hạn tần suất theo Ad Account, khóa idempotent, lưu Raw Payload R2, phát message ingest.raw.

**Trong phạm vi:**
- Queue registry theo spec §8.2 (tên, lịch, độ ưu tiên)
- Token bucket Redis theo Ad Account; 429/quota → moveToDelayed
- Lock lock:pull:{platform}:{account}:{date}:{kind} (SET NX PX)
- Retry ≤5, backoff mũ + jitter, DLQ
- RawStore: zstd + sha256, key raw/{platform}/{yyyy-mm-dd}/{account}_{sha256}.json.zst, bỏ qua nếu sha trùng lần trước
- Publisher XADD ingest.raw theo contract ingest-raw.v1

**Ngoài phạm vi:** Puller từng nền tảng

**Tiêu chí chấp nhận:**
- [ ] Test: 2 worker cùng job → chỉ 1 chạy
- [ ] Test: payload trùng sha → không XADD lần 2
- [ ] Test: 429 → job delayed, không tăng attempt
- [ ] Biến R2_* đọc từ env, không hardcode endpoint

**Phụ thuộc:**
- FND-002 (hard): Workspace
- FND-005 (hard): Redis + Floci
- CTR-004 (hard): Contract ingest-raw

**File sở hữu:** `Backend/apps/workers/src/runtime/**`
**Truy vết:** FR-ING-04, SPEC-8.2

## ING-002 — Job FX hằng ngày

**Mục tiêu:** 00:05 UTC+7 lấy tỷ giá bán Vietcombank cho mọi Original Currency đang dùng, dự phòng open.er-api, Provisional khi lỗi.

**Trong phạm vi:**
- Queue fx-daily
- Ghi fx_daily_rates (provider, is_override=false)
- Lỗi cả hai nguồn → không ghi, phát cảnh báo; phát fx.updated khi có tỷ giá chính thức thay provisional

**Ngoài phạm vi:** Override UI

**Tiêu chí chấp nhận:**
- [ ] VCB lỗi → dùng open.er-api, provider ghi đúng
- [ ] Cả hai lỗi → data_health_alerts kind fx_provisional
- [ ] Admin override cùng ngày không bị job ghi đè

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CON-003 (hard): FX client
- CTR-002 (hard): Bảng fx

**File sở hữu:** `Backend/apps/workers/src/jobs/fx/**`
**Truy vết:** FR-ING-05

## ING-003 — Puller Meta: delivery theo giờ cấp ad + cấu trúc campaign/ad/media

**Mục tiêu:** Kéo delivery cấp ad theo giờ và cấu trúc Campaign → Ad → Platform Media (gồm app_id, thumbnail) của Meta, lưu Raw Payload và phát ingest.raw.

**Trong phạm vi:**
- Adapter Meta cho kind delivery|structure
- Tham số theo Lookback Tier (Hot/Stabilization/backfill)
- Ghi watermark pending khi bắt đầu
- Chỉ lấy số nguyên tử (không lấy tỷ lệ % của API)

**Ngoài phạm vi:** Chuẩn hóa (Rust làm)

**Tiêu chí chấp nhận:**
- [ ] Chạy với fetch giả lập từ fixture → R2 có file, stream có message đúng contract
- [ ] Phân trang đủ hết (test với fixture nhiều trang)
- [ ] Lỗi token → đánh dấu credential lỗi, dừng job của account đó

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CON-001 (hard): Client
- SPK-003 (soft): Field đã xác minh

**File sở hữu:** `Backend/apps/workers/src/pullers/meta/**`
**Truy vết:** FR-ING-01, FR-ING-02

## ING-004 — Puller Google Ads: delivery theo giờ cấp ad + cấu trúc campaign/ad/media

**Mục tiêu:** Kéo delivery cấp ad theo giờ và cấu trúc Campaign → Ad → Platform Media (gồm app_id, thumbnail) của Google Ads, lưu Raw Payload và phát ingest.raw.

**Trong phạm vi:**
- Adapter Google Ads cho kind delivery|structure
- Tham số theo Lookback Tier (Hot/Stabilization/backfill)
- Ghi watermark pending khi bắt đầu
- Chỉ lấy số nguyên tử (không lấy tỷ lệ % của API)

**Ngoài phạm vi:** Chuẩn hóa (Rust làm)

**Tiêu chí chấp nhận:**
- [ ] Chạy với fetch giả lập từ fixture → R2 có file, stream có message đúng contract
- [ ] Phân trang đủ hết (test với fixture nhiều trang)
- [ ] Lỗi token → đánh dấu credential lỗi, dừng job của account đó

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CON-001 (hard): Client
- SPK-001 (soft): Field đã xác minh

**File sở hữu:** `Backend/apps/workers/src/pullers/google/**`
**Truy vết:** FR-ING-01, FR-ING-02

## ING-005 — Puller TikTok: delivery theo giờ cấp ad + cấu trúc campaign/ad/media

**Mục tiêu:** Kéo delivery cấp ad theo giờ và cấu trúc Campaign → Ad → Platform Media (gồm app_id, thumbnail) của TikTok, lưu Raw Payload và phát ingest.raw.

**Trong phạm vi:**
- Adapter TikTok cho kind delivery|structure
- Tham số theo Lookback Tier (Hot/Stabilization/backfill)
- Ghi watermark pending khi bắt đầu
- Chỉ lấy số nguyên tử (không lấy tỷ lệ % của API)

**Ngoài phạm vi:** Chuẩn hóa (Rust làm)

**Tiêu chí chấp nhận:**
- [ ] Chạy với fetch giả lập từ fixture → R2 có file, stream có message đúng contract
- [ ] Phân trang đủ hết (test với fixture nhiều trang)
- [ ] Lỗi token → đánh dấu credential lỗi, dừng job của account đó

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CON-001 (hard): Client
- SPK-003 (soft): Field đã xác minh

**File sở hữu:** `Backend/apps/workers/src/pullers/tiktok/**`
**Truy vết:** FR-ING-01, FR-ING-02

## ING-006 — Puller Adjust: mmp-hot, cohort-maturity, SKAN

**Mục tiêu:** Kéo Attributed Install, doanh thu Ad/IAP/Sub theo Cohort Age, Active Date Ad Revenue và SKAN.

**Trong phạm vi:**
- Queue mmp-hot (1h, T-0..T-7) và cohort-maturity (02:00, T-8..D_max chưa Finalized)
- Phát cohort.batch.completed khi batch 02:00 xong

**Ngoài phạm vi:** Chuẩn hóa

**Tiêu chí chấp nhận:**
- [ ] Fixture Adjust → message đúng contract
- [ ] Batch 02:00 phát đúng 1 event cohort.batch.completed / ngày

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CON-003 (hard): Adjust client
- SPK-002 (soft): Field đã xác minh

**File sở hữu:** `Backend/apps/workers/src/pullers/adjust/**`
**Truy vết:** FR-ING-03, SPEC-7.6

## ING-007 — Lập lịch tier, gap recovery, khám phá Ad Account, backfill 90 ngày

**Mục tiêu:** Điều phối: đẩy job theo Lookback Tier, quét Gap mỗi 30 phút, phát hiện Untracked Ad Account, backfill khi kết nối mới.

**Trong phạm vi:**
- Scheduler delivery-hot (15m), delivery-stabilize (4h), structure-sync (1h), account-discovery (1 ngày), gap-recovery (30m), backfill (ưu tiên thấp)
- Backfill: theo giờ trong giới hạn nền tảng, cũ hơn theo ngày với hourly_unavailable

**Ngoài phạm vi:** Puller

**Tiêu chí chấp nhận:**
- [ ] Watermark thiếu giờ 03:00 → trong 30 phút có job bù đúng giờ đó
- [ ] Backfill không chiếm quá 20% token bucket của account (cấu hình)
- [ ] Ad Account mới có Spend chưa theo dõi → alert untracked_account
- [ ] Credential bị thu hồi giữa backfill → dừng, ngày chưa xong giữ watermark pending; thay credential → chạy tiếp từ ngày chưa xong, không ghi trùng

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CTR-002 (hard): Watermarks
- ING-003 (soft): Đẩy job cho puller
- ING-004 (soft): Tích hợp với output của task này
- ING-005 (soft): Tích hợp với output của task này
- ING-006 (soft): Tích hợp với output của task này

**File sở hữu:** `Backend/apps/workers/src/scheduler/**`
**Truy vết:** FR-ING-07, FR-CON-04, SPEC-7.5b

## ING-008 — Enrichment sync từ Ads Management

**Mục tiêu:** Mỗi 15 phút kéo creative enrichment theo updated_since; lỗi chỉ cảnh báo.

**Trong phạm vi:**
- Client theo contract enrichment-creatives.v1, cursor lưu Redis/DB
- Lỗi → alert enrichment_down, không retry dồn

**Ngoài phạm vi:** Áp dụng vào creative (CRE-003)

**Tiêu chí chấp nhận:**
- [ ] Fixture contract → lưu bảng staging enrichment
- [ ] Ads Management sập → không ảnh hưởng queue khác (test)

**Phụ thuộc:**
- ING-001 (hard): Runtime
- CTR-004 (hard): Contract enrichment
- EXT-001 (soft): Endpoint thật

**File sở hữu:** `Backend/apps/workers/src/pullers/ads-management/**`
**Truy vết:** FR-ING-09, ADR-0003
