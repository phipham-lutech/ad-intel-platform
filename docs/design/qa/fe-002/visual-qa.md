# Visual QA — FE-002 Login, 2FA, Step-up

- Công cụ: Playwright (Chromium headless) trên Vite dev server với MSW, ảnh trong thư mục này
- Viewport: 1440x900, 1024x768, 390x844
- Số lượt: 2 (lượt 1 phát hiện ảnh màn 2FA chụp trước khi API mock trả về, chụp lại sau khi chờ bước scan/recovery)

| Route / trạng thái | 1440 | 1024 | 390 |
|---|---|---|---|
| /login mặc định | login-1440 | login-1024 | login-390 |
| /login lỗi validation | login-validation-1440 | login-validation-1024 | login-validation-390 |
| /login bước mã 2FA + lỗi mã sai | login-2fa-error-1440 | login-2fa-error-1024 | login-2fa-error-390 |
| /account/2fa bước quét khóa | twofactor-scan-1440 | twofactor-scan-1024 | twofactor-scan-390 |
| /account/2fa recovery codes | twofactor-recovery-1440 | twofactor-recovery-1024 | twofactor-recovery-390 |
| Step-up dialog | stepup-1440 | stepup-1024 | stepup-390 |
| Step-up dialog lỗi validation | stepup-validation-1440 | stepup-validation-1024 | stepup-validation-390 |

## Kết quả đo

- `document.documentElement.scrollWidth` bằng chiều rộng viewport ở cả ba cỡ (không tràn ngang) cho login, step-up, 2FA scan và recovery.
- Console chỉ có các lỗi 401 được mong đợi từ đường lỗi của MSW (sai mã, sai mật khẩu).

## Lỗi tìm thấy

Không có P0/P1. Quan sát còn lại:

- P3: ở 390px đoạn mô tả dưới tiêu đề "Xác thực 2 bước (2FA)" xuống dòng chỉ còn một chữ ("thực"). Chấp nhận, chưa rút gọn chuỗi.
- Chưa kiểm: toàn bộ 21 ảnh được chụp, nhưng chỉ xem trực tiếp login-2fa-error-1440, login-validation-390, stepup-validation-1440, stepup-390, twofactor-scan-1024, twofactor-recovery-390; các ảnh còn lại chỉ được xác nhận bằng phép đo scrollWidth.
- Chưa kiểm: đọc bằng screen reader thật, độ tương phản đo bằng công cụ, màn Overview (ngoài phạm vi FE-002).
