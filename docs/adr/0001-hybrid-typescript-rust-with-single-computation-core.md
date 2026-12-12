# TypeScript cho tích hợp, Rust là nơi duy nhất tính toán

TypeScript (NestJS trên Fastify + BullMQ) lo mọi việc giao tiếp bên ngoài: kéo dữ liệu Ad Platform/MMP, xác thực,
RBAC, API dashboard, gọi LLM. Rust (`data-core`, Axum) là nơi **duy nhất** chứa công thức: chuẩn hóa FX/UTC+7, kiểm tra
bất thường, ghi COPY/upsert, rollup, chấm Evaluation, dựng Evidence Pack và phục vụ Cost Export. Hai bên nối qua Redis
Streams (TS báo "Raw Payload đã nằm ở R2 key X", Rust xử lý). Chọn hybrid ngay từ đầu thay vì một monorepo TypeScript
để có một nguồn sự thật cho mọi con số, tránh hai ngôn ngữ cho ra kết quả lệch nhau.

## Consequences

- Không được viết lại công thức chỉ số ở TypeScript hay Frontend, kể cả "chỉ để hiển thị". Frontend nhận số đã tính.
- Contract giữa TS và Rust là JSON Schema trong `Backend/contracts/`, sinh type cho cả hai phía.
- BullMQ chỉ tồn tại phía TS; Rust không đọc queue BullMQ.
- Mọi truy vấn trả chỉ số cho dashboard đi qua `data-core` (`/internal/analytics/*`); `api` chỉ lo xác thực, Permission,
  App Scope rồi chuyển tiếp.
