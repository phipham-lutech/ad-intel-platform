# EPIC-FND — Nền tảng repo & tooling

Repo chạy được, có quy chuẩn code/commit, môi trường dev Docker.

## FND-001 — Root repo conventions: commitlint, husky, chặn dấu vết AI

**Mục tiêu:** Thiết lập quy chuẩn chung ở gốc repo để mọi commit theo Conventional Commits và không chứa dấu vết AI.

**Trong phạm vi:**
- .editorconfig, .nvmrc (Node 26 LTS, khớp máy dev), packageManager pnpm@10.34.5, package.json gốc chỉ cho tooling
- commitlint.config.cjs (config-conventional, header-max-length 120)
- .husky/commit-msg chạy commitlint + script scripts/check-no-ai-trace.sh
- scripts/check-no-ai-trace.sh từ chối mọi trailer Co-Authored-By, 'Generated with', 'Claude' (trừ đường dẫn .claude/), Anthropic, ChatGPT, Copilot, 'AI-generated', emoji 🤖 (không phân biệt hoa thường); KHÔNG chặn OpenAI, Gemini vì là tên provider trong sản phẩm
- README.md ngắn: cấu trúc repo, lệnh dev, quy ước commit

**Ngoài phạm vi:** Tooling riêng của Backend/Frontend; CI

**Tiêu chí chấp nhận:**
- [ ] `echo 'feat: x' | npx commitlint` pass; `echo 'update stuff' | npx commitlint` fail
- [ ] commit có dòng 'Co-Authored-By: ...' bị hook từ chối với thông báo rõ ràng
- [ ] scripts/check-no-ai-trace.sh có test bằng bats hoặc shell test với ≥6 ca dương/âm

**File sở hữu:** `.editorconfig`, `.nvmrc`, `package.json`, `commitlint.config.cjs`, `.husky/**`, `scripts/check-no-ai-trace*`, `README.md`
**Truy vết:** 

## FND-002 — Backend TS workspace: pnpm, NestJS apps, lint/format/test

**Mục tiêu:** Dựng workspace TypeScript của Backend với hai app NestJS (api, workers) và package shared, đúng quy chuẩn code.

**Trong phạm vi:**
- Backend/pnpm-workspace.yaml, tsconfig.base.json (strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes)
- Backend/apps/api: NestJS 11 + Fastify adapter, GET /healthz
- Backend/apps/workers: NestJS standalone app, /healthz
- Backend/packages/shared: env schema Zod (pattern từ ads-management)
- Prettier printWidth 120, nháy kép, semi, trailingComma all
- ESLint flat config: max-lines 1000 (skipBlankLines, skipComments), max-len 120, no-explicit-any, no-non-null-assertion, import order, rule chặn JSDoc `/** */` (no-restricted-syntax hoặc plugin tự viết)
- Jest + ts-jest; script lint, typecheck, test, format:check

**Ngoài phạm vi:** Module nghiệp vụ; Kết nối DB/Redis thật

**Tiêu chí chấp nhận:**
- [ ] `pnpm -C Backend lint typecheck test` pass trên repo trống
- [ ] File có `/** doc */` làm ESLint báo lỗi; có `// eslint-disable-next-line <rule> -- lý do` thì pass
- [ ] File 1001 dòng code làm ESLint báo lỗi max-lines
- [ ] GET /healthz của api trả 200 {status:'ok'} (test supertest)

**Phụ thuộc:**
- FND-001 (soft): Dùng chung quy ước commit; không chặn việc dựng workspace

**File sở hữu:** `Backend/package.json`, `Backend/pnpm-workspace.yaml`, `Backend/tsconfig*.json`, `Backend/eslint.config.*`, `Backend/.prettierrc*`, `Backend/apps/api/**`, `Backend/apps/workers/**`, `Backend/packages/shared/**`
**Truy vết:** SPEC-17

## FND-003 — Rust workspace: data-core skeleton, rustfmt/clippy

