# Bốn Role, Cấp và Nhóm

Trạng thái: Đang triển khai trên nhánh `feat/team-roles` (2026-12-29). Nối tiếp
[spec RBAC](2026-12-29-rbac-user-permission-management.md); quyết định nằm ở
[ADR 0019](../adr/0019-role-levels-and-teams.md). Chỗ nào hai bản khác nhau thì theo bản này.

## 1. Yêu cầu

- **System Admin**: quản lý và xem tất cả.
- **Branch Admin**: như System Admin, trừ Data Health, Audit, API key và Bảo mật.
- **Leader**: quản lý một nhóm Operator, thêm được quyền cho Operator đó trong phạm vi quyền của mình.
- **Một Nhóm có thể có nhiều Leader** cùng quản lý.

## 2. Role và Cấp

| Role | Cấp | Quản lý được ai | Permission mặc định |
|---|---|---|---|
| System Admin | `system` | mọi User | toàn bộ catalog, mọi App; chỉ sửa được cờ bắt buộc 2FA |
| Branch Admin | `branch` | mọi User trừ System Admin | catalog trừ `data_health.*`, `audit.view`, `export_keys.manage`, `security.manage` |
| Leader | `leader` | thành viên các Nhóm mình dẫn dắt | như Operator, thêm `users.view`, `users.update`, `teams.view` |
| Operator | `member` | không ai | xem Overview, Campaign, Creative, Insight; duyệt Insight; sửa thuộc tính, gộp hoặc tách Creative; yêu cầu Recommendation |

- Bốn Role trên là Role hệ thống, không xóa được. Role tùy chỉnh chọn Cấp `branch`, `leader` hoặc `member`.
- Đổi Cấp của Role chỉ được khi chưa User nào giữ Role đó.
- Permission mới: `teams.view`, `teams.manage` (nhạy cảm, cần step-up). Catalog có 31 key.

## 3. Nhóm

- Nhóm có tên duy nhất (không phân biệt hoa thường), nhiều Leader và nhiều thành viên; hai danh sách đều có thể rỗng.
- Leader của Nhóm phải giữ Role Cấp `leader`; thành viên phải giữ Role Cấp `member`.
- Một Leader dẫn được nhiều Nhóm. Một thành viên thuộc nhiều nhất một Nhóm.
- Đổi Role sang Cấp khác thì User tự rời các vai trong Nhóm không còn hợp lệ, trong cùng transaction. Xóa User cũng vậy.
- Xóa Nhóm không đụng tới User: họ chỉ không còn thuộc Nhóm nào.

## 4. Luật khi ghi

Chạy sau kiểm tra Permission của route và step-up.

| Kiểm tra | Áp cho | Lỗi |
|---|---|---|
| Người thao tác Cấp `leader`: mục tiêu phải là thành viên Nhóm mình dẫn dắt | mọi route theo User | 404 `USER_NOT_FOUND` |
| Người thao tác Cấp `member`: không thấy ai | mọi route theo User | 404 `USER_NOT_FOUND` |
| Người thao tác phải từ Cấp `branch` | tạo, xóa User; đổi Role của User; ghi Role; ghi Nhóm | 403 `ADMIN_LEVEL_REQUIRED` |
| Mục tiêu đang hoặc sẽ là System Admin thì người thao tác phải là System Admin | mọi thao tác ghi lên User | 403 `SYSTEM_ADMIN_REQUIRED` |
| Quyền thêm vào nằm trong quyền của người thao tác | tạo User, đổi Role, override, ghi Role | 403 `PERMISSION_NOT_DELEGABLE` |
| App thêm vào nằm trong App Scope của người thao tác | đổi App Scope | 403 `APP_SCOPE_NOT_DELEGABLE` |
| Role System Admin không đổi tên, Cấp hay quyền, không xóa được; riêng cờ bắt buộc 2FA do System Admin đổi | ghi Role | 409 `ROLE_IS_SYSTEM` |
| Còn ít nhất một System Admin active | đổi Role, khóa, xóa | 409 `LAST_SYSTEM_ADMIN` |
| Tự khóa, tự xóa, tự rời Role System Admin, tự mất quyền vừa dùng | thao tác lên chính mình | 409 `SELF_LOCKOUT` |
| Thành viên đang ở Nhóm khác | ghi Nhóm | 409 `TEAM_MEMBER_TAKEN` kèm `user_ids` |

Leader làm được với thành viên: đổi tên, khóa, mở khóa, sửa Permission Override, sửa App Scope. Danh sách User của Leader
chỉ có thành viên. 404 thay cho 403 để Leader không dò ra User ngoài Nhóm.

Ví dụ: Leader A có App 1, Leader B có App 2, cùng dẫn Nhóm N. A cấp App 1 cho Operator X, B cấp thêm App 2; X có cả hai.
A không cấp được App 2, nhưng gỡ được. A cấp `insights.review` cho X được; `formulas.manage` thì không, vì A không có.

## 5. API

| Method, path | Permission | Ghi chú |
|---|---|---|
| `GET /teams` | `teams.view` | Leader chỉ thấy Nhóm mình dẫn dắt |
| `POST /teams`, `PUT /teams/{id}` | `teams.manage`, step-up | `{name, leader_ids[], member_ids[]}`; `PUT` thay cả danh sách |
| `DELETE /teams/{id}` | `teams.manage`, step-up | 204 |

Đổi trong response và request: `User.is_super_admin` và `CurrentUser.is_super_admin` thành `role_level`; bỏ
`UserUpdate.is_super_admin` (đổi bằng `role_ids`); thêm `User.teams`, `Role.level`, `RoleInput.level`.

## 6. Database

Migration `20261229130000_iam_role_levels_and_teams.sql`:

```
roles         + level text NOT NULL DEFAULT 'member' CHECK (level IN ('system','branch','leader','member'))
              + CHECK: level = 'system' chỉ có ở Role hệ thống
users         − is_super_admin
teams         (id, name, created_by, created_at, updated_at), unique lower(name)
team_leaders  (team_id, user_id), PK cả hai
team_members  (user_id PK, team_id)
```

Chuyển dữ liệu:

| Trước | Sau |
|---|---|
| User có cờ Super Admin | Role System Admin |
| Role `admin` | Role Branch Admin, bỏ các quyền Branch Admin không có, thêm `teams.*` |
| Role `operator` | bỏ `data_health.*` |
| Role `viewer` | Role thường Cấp `member`; xóa nếu không ai giữ |
| Role tùy chỉnh có quyền ghi User hoặc Role, hoặc `users.view` | Cấp `branch`, để không ai mất người đang quản lý |
| Role tùy chỉnh còn lại | Cấp `member` |

Không ai được nâng quyền. Permission Override của từng User giữ nguyên.

Down: trả lại cờ và tên Role cũ. Các quyền đã bỏ khỏi `admin` và `operator` **không** tự quay lại, vì không phân biệt
được với quyền mà admin đã cố ý gỡ; Super Admin vẫn đủ quyền để cấp lại.

## 7. Ngoài phạm vi

- Leader tạo hoặc xóa Operator, Leader tự thêm người vào Nhóm.
- Nhóm lồng nhau, chi nhánh có dữ liệu riêng.
- App Scope theo Nhóm. App Scope vẫn đặt trên từng User.
