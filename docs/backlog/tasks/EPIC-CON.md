# EPIC-CON — Kết nối nguồn

Client Ad Platform/MMP/FX và quản lý credential, Ad Account.

## CON-001 — Port platform-clients từ ads-management (Meta, Google, TikTok)

**Mục tiêu:** Có client HTTP đã kiểm chứng cho 3 nền tảng: xác thực, phân trang, phân loại lỗi, quota; cùng tiện ích crypto/money.

**Trong phạm vi:**
- Backend/packages/platform-clients: copy rồi chỉnh secret-cipher, money, concurrency-limiter, Meta graph-error/quota-usage/paginate/appsecret_proof, Google jwt/token-provider/http/search pagination, TikTok callTiktok + đổi auth_code
- Fetch inject được để test
- Bỏ phụ thuộc IAM/branch/publish của dự án cũ

**Ngoài phạm vi:** Kéo insights; Lưu credential

**Tiêu chí chấp nhận:**
- [ ] Test đơn vị chuyển qua từ dự án cũ đều pass
- [ ] Không file nào import đường dẫn ngoài package
- [ ] Không có credential file nào trong package

**Phụ thuộc:**
- FND-002 (hard): Workspace TS

**File sở hữu:** `Backend/packages/platform-clients/src/{meta,google,tiktok,crypto,money,concurrency}/**`
**Truy vết:** SPEC-9.5, FR-CON-01

## CON-002 — API credential & Ad Account: thêm, kiểm tra, khám phá, theo dõi, gán App

**Mục tiêu:** Admin kết nối nền tảng qua UI; hệ thống liệt kê Ad Account, cho chọn theo dõi và gán App.

**Trong phạm vi:**
- POST/PUT credentials (Meta, Google, TikTok, Adjust, Ads Management) có validate trực tiếp với nền tảng rồi mã hóa
- GET ad-accounts (discover), PATCH is_tracked
- Gán App cho campaign không có app_id (PUT campaigns/:id/app) → phát event mapping.changed
- Adjust mapping app+os → app token
- Ghi credential cần step-up, quyền connections.manage

**Ngoài phạm vi:** Kéo số liệu

**Tiêu chí chấp nhận:**
- [ ] Credential sai → 422 CREDENTIAL_INVALID kèm mã lỗi nền tảng; không lưu
- [ ] secret_enc không bao giờ trả về API (test snapshot response)
- [ ] Thay credential giữ nguyên lịch sử ad_accounts
- [ ] Campaign đã gán App thủ công, nền tảng sau đó báo app_id khác → giữ gán thủ công và tạo alert app_mapping_conflict

**Phụ thuộc:**
- CON-001 (hard): Client để validate
- CTR-001 (hard): Bảng credentials/ad_accounts
- IAM-003 (hard): Guard
- IAM-002 (hard): Step-up
- CON-003 (soft): Validate Adjust

**File sở hữu:** `Backend/apps/api/src/modules/connections/**`
**Truy vết:** FR-CON-01, FR-CON-02, FR-CON-03, FR-CON-05, FR-CON-06

## CON-003 — Client mới: Adjust Report Service, FX (Vietcombank bán, open.er-api)

**Mục tiêu:** Client cho Adjust và nguồn tỷ giá, có parse/validate và phân loại lỗi.

**Trong phạm vi:**
- packages/platform-clients/src/adjust: report (dimensions, metrics, utc_offset=+07:00), SKAN
- packages/platform-clients/src/fx: vietcombank (tỷ giá bán), openErApi; trả decimal string

**Ngoài phạm vi:** Lập lịch

**Tiêu chí chấp nhận:**
- [ ] Parse fixture response Adjust → object có attributed_installs null khi thiếu, '0' khi bằng 0
- [ ] Vietcombank lỗi định dạng → lỗi FX_SOURCE_INVALID (không trả số sai)

**Phụ thuộc:**
- FND-002 (hard): Workspace TS
- SPK-002 (soft): Field Adjust đã xác minh
- SPK-004 (soft): Endpoint FX đã xác minh

**File sở hữu:** `Backend/packages/platform-clients/src/{adjust,fx}/**`
**Truy vết:** FR-ING-03, FR-ING-05
