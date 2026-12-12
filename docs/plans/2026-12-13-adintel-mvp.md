# AdIntel MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây AdIntel MVP: kéo delivery Meta/Google/TikTok + Adjust, chuẩn hóa USD/UTC+7, đánh giá Campaign/Creative
theo Gate–Score–Label, Recommendation AI có kiểm chứng, dashboard và Cost Export.

**Architecture:** TypeScript (NestJS 11/Fastify + BullMQ) lo kết nối, ingestion, auth/RBAC, điều phối LLM; Rust
`data-core` là nơi **duy nhất** chứa công thức (chuẩn hóa, ghi fact, rollup, đánh giá, analytics, Cost Export). Hai bên
nói chuyện qua Redis Streams và JSON Schema sinh type cho cả hai. Frontend React tách thư mục, chỉ nối qua
`Backend/contracts/openapi.yaml`.

**Tech Stack:** Node 26 + pnpm 10.34.5, NestJS 11, BullMQ, Kysely, Zod, Jest; Rust stable, Axum, tokio, sqlx,
rust_decimal; Postgres 17, Redis 7, dbmate, Cloudflare R2 (dev: Floci); React + Vite, TanStack Router/Query/Table,
Tailwind, shadcn/ui, ECharts, i18next, Vitest, Playwright; GitHub Actions.

**Spec:** [docs/specs/2026-12-13-adintel-mvp-design.md](../specs/2026-12-13-adintel-mvp-design.md) (đọc cùng
[GLOSSARY.md](../../GLOSSARY.md) và [docs/adr/](../adr/)).

**Backlog (nguồn chuẩn):** [docs/backlog/tasks.json](../backlog/tasks.json) — 68 task, 8 wave. Bảng tóm tắt:
[tasks.md](../backlog/tasks.md); chi tiết theo epic: `docs/backlog/tasks/<EPIC>.md`; wave:
[execution-waves.md](../backlog/execution-waves.md); DAG: [dependencies.mmd](../backlog/dependencies.mmd); rủi ro:
[reports/parallelism-and-risk.md](../backlog/reports/parallelism-and-risk.md). Sửa backlog = sửa `tasks.json` rồi chạy
`python3 docs/backlog/tools/render.py`.

## Global Constraints

- Prettier `printWidth: 120`, nháy kép, chấm phẩy, `trailingComma: "all"`; rustfmt `max_width = 120`.
- Tối đa 1000 dòng mỗi file (ESLint `max-lines`, `skipBlankLines`, `skipComments`); `max-len` 120.
- Không JSDoc `/** */`; chỉ cho phép khi có `eslint-disable-next-line` kèm lý do.
- TS strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; không `any`, không non-null assertion.
- `cargo clippy -- -D warnings` sạch.
- Conventional Commits; commit **không** có dấu vết AI (không `Co-Authored-By`, `Generated with`, tên công cụ AI, emoji
  🤖); không thêm trailer.
- Nhánh làm việc `development`; mỗi task một worktree/nhánh con, merge về `development`. Chưa push khi chưa được
  yêu cầu.
