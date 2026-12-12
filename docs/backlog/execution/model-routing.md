# Model routing

Nội dung task (`tasks.json`) không ghi tên model. Bảng dưới đây là khuyến nghị, cấu hình thật nằm trong
`manifest.example.yaml`. Kiểm tra model có sẵn trong môi trường trước khi chạy; không tự thay model khác.

## Theo loại việc

| Nhóm | Task | Route | Lý do |
|---|---|---|---|
| Kiến trúc, contract | CTR-004, CTR-006 | `architecture` | Sai contract làm vỡ nhiều nhóm song song |
| Công thức, đánh giá, ghi dữ liệu | CORE-004, CORE-006, EVA-002, EVA-003, IAM-003, AI-003, CTR-002 | `coding.complex` | Ưu tiên critical hoặc complexity high/very_high; sai thì số liệu sai âm thầm |
| Code thông thường | Còn lại có `capabilities: coding` | `coding.standard` | |
| Spike | SPK-001..004 | `coding.standard` | Cần chạy request thật, đọc tài liệu nền tảng |
| Fixture | CTR-005 | `coding.complex` | Expected phải tính tay chính xác, là chuẩn cho mọi test Rust |
| Review | Mọi task | `review` | Reviewer khác agent viết code, đọc spec + diff + test |
| Review bảo mật | Task có `testing.security = true` | `review` + checklist bảo mật | IAM, credential, Cost Export, AI prompt |
| Gỡ lỗi CI, phân loại log | | `debugging` / `routine_operations` | |

## Quy tắc

- Reviewer không nhận tóm tắt của agent viết code làm bằng chứng; tự chạy test và đọc diff.
- Task chạm `Backend/db/migrations/`, `Backend/contracts/**`, `packages/shared/src/permissions/catalog.ts` cần khóa
  (xem manifest) và review kiến trúc.
- Shell nguy hiểm (xóa dữ liệu, push force, thao tác production) luôn cần chủ dự án duyệt, bất kể model.
- Spike cần credential thật: agent chỉ đọc từ `.env` local, không in giá trị ra log hay báo cáo.
