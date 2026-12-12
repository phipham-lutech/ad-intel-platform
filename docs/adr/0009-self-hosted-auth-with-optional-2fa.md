# Tự quản lý đăng nhập (mật khẩu + 2FA tùy chọn) thay vì SSO

Đăng nhập bằng mật khẩu, session lưu Redis, 2FA TOTP là tùy chọn trong hồ sơ nhưng có thể bắt buộc theo Role hoặc toàn hệ
thống, kèm Step-up Auth cho thao tác nhạy cảm (sửa credential Ad Platform, sửa Formula Version). Chọn thay cho Google
Workspace SSO để giữ cùng mô hình với Ads Management và hỗ trợ tài khoản ngoài domain công ty. Phân quyền là RBAC với
Permission dạng `feature.action`, Permission Override (grant/revoke) và App Scope; route không khai báo Permission bị
chặn mặc định.