**Mục tiêu:** Dựng Cargo workspace với crate data-core (Axum + tokio) và quy chuẩn format/lint.

**Trong phạm vi:**
- Backend/Cargo.toml workspace, crates/data-core (bin)
- rustfmt.toml max_width = 120; clippy -D warnings trong script
- Axum server GET /healthz; cờ khởi động --role=consumer|http|all
- Dependency nền: tokio, axum, serde, sqlx (postgres, rustls), rust_decimal, tracing, chrono-tz

**Ngoài phạm vi:** Logic nghiệp vụ

**Tiêu chí chấp nhận:**
- [ ] `cargo fmt --check && cargo clippy -- -D warnings && cargo test` pass
- [ ] GET /healthz trả 200 (test tích hợp axum)
- [ ] `data-core --role=http` chỉ bật HTTP, `--role=consumer` không mở cổng

**File sở hữu:** `Backend/Cargo.toml`, `Backend/Cargo.lock`, `Backend/rustfmt.toml`, `Backend/crates/data-core/**`
**Truy vết:** ADR-0001

## FND-004 — Frontend scaffold: Vite React, tokens, i18n, lint/test

**Mục tiêu:** Dựng Frontend tự chứa với design token từ design-knowledge, Be Vietnam Pro, i18n và quy chuẩn code.

**Trong phạm vi:**
- Frontend/: Vite + React + TS strict, TanStack Router/Query/Table, Tailwind với token trong .claude/design-knowledge/foundations/*
- Be Vietnam Pro (400/500/600) + tabular-nums utility
- i18next: locale vi mặc định, file theo namespace `locales/vi/<feature>.json`
- ESLint/Prettier cùng quy tắc FND-002 (120, 1000 dòng, chặn JSDoc)
- Vitest + Testing Library; Playwright cài sẵn chưa có test

**Ngoài phạm vi:** Component nghiệp vụ; Gọi API thật

**Tiêu chí chấp nhận:**
- [ ] `pnpm -C Frontend lint typecheck test build` pass
- [ ] Test: token CSS --primary = #2F5EC4, --background = #F6F8FC
- [ ] Test: i18n trả chuỗi tiếng Việt cho key mẫu và giữ nguyên thuật ngữ 'ROAS D7'

**File sở hữu:** `Frontend/**`
**Truy vết:** SPEC-13

## FND-005 — Docker Compose dev: Postgres 17, Redis 7, Floci, dbmate

**Mục tiêu:** Một lệnh dựng đủ hạ tầng dev; cấu hình R2 thống nhất tiền tố R2_.

**Trong phạm vi:**
- Backend/docker-compose.yml: postgres:17, redis:7, floci (giả lập R2), dbmate (profile migrate)
- Backend/.env.example với DATABASE_URL, REDIS_URL, R2_ENDPOINT, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_RAW, R2_BUCKET_BACKUP
- Script tạo bucket R2_BUCKET_RAW trên Floci khi khởi động
- Backend/db/migrations/ trống + README quy ước đặt tên migration theo dải timestamp

**Ngoài phạm vi:** Migration nội dung; Cấu hình production

**Tiêu chí chấp nhận:**
- [ ] `docker compose up -d` lên đủ 3 dịch vụ healthy
- [ ] `aws s3 ls --endpoint-url $R2_ENDPOINT` (hoặc client S3) thấy bucket raw
- [ ] `dbmate up` chạy được với thư mục migration trống
- [ ] .env.example không chứa giá trị secret thật

**Giả định / rủi ro:**
- Floci hỗ trợ S3 API đủ cho PutObject/GetObject/ListObjects; nếu không, task ghi deferred issue và dùng tạm container S3-compatible khác chỉ cho dev

**File sở hữu:** `Backend/docker-compose.yml`, `Backend/.env.example`, `Backend/db/README.md`, `Backend/scripts/dev-*`
**Truy vết:** ADR-0007, SPEC-3
