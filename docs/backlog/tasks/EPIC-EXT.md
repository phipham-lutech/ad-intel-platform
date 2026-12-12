# EPIC-EXT — Ads Management (repo khác)

Endpoint nội bộ cung cấp Creative enrichment.

## EXT-001 — Ads Management: GET /internal/v1/creatives (repo ads-management)

**Mục tiêu:** Endpoint chỉ đọc, có phiên bản trong repo ads-management cung cấp creative enrichment theo contract enrichment-creatives.v1.

**Trong phạm vi:**
- Phân trang cursor updated_since
- Trả attribute đã tách, analysis Gemini, sha256, platform refs (META/GOOGLE_ADS/TIKTOK), ad id
- Xác thực API key service; không trả token/secret

**Ngoài phạm vi:** Thay đổi khác của ads-management

**Tiêu chí chấp nhận:**
- [ ] Contract test với schema enrichment-creatives.v1 pass
- [ ] Không cột secret nào trong response (test)

**Phụ thuộc:**
- CTR-004 (hard): Contract

**Giả định / rủi ro:**
- Chủ dự án cho phép sửa repo ads-management; task chạy trong repo đó, không trong repo này

**File sở hữu:** `(repo ads-management) Backend/src/modules/creative/api/internal/**`
**Truy vết:** FR-ING-09, ADR-0003
