# Ads Analytics

Ads Analytics (tên mã `adintel`) gom Spend, Attributed Install và doanh thu Cohort từ Ad Platform và MMP, chấm Score
cho Campaign và Creative, rồi đưa ra gợi ý có căn cứ. Thuật ngữ theo [GLOSSARY.md](GLOSSARY.md).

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
pnpm test:ci          # test workflow CI và các script kiểm tra commit, file sinh
```

## Chạy và vận hành

Hướng dẫn đầy đủ cho Development và Production nằm ở [Backend/deploy/RUNBOOK.md](Backend/deploy/RUNBOOK.md). Tóm tắt
(các script nằm ở `Backend/deploy/scripts`, chạy bằng `bash scripts/<tên>` trong `Backend/deploy`):

| Mục đích                               | Lệnh                                                 |
| -------------------------------------- | ---------------------------------------------------- |
| Dev hằng ngày: backend và web trên máy | `dev.sh infra`, rồi `dev.sh backend` và `dev.sh web` |
| Toàn bộ stack trên Docker local        | `local.sh up`, mở `localhost:8083`                   |
| Production trên VPS                    | `deploy.sh up`                                       |
| Production, bỏ bước dump database      | `deploy.sh up --no-backup`                           |
| Chỉ Postgres và Redis                  | `docker compose up -d` (trong `Backend`)             |

Khi dev bằng `dev.sh`, chỉ web tự nạp lại khi lưu file; sửa backend thì Ctrl+C rồi chạy lại `dev.sh backend`.

## Quy ước commit

- Conventional Commits: `type(scope): mô tả`, ví dụ `feat(data-core): add metrics library`. Header tối đa 120 ký tự.
- Hook `.husky/commit-msg` chạy `commitlint` rồi `scripts/check-no-ai-trace.sh`.
- Commit bị từ chối nếu có trailer `Co-Authored-By`, cụm `Generated with`, hoặc các từ khóa bị cấm (xem
  `scripts/check-no-ai-trace.sh`). Tên provider dùng trong sản phẩm (OpenAI, Gemini) không bị chặn; đường dẫn `.claude/`
  được phép.
- Định dạng: Prettier `printWidth` 120, rustfmt `max_width` 120, tối đa 1000 dòng mỗi file, không dùng khối JSDoc.

## CI

CI chỉ chạy ở local; workflow trên GitHub đang tắt có chủ đích. Chạy trước khi push:

```bash
pnpm ci:local                 # mọi job
pnpm ci:local backend rust    # chỉ các job nêu tên
```

`scripts/ci-local.sh` cần Docker đang chạy. Script kiểm tra commit ở `HEAD` trong một checkout riêng
(`~/.cache/adintel-ci-local`, đổi bằng `CI_LOCAL_DIR`), nên thay đổi chưa commit không được kiểm tra. Postgres và Redis là
container tạm trên cổng trống, không đụng dev stack. Lần đầu chậm hơn vì phải build Rust từ đầu.

Danh sách job nằm ở `.github/workflows/ci.yml`. Thêm lệnh vào file đó thì phải thêm vào `scripts/ci-local.sh`;
`scripts/ci-workflow.test.mjs` fail nếu hai file lệch nhau.

| Job               | Nội dung                                                                             |
| ----------------- | ------------------------------------------------------------------------------------ |
| `commits`         | `scripts/ci-check-commits.sh`: commitlint và chặn dấu vết AI cho từng commit của PR  |
| `repo-tooling`    | Prettier file gốc, `pnpm test:hooks`, `pnpm test:ci`                                 |
| `backend`         | Lint, typecheck, format check, test TS kèm integration spec trên `adintel_test`      |
| `rust`            | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` (Postgres 17, Redis 7) |
| `frontend`        | Lint, typecheck, format check, Vitest, build                                         |
| `generated-files` | `scripts/check-generated-drift.sh`: chạy generator rồi fail nếu cây làm việc bị lệch |
| `db-migrations`   | `Backend/db/tests/catalog.test.sh`: up, test, down, up trên Postgres 17              |
| `db-fact`         | `Backend/db/tests/fact.test.sh`: bảng fact, partition và plan của Cost Export        |
| `frontend-e2e`    | Playwright trên Vite với mock data                                                   |

Integration spec TS chỉ chạy khi có `TEST_DATABASE_URL` (và `ATTRIBUTES_`, `ENRICHMENT_`, `LLM_GATEWAY_`,
`META_PULL_TEST_DATABASE_URL`) trỏ tới một database đã migrate, không bao giờ là `adintel` của dev stack
(`Backend/jest.refuse-dev-database.cjs` chặn). CI tạo `adintel_test` bằng dbmate rồi chạy `pnpm test`; các package chạy
lần lượt vì api và workers dùng chung database đó.

`scripts/check-generated-drift.sh` chạy các script `contracts:gen` (Backend), `openapi:gen` (Backend) và `api:gen`
(Frontend) nếu `package.json` tương ứng đã có; script nào chưa có thì bỏ qua. Task thêm generator phải dùng đúng các tên
này hoặc bổ sung vào `DRIFT_TARGETS` trong script.
