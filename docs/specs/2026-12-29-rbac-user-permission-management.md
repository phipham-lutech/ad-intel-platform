# Quản lý User, Role và Permission (RBAC + Permission Override)

Trạng thái: Đang triển khai trên nhánh `feat/rbac-gaps` (2026-12-29). Bổ sung cho
[spec MVP §11](2026-12-13-adintel-mvp-design.md) (FR-IAM-04…10) và [ADR 0018](../adr/0018-super-admin-flag-and-crud-iam-permissions.md).

## 1. Hiện trạng so với yêu cầu

| Yêu cầu | Trước thay đổi này | Việc cần làm |
|---|---|---|
| Admin toàn quyền | Role `admin` chỉ là một tập Permission chép vào DB, cũ đi mỗi khi catalog thêm quyền | Cờ Super Admin trên User |
| Tạo, sửa, khóa, xóa User | Có tạo, sửa, khóa; không có xóa | Xóa mềm |
| Mỗi User một Role | DB và backend đúng; UI lại cho tick nhiều Role hoặc không Role nào | Sửa UI thành chọn một |
| Tạo, sửa, xóa Role | Có tạo, sửa; không có xóa | `DELETE /roles/{id}` |
| Tạo User tự áp quyền của Role, cho tùy chỉnh | Áp ngầm, form không hiện quyền, không tùy chỉnh được khi tạo | Ma trận trong form tạo, gửi kèm override |
| Permission theo CRUD | `users.manage` gộp mọi thao tác ghi lên User và Role | Tách thành CRUD cho `users` và `roles` |
| Đổi Role không mất quyền tùy chỉnh | Đúng ở backend, UI không nói ra | Hiện số quyền tùy chỉnh được giữ lại |
| Select All / Deselect All theo Feature | Chưa có | Thêm vào ma trận |
| Backend kiểm tra mọi endpoint | Có: route không khai báo quyền bị chặn, có test kiến trúc | Giữ nguyên |
| Audit thay đổi Role, Permission | Có: người, thời điểm, trước/sau | Thêm cho xóa và cờ Super Admin |

Hai lỗi có sẵn được sửa cùng: UI gửi trạng thái `locked` mà backend từ chối nên không lưu được hồ sơ của User đang bị
khóa tạm; quyền hiệu lực tính ở hai nơi (TypeScript cho guard, SQL cho `/me`).

## 2. Quyết định

1. **Key giữ dạng `feature.action`**, không đổi sang `resource:action` như bản spec tạm. Dạng dấu chấm đã nằm trong
   ADR 0009, CHECK của DB, contract và audit log; đổi dấu phân cách không thêm khả năng nào. `users:create` của spec
   tạm là `users.create` ở đây.
2. **Super Admin là cờ trên User, không phải Role.** Bỏ qua Role, override và App Scope. Vẫn có một Role để áp chính
   sách 2FA và để có quyền khi bị gỡ cờ.
3. **Chỉ Super Admin đụng được Super Admin**: gán, gỡ cờ, sửa, khóa, xóa, đổi quyền hay scope.
4. **Không cấp quyền mình không có.** Người không phải Super Admin chỉ làm tăng quyền hoặc App Scope của người khác
   trong phạm vi của chính mình.
5. **Xóa User là xóa mềm.** Audit log, Insight, Formula Version… vẫn trỏ về User. Email dùng lại được ngay.
6. **Xóa Role bị chặn** khi còn User giữ Role hoặc là Role hệ thống. Không tự chuyển User sang Role khác.
7. **Đổi Role giữ nguyên Permission Override.** Override lưu riêng khỏi Role; muốn bỏ thì bấm "Về mặc định của Role".
8. **Không tự khóa mình**: không tự khóa, tự xóa, tự gỡ cờ Super Admin, và không tự gỡ quyền vừa dùng để thao tác.

## 3. Database schema

Migration `20261229120000_iam_super_admin_and_crud_permissions.sql`:

