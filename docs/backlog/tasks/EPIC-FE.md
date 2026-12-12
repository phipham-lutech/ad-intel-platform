# EPIC-FE — Frontend

Hiện thực các màn hình theo prototype đã duyệt.

## FE-001 — App shell + component nền theo design system

**Mục tiêu:** Hiện thực AppShell, FilterBar (lưu URL), KpiStrip, ChartPanel, DataTable, Tabs, LabelBadge, GateChecklist, ScoreBar, TrustDot, PendingValue, Drawer, Dialog, Toast, Empty/Skeleton/Error.

**Trong phạm vi:**
- Theo prototype docs/design/prototype và .claude/design-knowledge
- MSW mock theo openapi cho dev

**Ngoài phạm vi:** Màn nghiệp vụ

**Tiêu chí chấp nhận:**
- [ ] Storybook hoặc trang /dev/components hiển thị mọi component + trạng thái
- [ ] PendingValue hiện '—' + tooltip, không bao giờ '0'
- [ ] Visual QA 1440 và 1024 có ảnh chụp

**Phụ thuộc:**
- FND-004 (hard): Scaffold
- CTR-006 (soft): Type API

**File sở hữu:** `Frontend/src/components/**`, `Frontend/src/app/**`
**Truy vết:** SPEC-13

## FE-002 — Màn đăng nhập, 2FA, Step-up dialog

**Mục tiêu:** Login, cài 2FA, nhập TOTP, recovery, Step-up dialog dùng chung.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- IAM-002 (soft): API thật

**File sở hữu:** `Frontend/src/features/auth/**`
**Truy vết:** FR-IAM-01, FR-IAM-02, FR-IAM-03

## FE-003 — Overview, Campaigns, Campaign detail

**Mục tiêu:** Ba màn chính theo prototype, gồm Recommendation panel.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- API-001 (soft): API thật
- AI-003 (soft): Recommendation API

**File sở hữu:** `Frontend/src/features/{overview,campaigns}/**`
**Truy vết:** SPEC-13

## FE-004 — Creatives + Creative detail (attribute, gộp/tách)

**Mục tiêu:** Lưới/bảng creative, sửa attribute có nguồn/confidence, gộp/tách identity.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- CRE-001 (soft): Tích hợp với output của task này
- CRE-002 (soft): Tích hợp với output của task này

**File sở hữu:** `Frontend/src/features/creatives/**`
**Truy vết:** FR-CRE-01, FR-CRE-02

## FE-005 — Insights + Lift

**Mục tiêu:** Hàng chờ duyệt Insight, bảng Lift kèm CI, chuyển basis MMP/Platform-only.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- AI-004 (soft): Tích hợp với output của task này

**File sở hữu:** `Frontend/src/features/insights/**`
**Truy vết:** FR-AI-02, FR-CRE-04

## FE-006 — Sức khỏe dữ liệu

**Mục tiêu:** Strip trạng thái, bảng cảnh báo có hành động, heatmap watermark 48h.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- API-002 (soft): Tích hợp với output của task này

**File sở hữu:** `Frontend/src/features/data-health/**`
**Truy vết:** FR-ING-07, FR-ING-08, FR-EVA-05

## FE-007 — Cài đặt: Kết nối, Apps, Naming, Formula, FX

**Mục tiêu:** Form kết nối nền tảng/Adjust/Ads Mgmt, gán App, Naming Convention, Formula Version, FX override.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- CON-002 (soft): Tích hợp với output của task này
- API-002 (soft): Tích hợp với output của task này

**File sở hữu:** `Frontend/src/features/settings/{connections,apps,naming,formula,fx}/**`
**Truy vết:** FR-CON-01, FR-CON-02, FR-CON-03, FR-EVA-04

## FE-008 — Cài đặt: Users, Roles, ma trận quyền, Bảo mật, Audit, API keys

**Mục tiêu:** Ma trận feature.action có grant/revoke, App Scope, cờ 2FA, audit, API key.

**Trong phạm vi:**
- Dùng component FE-001, dữ liệu qua client sinh từ openapi (MSW khi API chưa xong)
- Loading/empty/error cho mọi panel
- Chuỗi UI qua i18n namespace riêng của feature

**Ngoài phạm vi:** Thay đổi component nền (đề xuất qua FE-001)

**Tiêu chí chấp nhận:**
- [ ] Visual QA 1440/1024 (Overview thêm 390) có ảnh chụp và báo cáo theo visual-qa
- [ ] Test Vitest cho tương tác chính
- [ ] Không có chuỗi tiếng Việt hardcode ngoài locales

**Phụ thuộc:**
- FE-001 (hard): Component nền
- CTR-006 (hard): Type API
- IAM-005 (soft): Tích hợp với output của task này

**File sở hữu:** `Frontend/src/features/settings/{users,roles,security,audit,api-keys}/**`
**Truy vết:** FR-IAM-04, FR-IAM-05, FR-IAM-06, FR-IAM-07

## FE-009 — E2E Playwright các luồng chính

**Mục tiêu:** Login → Overview → Campaign detail → Recommendation; duyệt Insight; lưu quyền có Step-up.

**Trong phạm vi:**
- Chạy với stack docker + seed dữ liệu mẫu

**Ngoài phạm vi:** Test hiệu năng

**Tiêu chí chấp nhận:**
- [ ] 3 luồng xanh trên CI
- [ ] Ảnh chụp lỗi lưu artifact

**Phụ thuộc:**
- FE-002 (hard): Tích hợp với output của task này
- FE-003 (hard): Tích hợp với output của task này
- FE-005 (hard): Tích hợp với output của task này
- FE-008 (hard): Tích hợp với output của task này
- API-001 (hard): Tích hợp với output của task này
- AI-003 (hard): Tích hợp với output của task này
- IAM-005 (hard): Tích hợp với output của task này

**File sở hữu:** `Frontend/e2e/**`
**Truy vết:** SPEC-16
