# AdIntel

AdIntel gom Spend, Attributed Install và doanh thu Cohort từ Ad Platform và MMP, chấm Score cho Campaign và Creative,
rồi đưa ra gợi ý có căn cứ. Thuật ngữ theo [GLOSSARY.md](GLOSSARY.md).

## Cấu trúc repo

| Đường dẫn       | Nội dung                                       |
| --------------- | ---------------------------------------------- |
| `docs/specs/`   | Spec thiết kế MVP                              |
| `docs/adr/`     | Quyết định kiến trúc khó đảo ngược             |
| `docs/plans/`   | Kế hoạch triển khai                            |
| `docs/backlog/` | Backlog task (`tasks.json` là bản ghi chuẩn)   |
| `docs/design/`  | Design brief và prototype                      |
| `.claude/`      | Design knowledge và skill dùng chung           |
| `scripts/`      | Script tooling ở gốc repo                      |
| `Backend/`      | Backend (thêm bởi các task sau, xem ADR 0008)  |
| `Frontend/`     | Frontend (thêm bởi các task sau, xem ADR 0008) |

## Lệnh dev

Yêu cầu Node 26 (`.nvmrc`) và pnpm 10.34.5 (`packageManager`).

```bash
pnpm install          # cài tooling và bật git hook (husky)
pnpm commitlint --help
pnpm test:hooks       # test script kiểm tra commit message
pnpm format:check     # kiểm tra định dạng file cấu hình ở gốc
```

## Quy ước commit

- Conventional Commits: `type(scope): mô tả`, ví dụ `feat(data-core): add metrics library`. Header tối đa 120 ký tự.
- Hook `.husky/commit-msg` chạy `commitlint` rồi `scripts/check-no-ai-trace.sh`.
- Commit bị từ chối nếu có trailer `Co-Authored-By`, cụm `Generated with`, hoặc các từ khóa bị cấm (xem
  `scripts/check-no-ai-trace.sh`). Tên provider dùng trong sản phẩm (OpenAI, Gemini) không bị chặn; đường dẫn `.claude/`
  được phép.
- Định dạng: Prettier `printWidth` 120, rustfmt `max_width` 120, tối đa 1000 dòng mỗi file, không dùng khối JSDoc.