```
users
  + is_super_admin boolean NOT NULL DEFAULT false
  + deleted_at     timestamptz NULL
  + deleted_by     uuid NULL REFERENCES users(id)
  ~ role_id        cho phép NULL, CHECK (role_id IS NOT NULL OR deleted_at IS NOT NULL)
  + CHECK (deleted_at IS NULL OR (status = 'disabled' AND NOT is_super_admin))
  ~ UNIQUE(email)  -> unique index một phần (email) WHERE deleted_at IS NULL
```

`roles`, `role_permissions`, `user_permission_overrides`, `user_app_scope`, `audit_log` giữ nguyên cấu trúc.

Chuyển dữ liệu quyền, cho cả `role_permissions` và `user_permission_overrides`:

| Key cũ | Key mới |
|---|---|
| `users.view` | `users.view`, `roles.view` |
| `users.manage` | `users.create`, `users.update`, `users.delete`, `roles.create`, `roles.update`, `roles.delete` |

**Super Admin đầu tiên**: User cũ nhất đang active, giữ Role hệ thống `admin`, thấy mọi App và không bị revoke quyền
nào. Chỉ một người, để không âm thầm nâng quyền cả nhóm; người này gán thêm cho người khác trong UI. Không có ai thỏa
thì migration không gán, dùng CLI `iam:create-admin`. CLI tạo Super Admin.

Xóa mềm một User, trong một transaction: `status = disabled`, `role_id = NULL`, xóa hash mật khẩu, TOTP, recovery codes,
override, App Scope. Sau commit thì thu hồi session và cache quyền.

Down: gộp key CRUD về `users.manage` khi có **đủ** sáu key (thiếu thì bỏ, không nâng quyền); User đã xóa nhận Role
`viewer`, vẫn disabled, email thêm hậu tố để trả lại UNIQUE.

## 4. Permission evaluation

Một hàm duy nhất, `computeEffectivePermissions` trong `@adintel/shared`, dùng cho guard, `/me` và API override:

```
effective(user) =
  không active hoặc đã xóa  -> từ chối (không có AccessContext)
  is_super_admin            -> toàn bộ catalog trong code, mọi App
  còn lại                   -> (role ∪ grant) − revoke, lọc theo catalog
```

- revoke thắng Role. Một key không thể vừa grant vừa revoke.
- Super Admin tính từ catalog trong code nên quyền mới thêm có hiệu lực ngay, không cần migration.
- Snapshot cache ở Redis, key lên `v2` vì tập key đổi. Mọi thao tác ghi đều xóa cache của User liên quan, hoặc của tất cả
  khi sửa Role.

Luật khi ghi, `actor` là người thao tác:

| Kiểm tra | Áp cho | Lỗi |
|---|---|---|
| Có Permission của route | mọi route | 403 `FORBIDDEN` |
| Step-up còn hiệu lực | mọi route ghi | 403 `STEP_UP_REQUIRED` |
| Mục tiêu là Super Admin, hoặc đổi cờ | mọi thao tác ghi lên User | 403 `SUPER_ADMIN_REQUIRED` |
| `effective(sau) − effective(trước) ⊆ effective(actor)` | tạo User, đổi Role, đổi override | 403 `PERMISSION_NOT_DELEGABLE` |
| `role(sau) − role(trước) ⊆ effective(actor)` | tạo, sửa Role | 403 `PERMISSION_NOT_DELEGABLE` |
| App thêm mới ⊆ App Scope của actor | đổi App Scope | 403 `APP_SCOPE_NOT_DELEGABLE` |
| Tự khóa, tự xóa, tự gỡ cờ, tự mất quyền vừa dùng | thao tác lên chính mình | 409 `SELF_LOCKOUT` |
| Còn ít nhất một Super Admin active | gỡ cờ, khóa, xóa | 409 `LAST_SUPER_ADMIN` |

Kiểm tra cuối chạy trong transaction có khóa dòng: hai Super Admin gỡ cờ của nhau cùng lúc thì một người thất bại.

Ví dụ: Role có `users.view`, `insights.view`; User có grant `fx.view`, revoke `insights.view`. Quyền hiệu lực là
`users.view`, `fx.view`. Đổi sang Role có `insights.view`, `campaigns.view`: hiệu lực thành `campaigns.view`, `fx.view`;
grant và revoke còn nguyên.

