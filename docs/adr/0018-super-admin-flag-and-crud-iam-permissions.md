# Super Admin là cờ trên User, và quyền IAM tách theo CRUD

Trạng thái: Accepted (2026-12-29); phần cờ Super Admin được thay bởi [ADR 0019](0019-role-levels-and-teams.md). Bổ
sung ADR 0009; chi tiết ở [spec RBAC](../specs/2026-12-29-rbac-user-permission-management.md).

Role `admin` trước đây là một tập Permission chép vào DB, nên thiếu quyền mỗi khi catalog thêm key (đã phải vá bằng
migration cho `data_health.run_backfill`), và ai có `users.manage` cũng tự nâng quyền được cho mình hoặc người khác. Từ
nay User có cờ `is_super_admin`: quyền tính thẳng từ catalog trong code và thấy mọi App, không phụ thuộc Role, Permission
Override hay App Scope. Chỉ Super Admin đụng được Super Admin; người còn lại chỉ cấp được quyền và App mà chính họ có.
`users.manage` tách thành `users.*` và `roles.*` theo view, create, update, delete.

## Phương án đã bỏ

- **Coi Role `admin` là đặc biệt trong code**: Role sửa được trong UI, nên nó sẽ hiện một tập quyền không đúng với thực
  tế, và ai gán được Role cũng tạo được Super Admin.
- **Đổi key sang `resource:action`**: phải đổi DB, contract, audit log cũ và mọi route mà không thêm khả năng nào.
- **Xóa cứng User**: nhiều bảng và audit log trỏ về User. Xóa mềm giữ lịch sử, xóa credential và nhả email.

## Hệ quả

- Role `admin` vẫn có thể thiếu quyền mới; chỉ Super Admin luôn đủ.
- Phải luôn còn ít nhất một Super Admin active. Mất hết thì tạo lại bằng CLI `iam:create-admin`.
