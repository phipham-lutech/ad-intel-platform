# EPIC-OPS — CI, quan sát, triển khai

CI, log/metrics, triển khai VPS.

## OPS-001 — CI GitHub Actions

**Mục tiêu:** CI chạy lint, typecheck, test TS, cargo fmt/clippy/test, drift contract/openapi, commitlint trên PR.

**Trong phạm vi:**
- Job song song Backend TS, Rust, Frontend
- Service Postgres 17/Redis 7 cho test tích hợp
- Cache pnpm/cargo

**Ngoài phạm vi:** Deploy

**Tiêu chí chấp nhận:**
- [ ] PR có commit vi phạm quy ước → fail
- [ ] Sửa schema không gen lại → fail
- [ ] Thời gian CI < 15 phút trên repo hiện tại

**Phụ thuộc:**
- FND-002 (hard): Tích hợp với output của task này
- FND-003 (hard): Tích hợp với output của task này
- FND-004 (hard): Tích hợp với output của task này
- FND-001 (soft): commitlint

**File sở hữu:** `.github/workflows/**`
**Truy vết:** SPEC-16, SPEC-17

## OPS-002 — Quan sát: log có cấu trúc, metrics Prometheus, healthz

**Mục tiêu:** Log JSON không lộ secret, metrics theo spec §14 cho api, workers, data-core.

**Trong phạm vi:**
- pino (TS), tracing (Rust) với redaction
- Metrics: độ trễ ingestion theo tier, Gap, Anomaly Hold mở, lag stream, p95 Cost Export, chi phí AI/ngày

**Ngoài phạm vi:** Dashboard Grafana cụ thể

**Tiêu chí chấp nhận:**
- [ ] Log không chứa token (test redaction)
- [ ] /metrics xuất đủ metric liệt kê

**Phụ thuộc:**
- ING-001 (hard): Tích hợp với output của task này
- CORE-001 (hard): Tích hợp với output của task này
- AI-001 (soft): metric chi phí AI

**File sở hữu:** `Backend/apps/*/src/observability/**`, `Backend/crates/data-core/src/observability/**`
**Truy vết:** SPEC-14

## OPS-003 — Triển khai VPS: Dockerfile, compose prod, Caddy TLS, backup R2

**Mục tiêu:** Triển khai lặp lại được lên VPS riêng, file gốc và backup trên Cloudflare R2.

**Trong phạm vi:**
- Dockerfile api, workers, data-core, frontend (static)
- compose.prod.yml + Caddy
- pg_dump hằng ngày lên R2_BUCKET_BACKUP; lifecycle Raw Payload 180 ngày
- Runbook rollback

**Ngoài phạm vi:** Chọn nhà cung cấp VPS

**Tiêu chí chấp nhận:**
- [ ] Dựng từ đầu trên VPS trống theo runbook
- [ ] Restore backup thử thành công
- [ ] Không secret nào nằm trong image (kiểm bằng dive/grep)

**Phụ thuộc:**
- OPS-001 (hard): Image build trong CI
- OPS-002 (soft): Tích hợp với output của task này
- CORE-007 (soft): Image data-core có chức năng thật
- API-001 (soft): Tích hợp với output của task này
- FE-003 (soft): Tích hợp với output của task này

**Giả định / rủi ro:**
- Thao tác production cần chủ dự án duyệt

**File sở hữu:** `Backend/deploy/**`, `Frontend/Dockerfile`, `Backend/**/Dockerfile`
**Truy vết:** SPEC-3, SPEC-9.4, ADR-0007
