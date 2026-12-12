# Visual QA: FE-008 Cài đặt (Users, Roles, Bảo mật, Audit, API keys)

- Ngày: 2026-12-13
- Công cụ: Playwright + Chrome, Vite dev server với MSW (API giả có trạng thái), ảnh chụp thật trong thư mục này
- Viewport: 1440x900 và 1024x768 (không có Overview nên không chụp 390)

| Route              | 1440                                           | 1024                                           |
| ------------------ | ---------------------------------------------- | ---------------------------------------------- |
| /settings/users    | users-1440, user-drawer-1440, user-matrix-1440 | users-1024, user-drawer-1024, user-matrix-1024 |
| /settings/roles    | roles-1440                                     | roles-1024                                     |
| /settings/security | security-1440                                  | security-1024                                  |
| /settings/audit    | audit-1440, audit-detail-1440                  | audit-1024                                     |
| /settings/api-keys | api-keys-1440, api-key-secret-1440             | api-keys-1024                                  |

## Lỗi tìm thấy và xử lý

| Mức | Vị trí                                      | Bằng chứng                                    | Xử lý                                                              |
| --- | ------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------ |
| P2  | Ma trận quyền, cột "request recommendation" | Tiêu đề bị ngắt giữa từ ("recommenda / tion") | Nới rộng tối đa cột lên 6rem, chụp lại, tiêu đề xuống dòng theo từ |

## Đã kiểm

- scrollWidth của document bằng viewport ở cả 10 trang (không tràn ngang).
- Bảng ma trận quyền không cuộn ngang trong Drawer ở 1440 và 1024 (scrollWidth = clientWidth = 693).
- Console chỉ có một lỗi 404 tài nguyên tĩnh (không thuộc task này).

## Chưa kiểm

- Bàn phím và screen reader chỉ kiểm qua test Vitest (role, tên truy cập), chưa duyệt tay.
- Dialog Step-up, trạng thái loading/error/empty chỉ kiểm bằng test, chưa có ảnh chụp.
- Chưa chụp ở 390 (ngoài phạm vi task theo tiêu chí).
