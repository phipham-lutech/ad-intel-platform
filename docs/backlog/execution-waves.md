# Execution waves

Wave tính từ phụ thuộc **cứng**. Phụ thuộc mềm không chặn bắt đầu: dùng mock/fixture theo contract cho tới khi task kia xong, rồi tích hợp.

- Tổng điểm: **252**
- Đường găng: **33** điểm — FND-005 → CTR-001 → CTR-002 → CORE-001 → CORE-004 → CORE-005 → CORE-007
- Độ song song lý thuyết (tổng / găng): **7.6**. Thực tế giới hạn bởi `max_parallel_tasks` trong manifest và băng thông review.

## Wave 0 — 10 task, 21 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| CTR-005 | Golden fixtures cho chuẩn hóa và tính toán | qa_engineer | 3 | — |
| FND-001 | Root repo conventions: commitlint, husky, chặn dấu vết AI | devops_engineer | 2 | — |
| FND-002 | Backend TS workspace: pnpm, NestJS apps, lint/format/test | backend_developer | 3 | — |
| FND-003 | Rust workspace: data-core skeleton, rustfmt/clippy | rust_developer | 2 | — |
| FND-004 | Frontend scaffold: Vite React, tokens, i18n, lint/test | frontend_developer | 2 | — |
| FND-005 | Docker Compose dev: Postgres 17, Redis 7, Floci, dbmate | devops_engineer | 2 | — |
| SPK-001 | Xác minh Google Ads: developer-token, asset view, CT/VT install | integration_engineer | 2 | — |
| SPK-002 | Xác minh Adjust: creative grain, retention, SKAN, campaign_id_network | integration_engineer | 2 | — |
| SPK-003 | Xác minh Meta & TikTok: insights cấp ad theo giờ ở quy mô thật | integration_engineer | 2 | — |
| SPK-004 | Xác minh nguồn tỷ giá bán Vietcombank | integration_engineer | 1 | — |

## Wave 1 — 8 task, 30 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| CON-001 | Port platform-clients từ ads-management (Meta, Google, TikTok) | integration_engineer | 3 | FND-002 |
| CON-003 | Client mới: Adjust Report Service, FX (Vietcombank bán, open.er-api) | integration_engineer | 3 | FND-002 |
| CORE-006 | Thư viện chỉ số dẫn xuất (Rust, thuần) | rust_developer | 3 | FND-003 |
| CTR-001 | Migration: danh mục & định danh | data_engineer | 3 | FND-005 |
| CTR-004 | Contract JSON Schema TS↔Rust + codegen + drift check | architect | 5 | FND-002, FND-003 |
| CTR-006 | OpenAPI pipeline: sinh từ NestJS, client Frontend, drift check | architect | 5 | FND-002, FND-004 |
| FE-001 | App shell + component nền theo design system | frontend_developer | 5 | FND-004 |
| OPS-001 | CI GitHub Actions | devops_engineer | 3 | FND-002, FND-003, FND-004 |

## Wave 2 — 12 task, 50 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| CTR-002 | Migration: fact, rollup, FX, watermark, partition | data_engineer | 5 | CTR-001 |
| CTR-003 | Migration: đánh giá, creative, AI, IAM | data_engineer | 5 | CTR-001 |
| EXT-001 | Ads Management: GET /internal/v1/creatives (repo ads-management) | integration_engineer | 3 | CTR-004 |
| FE-002 | Màn đăng nhập, 2FA, Step-up dialog | frontend_developer | 3 | FE-001, CTR-006 |
| FE-003 | Overview, Campaigns, Campaign detail | frontend_developer | 5 | FE-001, CTR-006 |
| FE-004 | Creatives + Creative detail (attribute, gộp/tách) | frontend_developer | 3 | FE-001, CTR-006 |
| FE-005 | Insights + Lift | frontend_developer | 3 | FE-001, CTR-006 |
| FE-006 | Sức khỏe dữ liệu | frontend_developer | 3 | FE-001, CTR-006 |
| FE-007 | Cài đặt: Kết nối, Apps, Naming, Formula, FX | frontend_developer | 5 | FE-001, CTR-006 |
| FE-008 | Cài đặt: Users, Roles, ma trận quyền, Bảo mật, Audit, API keys | frontend_developer | 5 | FE-001, CTR-006 |
| ING-001 | Worker runtime: BullMQ, rate limit, lock, R2 raw store, ingest stream | backend_developer | 5 | FND-002, FND-005, CTR-004 |
| OPS-003 | Triển khai VPS: Dockerfile, compose prod, Caddy TLS, backup R2 | devops_engineer | 5 | OPS-001 |

## Wave 3 — 12 task, 51 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| AI-001 | LlmGateway: Gemini + OpenAI, cấu hình theo purpose, ngân sách, ai_runs | ai_engineer | 5 | FND-002, CTR-003 |
| CORE-001 | Consumer ingest.raw + khung normalizer (FX, UTC+7, validate) | rust_developer | 5 | FND-003, CTR-004, CTR-002 |
| EVA-001 | Data Trust: Coverage, Freshness, Revision Stability | rust_developer | 3 | CORE-006, CTR-002 |
| EVA-002 | Peer Group percentile + Score + chế độ platform-only | rust_developer | 5 | CORE-006, CTR-003 |
| IAM-001 | Đăng nhập: mật khẩu, session Redis, CSRF, khóa tạm | backend_developer | 3 | CTR-003, FND-002 |
| ING-002 | Job FX hằng ngày | backend_developer | 2 | ING-001, CON-003, CTR-002 |
| ING-003 | Puller Meta: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | integration_engineer | 5 | ING-001, CON-001 |
| ING-004 | Puller Google Ads: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | integration_engineer | 5 | ING-001, CON-001 |
| ING-005 | Puller TikTok: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | integration_engineer | 5 | ING-001, CON-001 |
| ING-006 | Puller Adjust: mmp-hot, cohort-maturity, SKAN | integration_engineer | 5 | ING-001, CON-003 |
| ING-007 | Lập lịch tier, gap recovery, khám phá Ad Account, backfill 90 ngày | backend_developer | 5 | ING-001, CTR-002 |
| ING-008 | Enrichment sync từ Ads Management | integration_engineer | 3 | ING-001, CTR-004 |