- Không commit secret: `.env*` (trừ `.env.example`), `*.cert.json`, `*.token.json`, `*.pem`, `*.key`.
- Biến R2 dùng tiền tố `R2_` (`R2_ENDPOINT`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_BUCKET_RAW`, `R2_BUCKET_BACKUP`).
- Tiền là `NUMERIC` trong DB, `rust_decimal` trong Rust, string decimal trong JSON. Pending (`null`) ≠ Zero (`"0"`).
- Giờ báo cáo: `Asia/Ho_Chi_Minh` (UTC+7). Tiền tệ báo cáo: USD.
- Công thức tỷ lệ chỉ nằm trong `crates/data-core`; `apps/api` không chia tử/mẫu.
- Backend trả lỗi `{ code: "UPPER_SNAKE", params? }`, không trả chuỗi tiếng Việt; Frontend dịch qua i18n. Thuật ngữ kỹ
  thuật và tên metric giữ tiếng Anh.
- UI: font Be Vietnam Pro, token trong `.claude/design-knowledge/foundations/`, ít chữ; visual QA bằng ảnh chụp
  1440/1024 (và 390 cho Overview) trước khi xong.
- Migration chỉ do CTR-001..003 tạo, mỗi task một dải timestamp (000100–199, 000200–299, 000300–399).
- Route API mặc định bị chặn; mỗi route khai báo `@RequirePermission` hoặc `@Public`.

## Review Focus

Năm ca dễ gây lỗi mà spec ngầm yêu cầu nhưng dễ bị bỏ sót; đã gắn thành tiêu chí chấp nhận của task sở hữu:

1. **Ad Account ở múi giờ có DST** (America/Los_Angeles qua 2026-03-08 và 2026-11-01): mỗi giờ nguồn map đúng một giờ
   UTC+7, không mất, không trùng. → CORE-001 (golden).
2. **Tên creative tiếng Việt dạng NFD** (nền tảng trả ký tự tổ hợp): tách attribute giống hệt dạng NFC. → CRE-002.
3. **Credential bị thu hồi giữa backfill**: dừng, ngày chưa xong giữ watermark `pending`; thay credential thì chạy
   tiếp, không ghi trùng. → ING-007.
4. **Biên khoảng Cost Export**: `from > to` hoặc > 92 ngày → 400 `EXPORT_RANGE_INVALID`; ngày không có Spend không có
   dòng nhưng `total` đúng; `os=all` = android + ios. → EXP-001.
5. **Xung đột gán App**: Campaign đã gán App thủ công mà nền tảng sau đó báo `app_id` khác → giữ gán thủ công, tạo
   alert `app_mapping_conflict`. → CON-002.

## Cách dùng kế hoạch này

- Wave 0 có bước TDD chi tiết bên dưới. Các wave sau: mỗi task trong `tasks.json` đã có mục tiêu, phạm vi, tiêu chí
  chấp nhận, phụ thuộc, file sở hữu; kế hoạch bước-nhỏ cho wave N được viết ngay trước khi chạy wave đó (khi contract và
  kết quả spike đã chốt), lưu tại `docs/plans/2026-12-13-adintel-wave-<N>.md`.
- Phụ thuộc **mềm** không chặn bắt đầu: làm trên contract + mock/fixture, tích hợp khi task kia xong.
- Mỗi task kết thúc bằng: lint/typecheck/test xanh, reviewer độc lập duyệt, commit theo quy ước.

## Điều kiện trước Wave 0 (chủ dự án)

- [ ] Cài Rust stable bằng rustup (máy hiện chưa có `cargo`) — chặn FND-003.
- [ ] Cài Docker Desktop (hoặc tương đương) để chạy FND-005.
- [ ] Đặt credential thật vào `Backend/.env` (đã gitignore) cho SPK-001..003: Meta token + app secret, Google service
  account + developer token (nếu có), TikTok access token, `ADJUST_API_TOKEN`.

---

## Wave 0

Mười task không có phụ thuộc cứng, chạy song song tối đa 5 cùng lúc. Thứ tự gợi ý khi chạy tuần tự: FND-001 → FND-005 →
FND-002 → FND-003 → FND-004 → CTR-005; spike chạy song song bất kỳ lúc nào có credential.

### Task FND-001: Quy chuẩn gốc repo, chặn dấu vết AI trong commit

**Files:**
- Create: `.editorconfig`, `.nvmrc`, `package.json`, `commitlint.config.cjs`, `.husky/commit-msg`,
  `scripts/check-no-ai-trace.sh`, `scripts/check-no-ai-trace.test.sh`, `README.md`

**Interfaces:**
- Produces: `scripts/check-no-ai-trace.sh <commit-msg-file>` — exit 0 nếu sạch, exit 1 và in dòng vi phạm nếu không.
  `pnpm commitlint` ở gốc. CI (OPS-001) gọi cả hai.

- [ ] **Step 1: Viết test shell thất bại**

`scripts/check-no-ai-trace.test.sh` tạo file tạm cho từng ca, gọi script, so exit code:

```bash
reject=("feat: x

Co-Authored-By: Someone <a@b.c>" "fix: y

Generated with some tool" "chore: Claude wrote this" "docs: from ChatGPT" "feat: copilot suggestion"
"feat: 🤖 auto" "fix: AI-generated patch" "chore: thanks Anthropic")
accept=("feat(ai): add OpenAI adapter" "feat(ai): add Gemini client" "chore: update .claude/skills/visual-qa"
"fix(ingest): retry on 429")
```

Mỗi ca `reject` phải exit 1, mỗi ca `accept` phải exit 0; in tổng số ca sai và exit khác 0 nếu có ca sai.

- [ ] **Step 2: Chạy test, thấy thất bại**

Run: `bash scripts/check-no-ai-trace.test.sh`
Expected: FAIL (script chưa tồn tại).

- [ ] **Step 3: Viết `scripts/check-no-ai-trace.sh`**

Bỏ dòng comment `#` của git, so khớp không phân biệt hoa thường với: `^co-authored-by:`, `generated with`,
`(^|[^.])\bclaude\b` (cho phép `.claude/`), `\banthropic\b`, `\bchatgpt\b`, `\bcopilot\b`, `ai-generated`, `🤖`. Không
chặn `openai`, `gemini`.

- [ ] **Step 4: Chạy test, thấy pass**

Run: `bash scripts/check-no-ai-trace.test.sh`
Expected: `12/12 passed`.

- [ ] **Step 5: commitlint + husky**

`package.json` gốc: `"private": true`, `"packageManager": "pnpm@10.34.5"`, devDependencies `@commitlint/cli`,
`@commitlint/config-conventional`, `husky`; script `prepare: husky`. `commitlint.config.cjs`: extends
config-conventional, `header-max-length: [2, "always", 120]`. `.husky/commit-msg`:
`pnpm exec commitlint --edit "$1" && bash scripts/check-no-ai-trace.sh "$1"`. `.nvmrc`: `26`. `.editorconfig`: utf-8,
lf, indent 2 space (4 cho `*.rs`), `max_line_length = 120`.

- [ ] **Step 6: Kiểm tra**

Run: `pnpm install && echo "update stuff" | pnpm exec commitlint; echo "feat: x" | pnpm exec commitlint`
Expected: lần 1 lỗi `type-empty`/`subject-empty`, lần 2 không lỗi.

- [ ] **Step 7: Commit**

```bash
git add .editorconfig .nvmrc package.json pnpm-lock.yaml commitlint.config.cjs .husky scripts README.md
git commit -m "chore: add repo conventions and commit message guard"
```

Trước task này, repo cần một commit tài liệu riêng: `.gitignore`, `GLOSSARY.md`, `docs/`, `.claude/CLAUDE.md`,
`.claude/skills/`, `.claude/design-knowledge/` với message `docs: add spec, adr, design and backlog`. Chạy
`git status --ignored` và kiểm không có file secret trước khi add.

### Task FND-002: Backend TS workspace

**Files:**
- Create: `Backend/package.json`, `Backend/pnpm-workspace.yaml`, `Backend/tsconfig.base.json`,
  `Backend/eslint.config.mjs`, `Backend/eslint-rules/no-jsdoc.mjs`, `Backend/.prettierrc.json`,
  `Backend/apps/api/**`, `Backend/apps/workers/**`, `Backend/packages/shared/src/env.ts`
- Test: `Backend/eslint-rules/no-jsdoc.test.mjs`, `Backend/apps/api/test/healthz.e2e-spec.ts`,
  `Backend/packages/shared/src/env.spec.ts`

**Interfaces:**
- Produces: script `pnpm -C Backend lint | typecheck | test | format:check`; `loadEnv(schema, source) -> T` trong
  `@adintel/shared` (Zod, ném lỗi liệt kê biến thiếu); rule ESLint `local/no-jsdoc`; `GET /healthz` của api và workers
  trả `{ "status": "ok" }`.

- [ ] **Step 1: Test rule `no-jsdoc` thất bại**

Dùng `RuleTester` của ESLint: invalid `/** doc */\nconst a = 1;` (message id `noJsdoc`); valid `// note`,
`/* block */`, và `// eslint-disable-next-line local/no-jsdoc -- reason` + `/** x */`.

- [ ] **Step 2: Chạy, thấy fail** — Run: `pnpm -C Backend exec node --test eslint-rules/` → FAIL (rule chưa có).

- [ ] **Step 3: Viết rule** — duyệt `sourceCode.getAllComments()`, báo lỗi comment `Block` có `value` bắt đầu bằng `*`.

- [ ] **Step 4: Chạy, thấy pass.**

- [ ] **Step 5: Test `loadEnv` thất bại**

```ts
it("lists every missing variable", () => {
  expect(() => loadEnv(z.object({ DATABASE_URL: z.string(), REDIS_URL: z.string() }), {})).toThrow(
    /DATABASE_URL.*REDIS_URL/s,
  );
});
it("returns parsed values", () => {
  expect(loadEnv(z.object({ PORT: z.coerce.number() }), { PORT: "3000" })).toEqual({ PORT: 3000 });
});
```

- [ ] **Step 6: Viết `loadEnv`, chạy test pass.**

- [ ] **Step 7: Test `/healthz` thất bại** — supertest trên app Nest khởi bằng `FastifyAdapter`, `GET /healthz` →
  200 `{ status: "ok" }`.

- [ ] **Step 8: Viết `HealthController` (api) và health server nhỏ cho workers; chạy test pass.**

- [ ] **Step 9: Lint toàn workspace**

`eslint.config.mjs`: typescript-eslint strict-type-checked, `max-lines: [error, {max: 1000, skipBlankLines: true,
skipComments: true}]`, `max-len: [error, {code: 120, ignoreUrls: true}]`, `@typescript-eslint/no-explicit-any`,
`@typescript-eslint/no-non-null-assertion`, `import/order`, `local/no-jsdoc`.

Run: `pnpm -C Backend lint && pnpm -C Backend typecheck && pnpm -C Backend test`
Expected: tất cả xanh.

- [ ] **Step 10: Commit** — `git commit -m "chore(backend): scaffold typescript workspace"`

### Task FND-003: Rust workspace `data-core`

**Files:**
- Create: `Backend/Cargo.toml`, `Backend/rustfmt.toml`, `Backend/crates/data-core/Cargo.toml`,
  `Backend/crates/data-core/src/{main.rs,lib.rs,http/mod.rs,config.rs}`
- Test: `Backend/crates/data-core/tests/healthz.rs`, unit test trong `config.rs`

**Interfaces:**
- Produces: `pub fn router() -> axum::Router` (có `/healthz`); `enum Role { Consumer, Http, All }` parse từ
  `--role=`; `Config::from_env()`.

- [ ] **Step 1: Test thất bại**

```rust
#[tokio::test]
async fn healthz_returns_ok() {
    let res = data_core::http::router().oneshot(Request::get("/healthz").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}

#[test]
fn parses_role_flag() {
    assert_eq!(Role::from_args(["--role=http"]).unwrap(), Role::Http);
    assert!(Role::from_args(["--role=bogus"]).is_err());
    assert_eq!(Role::from_args::<[&str; 0]>([]).unwrap(), Role::All);
}
```

- [ ] **Step 2: Chạy, thấy fail** — Run: `cd Backend && cargo test -p data-core` → không biên dịch.

- [ ] **Step 3: Viết `router`, `Role`; `main` chỉ mở cổng HTTP khi role là `Http` hoặc `All`.**

- [ ] **Step 4: Chạy, thấy pass.**

- [ ] **Step 5: Kiểm tra quy chuẩn** — `rustfmt.toml`: `max_width = 120`, `edition = "2024"`.
  Run: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` → xanh.

- [ ] **Step 6: Commit** — `git commit -m "chore(data-core): scaffold rust workspace"`

### Task FND-004: Frontend scaffold

**Files:**
- Create: `Frontend/package.json`, `Frontend/vite.config.ts`, `Frontend/tsconfig.json`, `Frontend/eslint.config.mjs`,
  `Frontend/eslint-rules/no-jsdoc.mjs` (bản sao từ Backend — hai thư mục tự chứa, ADR 0008),
  `Frontend/src/styles/tokens.css`, `Frontend/src/i18n/index.ts`, `Frontend/src/locales/vi/common.json`,
  `Frontend/src/main.tsx`, `Frontend/src/app/router.tsx`
- Test: `Frontend/src/styles/tokens.test.ts`, `Frontend/src/i18n/i18n.test.ts`

**Interfaces:**
- Produces: CSS variable token (`--primary`, `--background`, `--surface`, `--foreground`, `--muted`, `--border`,
  `--success`, `--warning`, `--destructive`, `--platform-meta|google|tiktok`, …) theo
  `.claude/design-knowledge/foundations/color-system.md`; Tailwind map sang token; `t(ns:key)` với namespace theo
  feature; class `tabular-nums` cho cột số.

- [ ] **Step 1: Test token thất bại** — đọc `tokens.css` dạng text, assert `--primary: #2F5EC4`,
  `--primary-hover: #244BA0`, `--background: #F6F8FC`, `--foreground: #111A2E`, `--platform-google: #0E9384`,
  `--platform-tiktok: #7A5AF8`.

- [ ] **Step 2: Test i18n thất bại** — `t("common:nav.overview")` = `"Tổng quan"`; `t("common:metric.roasD7")` =
  `"ROAS D7"`; ngôn ngữ mặc định `vi`.

- [ ] **Step 3: Chạy, thấy fail** — Run: `pnpm -C Frontend test` → FAIL.

- [ ] **Step 4: Viết `tokens.css`, `i18n/index.ts`, `locales/vi/common.json`; nạp Be Vietnam Pro 400/500/600 từ Google
  Fonts trong `index.html`.**

- [ ] **Step 5: Chạy, thấy pass; rồi** `pnpm -C Frontend lint typecheck build` → xanh.

- [ ] **Step 6: Commit** — `git commit -m "chore(frontend): scaffold vite app with tokens and i18n"`

### Task FND-005: Docker Compose dev

**Files:**
- Create: `Backend/docker-compose.yml`, `Backend/.env.example`, `Backend/scripts/dev-init-r2.sh`,
  `Backend/scripts/dev-check.sh`, `Backend/db/migrations/.gitkeep`, `Backend/db/README.md`

**Interfaces:**
- Produces: dịch vụ `postgres` (postgres:17, cổng 5432), `redis` (redis:7, 6379), `floci` (giả lập R2), `dbmate`
  (profile `migrate`, đọc `DATABASE_URL`, thư mục `db/migrations`); bucket `R2_BUCKET_RAW` tạo sẵn.

- [ ] **Step 1: Viết `dev-check.sh` (đây là test)** — kiểm `pg_isready`, `redis-cli ping` = `PONG`, liệt kê bucket qua
  S3 API tại `$R2_ENDPOINT` thấy `$R2_BUCKET_RAW`, `dbmate status` chạy được; in từng mục OK/FAIL, exit 1 nếu có FAIL.

- [ ] **Step 2: Chạy, thấy fail** — Run: `bash Backend/scripts/dev-check.sh` → FAIL (chưa có compose).

- [ ] **Step 3: Viết compose và `.env.example`** — pin tag image cụ thể (không dùng `latest`); lấy tên và tag image
  Floci từ registry chính thức của Floci; healthcheck cho cả ba dịch vụ; `.env.example` chỉ chứa giá trị dev giả.

- [ ] **Step 4: Chạy** `docker compose -f Backend/docker-compose.yml up -d && bash Backend/scripts/dev-check.sh`
  Expected: 4/4 OK.

- [ ] **Step 5:** `Backend/db/README.md` ghi quy ước dải timestamp của CTR-001..003 và lệnh `dbmate new|up|down`.

- [ ] **Step 6: Commit** — `git commit -m "chore(infra): add dev docker compose with postgres redis floci"`

### Task CTR-005: Golden fixtures

Thực hiện theo tiêu chí trong `docs/backlog/tasks/EPIC-CTR.md`. Định dạng chốt:
`Backend/contracts/fixtures/<case-slug>/input/<source>.json`, `expected/<table>.json` (mảng dòng, tiền là string
decimal, Pending là `null`), `README.md` gốc liệt kê ca + cách tính tay. Thêm ca DST (Review Focus 1). Fixture viết
theo hình dạng response trong tài liệu nền tảng; khi spike xong, chỉnh cho khớp response thật (đã che dữ liệu).
Commit: `test(contracts): add golden fixtures`.

### Task SPK-001..004: Spike xác minh

Thực hiện theo `docs/backlog/tasks/EPIC-SPK.md`. Mỗi spike ra một báo cáo `docs/spikes/SPK-00N-*.md` gồm: câu hỏi,
request mẫu, response mẫu đã che ID/token, kết luận, field mapping đề xuất, ảnh hưởng tới task nào. Script thăm dò ở
`Backend/scripts/spikes/<platform>/`, đọc credential từ `Backend/.env`, không in token. Kết luận làm thay đổi spec thì
ghi vào spec §18 và báo chủ dự án trước khi Wave 3 bắt đầu. Commit: `docs(spikes): add SPK-00N findings`.

---

## Wave 1 → Wave 7 (tóm tắt)

| Wave | Task | Mục tiêu checkpoint |
|---|---|---|
| W1 | CON-001, CON-003, CORE-006, CTR-001, CTR-004, CTR-006, FE-001, OPS-001 | Contract v1 khóa; CI; component |
| W2 | CTR-002, CTR-003, EXT-001, FE-002…FE-008, ING-001, OPS-003 | Schema đủ; mọi màn FE chạy trên MSW |
| W3 | AI-001, CORE-001, EVA-001, EVA-002, IAM-001, ING-002…ING-008 | Puller ghi R2 + stream; data-core đọc được |
| W4 | CORE-002, CORE-003, CORE-004, EVA-003, IAM-002…IAM-004, OPS-002 | Fact có dữ liệu thật; Label chạy trên golden |
| W5 | AI-002, AI-003, API-001, CON-002, CORE-005, CRE-001, CRE-002, EVA-006, IAM-005 | Kết nối qua UI; Recommendation |
| W6 | AI-005, API-002, CORE-007, CRE-003, EVA-004, EVA-005, EXP-001, FE-009 | Evaluation hằng ngày; Cost Export; E2E |
| W7 | AI-004 | Insight từ Lift |

Đường găng: FND-005 → CTR-001 → CTR-002 → CORE-001 → CORE-004 → CORE-005 → CORE-007 (33/252 điểm).
