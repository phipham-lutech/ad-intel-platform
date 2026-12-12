# EPIC-IAM — Xác thực & phân quyền

Đăng nhập, 2FA, Step-up, RBAC theo feature.action, App Scope, audit.

## IAM-001 — Đăng nhập: mật khẩu, session Redis, CSRF, khóa tạm

**Mục tiêu:** User đăng nhập bằng email + mật khẩu, session cookie HttpOnly lưu Redis.

**Trong phạm vi:**
- POST /auth/login, /auth/logout, GET /auth/me, POST /auth/password
- scrypt, CSRF token, khóa 15 phút sau 5 lần sai
- CLI tạo admin đầu tiên

**Ngoài phạm vi:** 2FA; RBAC

**Tiêu chí chấp nhận:**
- [ ] Sai mật khẩu 5 lần → 423 code ACCOUNT_LOCKED
- [ ] Request ghi không có CSRF → 403
- [ ] Session hết hạn sau 12h không hoạt động
- [ ] Mật khẩu không bao giờ xuất hiện trong log (test)

**Phụ thuộc:**
- CTR-003 (hard): Bảng users
- FND-002 (hard): App api
- CTR-006 (soft): Endpoint xuất vào openapi

**File sở hữu:** `Backend/apps/api/src/modules/iam/auth/**`
**Truy vết:** FR-IAM-01, ADR-0009

## IAM-002 — 2FA TOTP, recovery code, bắt buộc theo role/toàn hệ thống, Step-up

**Mục tiêu:** 2FA tùy chọn, có thể bắt buộc; Step-up Auth cho thao tác nhạy cảm.

**Trong phạm vi:**
- Setup/verify/disable TOTP, 10 recovery code
- roles.require_2fa, security_settings.require_2fa_all
- User thuộc diện bắt buộc chưa bật 2FA → mọi API trừ setup 2FA trả 403 TWO_FACTOR_REQUIRED
- POST /auth/step-up (mật khẩu hoặc TOTP) hiệu lực 10 phút; decorator @RequireStepUp

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Bật require_2fa_all → user chưa có 2FA chỉ gọi được /auth/2fa/*
- [ ] Gọi route @RequireStepUp quá 10 phút sau step-up → 401 STEP_UP_REQUIRED
- [ ] Recovery code dùng một lần

**Phụ thuộc:**
- IAM-001 (hard): Cần session

**File sở hữu:** `Backend/apps/api/src/modules/iam/two-factor/**`, `Backend/apps/api/src/modules/iam/step-up/**`
**Truy vết:** FR-IAM-02, FR-IAM-03

## IAM-003 — RBAC: catalog quyền, guard chặn mặc định, override, App Scope

**Mục tiêu:** Quyền hiệu lực = role ∪ grant − revoke; route không khai báo quyền bị chặn; App Scope áp ở tầng truy vấn.

**Trong phạm vi:**
- packages/shared/src/permissions/catalog.ts chứa ĐỦ catalog spec §11 (task khác không sửa file này)
- @RequirePermission('feature.action') + guard toàn cục
- Hàm effectivePermissions(userId) có cache Redis, xóa cache khi đổi role/override
- AppScope: request context mang allowedAppIds; helper buộc repository nhận allowedAppIds
- Test kiến trúc: quét mọi route, route thiếu @RequirePermission/@Public làm test fail
- GET /permissions/catalog

**Ngoài phạm vi:** UI ma trận; Quản lý user

**Tiêu chí chấp nhận:**
- [ ] viewer gọi route connections.manage → 403 PERMISSION_DENIED
- [ ] operator + grant formulas.manage → được; admin + revoke users.manage → bị chặn
- [ ] User App Scope {BJ} truy vấn campaign của SM → không thấy (test repository)
- [ ] Test kiến trúc fail khi thêm route không khai báo quyền

**Phụ thuộc:**
- IAM-001 (hard): Cần user trong request

**File sở hữu:** `Backend/packages/shared/src/permissions/**`, `Backend/apps/api/src/modules/iam/rbac/**`, `Backend/apps/api/test/architecture/**`
**Truy vết:** FR-IAM-04, FR-IAM-05, FR-IAM-06

## IAM-004 — Audit log

**Mục tiêu:** Ghi mọi thao tác ghi (ai, gì, khi nào, trước/sau) và cho xem.

**Trong phạm vi:**
- Interceptor ghi audit cho mọi route mutate
- Che secret trong before/after
- GET /audit (audit.view) lọc theo user/feature/thời gian

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Sửa credential → audit có before/after nhưng secret bị thay bằng '***'
- [ ] Route GET không ghi audit

**Phụ thuộc:**
- IAM-001 (hard): Cần actor
- IAM-003 (soft): Endpoint GET /audit cần guard

**File sở hữu:** `Backend/apps/api/src/modules/iam/audit/**`
**Truy vết:** FR-IAM-07

## IAM-005 — API quản lý User, Role, Permission override, App Scope, API key

**Mục tiêu:** Admin quản lý người dùng và quyền qua API; tạo API key cho Cost Consumer.

**Trong phạm vi:**
- CRUD users, roles (+require_2fa), PUT users/:id/overrides, users/:id/app-scope, PUT settings/security
- API key: tạo (hiện 1 lần), lưu hash, thu hồi; scope export_cost
- Mọi route ghi ở đây có @RequireStepUp

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Lưu override thiếu step-up → 401 STEP_UP_REQUIRED
- [ ] API key chỉ hiện plaintext trong response tạo; DB chỉ có hash
- [ ] Admin không tự revoke users.manage của chính mình (409 SELF_LOCKOUT)

**Phụ thuộc:**
- IAM-003 (hard): Model quyền
- IAM-002 (hard): Step-up
- IAM-004 (hard): Audit

**File sở hữu:** `Backend/apps/api/src/modules/iam/admin/**`, `Backend/apps/api/src/modules/iam/api-keys/**`
**Truy vết:** FR-IAM-04, FR-IAM-05, FR-IAM-06, FR-EXP-01
