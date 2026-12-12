# EPIC-CRE — Creative identity & attribute

Gộp Platform Media thành Creative, quản lý Creative Attribute nhiều nguồn.

## CRE-001 — Creative Identity: pHash thumbnail, tự gộp, gộp/tách tay

**Mục tiêu:** Gom Platform Media thành Creative theo ưu tiên enrichment → pHash → thủ công.

**Trong phạm vi:**
- Workers: tải thumbnail, tính pHash (64-bit), tự link khi Hamming ≤ ngưỡng cấu hình
- API: POST creatives/merge, POST creatives/:id/split (creatives.merge_split)
- creative_links.source/confidence/decided_by

**Ngoài phạm vi:** Băm khung hình video (Phase 2)

**Tiêu chí chấp nhận:**
- [ ] Hai thumbnail cùng ảnh khác nén → cùng Creative
- [ ] Link manual không bị tự động ghi đè
- [ ] Tách creative → Evaluation lần sau dùng identity mới

**Phụ thuộc:**
- ING-001 (hard): Runtime tải thumbnail
- CTR-001 (hard): Bảng
- IAM-003 (hard): Guard
- ING-003 (soft): Có thumbnail URL

**File sở hữu:** `Backend/apps/workers/src/creative-identity/**`, `Backend/apps/api/src/modules/creatives/identity/**`
**Truy vết:** FR-CRE-01

## CRE-002 — Creative Attribute: nhiều nguồn, Naming Convention có phiên bản, sửa tay

**Mục tiêu:** Quản lý 10 Creative Attribute với nguồn và confidence; tách từ tên theo Naming Convention.

**Trong phạm vi:**
- Danh mục giá trị enum do admin quản lý
- Naming Convention theo Ad Account, version bất biến; parser ghi naming_version_id
- PUT creatives/:id/attributes (creatives.edit_attributes)
- Hàng chờ 'chưa có Attribute'

**Ngoài phạm vi:** AI gắn (AI-005)

**Tiêu chí chấp nhận:**
- [ ] Tên không khớp convention → vào hàng chờ, không gán sai
- [ ] Đổi convention không đổi attribute đã tách bằng version cũ
- [ ] Sửa tay thắng mọi nguồn (qua view effective)
- [ ] Tên creative tiếng Việt dạng NFD tách ra kết quả giống hệt dạng NFC (chuẩn hóa NFC trước khi parse)

**Phụ thuộc:**
- CTR-003 (hard): Bảng
- IAM-003 (hard): Guard

**File sở hữu:** `Backend/apps/api/src/modules/creatives/attributes/**`, `Backend/packages/shared/src/naming/**`
**Truy vết:** FR-CRE-02, FR-CRE-03

## CRE-003 — Áp dụng enrichment Ads Management vào identity & attribute

**Mục tiêu:** Dùng dữ liệu Ads Management để link Platform Media và gắn attribute nguồn enrichment.

**Trong phạm vi:**

**Ngoài phạm vi:** Endpoint ở Ads Management

**Tiêu chí chấp nhận:**
- [ ] Enrichment có media id khớp → creative_links source enrichment
- [ ] Attribute enrichment không ghi đè manual

**Phụ thuộc:**
- ING-008 (hard): Dữ liệu enrichment
- CRE-001 (hard): Tích hợp với output của task này
- CRE-002 (hard): Tích hợp với output của task này

**File sở hữu:** `Backend/apps/workers/src/enrichment-apply/**`
**Truy vết:** FR-CRE-01, ADR-0003