## Wave 4 — 8 task, 36 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| CORE-002 | Normalizer Meta, Google, TikTok | rust_developer | 5 | CORE-001, CTR-005 |
| CORE-003 | Normalizer Adjust → fact_cohort_daily, active revenue, SKAN | rust_developer | 5 | CORE-001, CTR-005 |
| CORE-004 | Writer: COPY + upsert có điều kiện, watermark, revision, Anomaly Hold | rust_developer | 8 | CORE-001, CTR-002 |
| EVA-003 | Gate + máy trạng thái Label + label_history | rust_developer | 5 | EVA-001, EVA-002 |
| IAM-002 | 2FA TOTP, recovery code, bắt buộc theo role/toàn hệ thống, Step-up | backend_developer | 3 | IAM-001 |
| IAM-003 | RBAC: catalog quyền, guard chặn mặc định, override, App Scope | backend_developer | 5 | IAM-001 |
| IAM-004 | Audit log | backend_developer | 2 | IAM-001 |
| OPS-002 | Quan sát: log có cấu trúc, metrics Prometheus, healthz | devops_engineer | 3 | ING-001, CORE-001 |

## Wave 5 — 9 task, 36 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| AI-002 | Evidence Pack builder (Rust, /internal/evidence-pack) | rust_developer | 3 | EVA-003, CTR-004 |
| AI-003 | Verifier + Recommendation (EVALUATION_EXPLAIN) + eval set | ai_engineer | 5 | AI-001, CTR-004, IAM-003 |
| API-001 | Dashboard API đọc số liệu (proxy data-core + RBAC + App Scope) | backend_developer | 3 | IAM-003, CTR-004, CTR-006 |
| CON-002 | API credential & Ad Account: thêm, kiểm tra, khám phá, theo dõi, gán App | backend_developer | 5 | CON-001, CTR-001, IAM-003, IAM-002 |
| CORE-005 | Rollup và tính lại khi FX/mapping đổi | rust_developer | 5 | CORE-004 |
| CRE-001 | Creative Identity: pHash thumbnail, tự gộp, gộp/tách tay | backend_developer | 5 | ING-001, CTR-001, IAM-003 |
| CRE-002 | Creative Attribute: nhiều nguồn, Naming Convention có phiên bản, sửa tay | backend_developer | 5 | CTR-003, IAM-003 |
| EVA-006 | Phát hiện Orphan & Unmapped Campaign → data_health_alerts | rust_developer | 2 | CORE-004, CORE-003 |
| IAM-005 | API quản lý User, Role, Permission override, App Scope, API key | backend_developer | 3 | IAM-003, IAM-002, IAM-004 |

## Wave 6 — 8 task, 25 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| AI-005 | AI gắn Creative Attribute (CREATIVE_ATTRIBUTES) | ai_engineer | 3 | AI-001, CRE-002 |
| API-002 | API vận hành: Data Health, Anomaly release, Formula Version, FX override | backend_developer | 3 | IAM-003, IAM-005, CTR-003, CTR-002 |
| CORE-007 | Analytics HTTP nội bộ (/internal/analytics/*) | rust_developer | 5 | CORE-006, CORE-005, CTR-004 |
| CRE-003 | Áp dụng enrichment Ads Management vào identity & attribute | backend_developer | 2 | ING-008, CRE-001, CRE-002 |
| EVA-004 | Job Evaluation hằng ngày | rust_developer | 3 | EVA-003, CORE-005 |
| EVA-005 | Lift + khoảng tin cậy Wilson, basis mmp/platform_only | rust_developer | 3 | EVA-003, CRE-002 |
| EXP-001 | Cost Export GET /api/export/cost (Rust) + cache | rust_developer | 3 | CORE-005, CTR-004, CTR-003 |
| FE-009 | E2E Playwright các luồng chính | qa_engineer | 3 | FE-002, FE-003, FE-005, FE-008, API-001, AI-003, IAM-005 |

## Wave 7 — 1 task, 3 điểm

| ID | Task | Vai trò | Điểm | Chờ (cứng) |
| --- | --- | --- | --- | --- |
| AI-004 | Insight drafting (INSIGHT_DRAFT) + API duyệt Insight | ai_engineer | 3 | AI-001, EVA-005, IAM-003 |

## Checkpoint tích hợp

- **Sau Wave 1:** khóa contract v1 (CTR-004, CTR-006); đổi sau đó cần review kiến trúc.
- **Pipeline thông suốt:** ING-003 + CORE-002 + CORE-004 chạy end-to-end với Floci/Postgres thật.
- **Evaluation đầu tiên:** EVA-004 trên dữ liệu backfill của 1 App; đối chiếu tay 5 Campaign.
- **Trước FE-009:** API-001, AI-003, IAM-005 chạy trên môi trường docker đầy đủ.
