# EPIC-API — Dashboard API & Cost Export

API cho Frontend và Cost Export cho Cost Consumer.

## API-001 — Dashboard API đọc số liệu (proxy data-core + RBAC + App Scope)

**Mục tiêu:** Endpoint overview, campaigns, creatives, lift cho Frontend; xác thực, quyền, App Scope rồi gọi data-core.

**Trong phạm vi:**
- Client data-core sinh từ contract analytics
- Truyền allowedAppIds; không tự chia tử/mẫu
- Xuất openapi

**Ngoài phạm vi:** Tính toán

**Tiêu chí chấp nhận:**
- [ ] User scope BJ không thấy SM
- [ ] Lỗi data-core → 503 ANALYTICS_UNAVAILABLE
- [ ] Không có phép chia chỉ số nào trong apps/api (lint rule/grep test)

**Phụ thuộc:**
- IAM-003 (hard): Tích hợp với output của task này
- CTR-004 (hard): Contract analytics
- CTR-006 (hard): OpenAPI
- CORE-007 (soft): Dịch vụ thật; trước đó mock theo contract

**File sở hữu:** `Backend/apps/api/src/modules/analytics/**`
**Truy vết:** SPEC-10.1, ADR-0001

## API-002 — API vận hành: Data Health, Anomaly release, Formula Version, FX override

**Mục tiêu:** Endpoint cho màn Sức khỏe dữ liệu và Cài đặt công thức/tỷ giá.

**Trong phạm vi:**
- GET data-health/*, POST anomaly-holds/:id/release (data_health.release_hold)
- formula-versions: tạo draft, activate (step-up)
- fx-rates GET, PUT override (fx.override, step-up) → phát fx.updated

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Activate formula không step-up → 401
- [ ] Override FX → event fx.updated được phát
- [ ] Release hold → audit + event

**Phụ thuộc:**
- IAM-003 (hard): Tích hợp với output của task này
- IAM-005 (hard): Step-up + audit đầy đủ
- CTR-003 (hard): Tích hợp với output của task này
- CTR-002 (hard): Tích hợp với output của task này

**File sở hữu:** `Backend/apps/api/src/modules/{data-health,formulas,fx}/**`
**Truy vết:** FR-EVA-04, FR-ING-05, FR-ING-08

## EXP-001 — Cost Export GET /api/export/cost (Rust) + cache

**Mục tiêu:** Cost Export ổn định cho Cost Consumer theo contract §10.2.

**Trong phạm vi:**
- Xác thực API key (hash) từ bảng api_keys
- Đọc agg_app_hourly_spend; currency VND quy theo FX từng ngày
- Cache Redis 15 phút; xóa khi spend.revised, fx.updated, hold release, mapping.changed
- Giới hạn 92 ngày

**Ngoài phạm vi:** Quản lý key (IAM-005)

**Tiêu chí chấp nhận:**
- [ ] p95 < 50ms (k6/criterion trên dữ liệu mẫu 13 tháng)
- [ ] pending_hours đếm đúng giờ Anomaly Hold/Gap
- [ ] Tiền trả về là string decimal
- [ ] from > to hoặc khoảng > 92 ngày → 400 EXPORT_RANGE_INVALID; ngày không có Spend không có dòng nhưng total đúng; os=all bằng tổng android + ios

**Phụ thuộc:**
- CORE-005 (hard): Rollup
- CTR-004 (hard): Tích hợp với output của task này
- CTR-003 (hard): api_keys

**File sở hữu:** `Backend/crates/data-core/src/http/export/**`
**Truy vết:** FR-EXP-01, SPEC-10.2