## 5. API contract

Mọi route ghi cần step-up. `role_ids` vẫn là mảng đúng một phần tử để không phá contract v1.

| Method, path | Permission | Ghi chú |
|---|---|---|
| `GET /permissions` | `users.view` hoặc `roles.view` | catalog cho ma trận |
| `GET /users`, `GET /users/{id}/overrides` | `users.view` | không trả User đã xóa |
| `POST /users` | `users.create` | thêm `overrides?: {grant[], revoke[]}`, ghi cùng transaction |
| `PATCH /users/{id}` | `users.update` | thêm `is_super_admin?`; `status` chỉ `active`, `disabled` |
| `PUT /users/{id}/overrides`, `PUT /users/{id}/app-scope` | `users.update` | |
| `DELETE /users/{id}` | `users.delete` | mới, 204 |
| `GET /roles` | `users.view` hoặc `roles.view` | |
| `POST /roles` | `roles.create` | |
| `PUT /roles/{id}` | `roles.update` | |
| `DELETE /roles/{id}` | `roles.delete` | mới, 204; 409 `ROLE_IS_SYSTEM`, 409 `ROLE_IN_USE` kèm `user_count` |

Trường thêm vào response: `User.is_super_admin`, `Role.is_system`, `CurrentUser.is_super_admin`.

## 6. UI

Người dùng: quản trị viên nội bộ, ít thao tác nhưng mỗi thao tác có hậu quả. Ưu tiên: thấy rõ ai có quyền gì và vì sao.
Dùng lại khung Settings, `DataTable`, `Drawer`, `Dialog`; không thêm pattern mới.

**Danh sách User.** Cột User (`grow`), Role, trạng thái, 2FA, App Scope, lần đăng nhập cuối. Super Admin có nhãn cạnh
tên. Nút "Tạo User" chỉ hiện khi có `users.create`.

**Tạo User.** Thông tin cơ bản, Role chọn một, rồi ma trận. Chọn Role thì ma trận tự nạp quyền mặc định; bấm ô để thêm
hoặc bớt. Đổi Role giữ các ô đã tùy chỉnh và báo số lượng.

**Sửa User.** Hồ sơ (Role chọn một; trạng thái active hoặc disabled, đang khóa tạm hiện riêng kèm nút mở khóa), App
Scope, ma trận quyền, vùng nguy hiểm (Super Admin, xóa). User là Super Admin: ma trận và scope chuyển thành một dòng giải
thích vì chúng không có tác dụng. Không đủ quyền: chỉ đọc.

**Role.** Danh sách có nhãn Role hệ thống và số User. Nút xóa bị tắt kèm lý do khi Role là hệ thống hoặc đang được dùng.

**Ma trận.** Hàng là Feature, cột là Action. Ô có bốn trạng thái: có từ Role, không có, thêm riêng, bớt riêng; phân biệt
bằng ký hiệu chứ không chỉ màu. Mỗi hàng có nút Chọn tất cả / Bỏ tất cả. Trên màn hẹp bảng cuộn ngang, cột Feature đứng
yên.

**Ẩn theo quyền.** Nav chính và nav Settings bỏ mục User không vào được; vào thẳng URL thì hiện trạng thái không có quyền.
Đây chỉ là tiện dụng, backend vẫn là lớp chặn.

**Trạng thái**: loading (skeleton), rỗng, lỗi có thử lại, không có quyền, đang lưu, lỗi validation cạnh trường.

## 7. Ngoài phạm vi

- Nhiều Role cho một User, Role lồng nhau, quyền theo từng bản ghi. App Scope đã lo phần giới hạn dữ liệu.
- Khôi phục User đã xóa trong UI. Tạo lại bằng cùng email được.
- Tách `manage` của `connections`, `formulas`, `security`, `export_keys`: mỗi nhóm hiện chỉ có một vai trò thao tác.
- Action `export`: hệ thống chưa có endpoint export nào cho người dùng. Khi có thì thêm một dòng vào catalog.
