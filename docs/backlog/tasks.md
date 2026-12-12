# AdIntel MVP — Backlog

Sinh từ `tasks.json` (nguồn chuẩn) bằng `tools/render.py`. 68 task, 14 epic, tổng 252 điểm tương đối (không phải giờ).

Chi tiết từng task: `tasks/<EPIC>.md`.

## EPIC-FND — Nền tảng repo & tooling

Repo chạy được, có quy chuẩn code/commit, môi trường dev Docker.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FND-001 | Root repo conventions: commitlint, husky, chặn dấu vết AI | W0 | 2 | low | high | — | — |
| FND-002 | Backend TS workspace: pnpm, NestJS apps, lint/format/test | W0 | 3 | medium | high | — | FND-001 |
| FND-003 | Rust workspace: data-core skeleton, rustfmt/clippy | W0 | 2 | low | high | — | — |
| FND-004 | Frontend scaffold: Vite React, tokens, i18n, lint/test | W0 | 2 | low | high | — | — |
| FND-005 | Docker Compose dev: Postgres 17, Redis 7, Floci, dbmate | W0 | 2 | low | high | — | — |

## EPIC-SPK — Xác minh API bên ngoài

Xác minh các giả định [Verify] trong spec §18 trước khi viết puller.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SPK-001 | Xác minh Google Ads: developer-token, asset view, CT/VT install | W0 | 2 | medium | high | — | — |
| SPK-002 | Xác minh Adjust: creative grain, retention, SKAN, campaign_id_network | W0 | 2 | medium | high | — | — |
| SPK-003 | Xác minh Meta & TikTok: insights cấp ad theo giờ ở quy mô thật | W0 | 2 | medium | high | — | — |
| SPK-004 | Xác minh nguồn tỷ giá bán Vietcombank | W0 | 1 | low | high | — | — |

## EPIC-CTR — Contract & schema

Chốt schema DB, contract TS↔Rust, OpenAPI và golden fixtures để các nhóm làm song song.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CTR-001 | Migration: danh mục & định danh | W1 | 3 | medium | high | FND-005 | — |
| CTR-002 | Migration: fact, rollup, FX, watermark, partition | W2 | 5 | high | high | CTR-001 | — |
| CTR-003 | Migration: đánh giá, creative, AI, IAM | W2 | 5 | medium | high | CTR-001 | — |
| CTR-004 | Contract JSON Schema TS↔Rust + codegen + drift check | W1 | 5 | high | critical | FND-002, FND-003 | — |
| CTR-005 | Golden fixtures cho chuẩn hóa và tính toán | W0 | 3 | medium | high | — | SPK-001, SPK-002, SPK-003 |
| CTR-006 | OpenAPI pipeline: sinh từ NestJS, client Frontend, drift check | W1 | 5 | high | critical | FND-002, FND-004 | — |

## EPIC-IAM — Xác thực & phân quyền

Đăng nhập, 2FA, Step-up, RBAC theo feature.action, App Scope, audit.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IAM-001 | Đăng nhập: mật khẩu, session Redis, CSRF, khóa tạm | W3 | 3 | medium | high | CTR-003, FND-002 | CTR-006 |
| IAM-002 | 2FA TOTP, recovery code, bắt buộc theo role/toàn hệ thống, Step-up | W4 | 3 | medium | high | IAM-001 | — |
| IAM-003 | RBAC: catalog quyền, guard chặn mặc định, override, App Scope | W4 | 5 | high | critical | IAM-001 | — |
| IAM-004 | Audit log | W4 | 2 | low | high | IAM-001 | IAM-003 |
| IAM-005 | API quản lý User, Role, Permission override, App Scope, API key | W5 | 3 | medium | high | IAM-003, IAM-002, IAM-004 | — |

## EPIC-CON — Kết nối nguồn

Client Ad Platform/MMP/FX và quản lý credential, Ad Account.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CON-001 | Port platform-clients từ ads-management (Meta, Google, TikTok) | W1 | 3 | medium | high | FND-002 | — |
| CON-002 | API credential & Ad Account: thêm, kiểm tra, khám phá, theo dõi, gán App | W5 | 5 | medium | high | CON-001, CTR-001, IAM-003, IAM-002 | CON-003 |
| CON-003 | Client mới: Adjust Report Service, FX (Vietcombank bán, open.er-api) | W1 | 3 | medium | high | FND-002 | SPK-002, SPK-004 |

## EPIC-ING — Ingestion (workers)

Kéo dữ liệu theo Lookback Tier, lưu Raw Payload R2, chạy bù, backfill.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ING-001 | Worker runtime: BullMQ, rate limit, lock, R2 raw store, ingest stream | W2 | 5 | high | critical | FND-002, FND-005, CTR-004 | — |
| ING-002 | Job FX hằng ngày | W3 | 2 | low | high | ING-001, CON-003, CTR-002 | — |
| ING-003 | Puller Meta: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | W3 | 5 | high | high | ING-001, CON-001 | SPK-003 |
| ING-004 | Puller Google Ads: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | W3 | 5 | high | high | ING-001, CON-001 | SPK-001 |
| ING-005 | Puller TikTok: delivery theo giờ cấp ad + cấu trúc campaign/ad/media | W3 | 5 | high | high | ING-001, CON-001 | SPK-003 |
| ING-006 | Puller Adjust: mmp-hot, cohort-maturity, SKAN | W3 | 5 | high | high | ING-001, CON-003 | SPK-002 |
| ING-007 | Lập lịch tier, gap recovery, khám phá Ad Account, backfill 90 ngày | W3 | 5 | high | high | ING-001, CTR-002 | ING-003, ING-004, ING-005, ING-006 |
| ING-008 | Enrichment sync từ Ads Management | W3 | 3 | medium | high | ING-001, CTR-004 | EXT-001 |

## EPIC-CORE — data-core: chuẩn hóa & ghi

Rust chuẩn hóa, kiểm tra, ghi fact, rollup, phục vụ analytics.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-006 | Thư viện chỉ số dẫn xuất (Rust, thuần) | W1 | 3 | medium | critical | FND-003 | — |
| CORE-001 | Consumer ingest.raw + khung normalizer (FX, UTC+7, validate) | W3 | 5 | high | critical | FND-003, CTR-004, CTR-002 | — |
| CORE-002 | Normalizer Meta, Google, TikTok | W4 | 5 | high | high | CORE-001, CTR-005 | SPK-001, SPK-003 |
| CORE-003 | Normalizer Adjust → fact_cohort_daily, active revenue, SKAN | W4 | 5 | high | high | CORE-001, CTR-005 | SPK-002 |
| CORE-004 | Writer: COPY + upsert có điều kiện, watermark, revision, Anomaly Hold | W4 | 8 | very_high | critical | CORE-001, CTR-002 | — |
| CORE-005 | Rollup và tính lại khi FX/mapping đổi | W5 | 5 | high | high | CORE-004 | — |
| CORE-007 | Analytics HTTP nội bộ (/internal/analytics/*) | W6 | 5 | high | high | CORE-006, CORE-005, CTR-004 | EVA-004 |

## EPIC-EVA — Đánh giá

Data Trust, Score, Gate, Label, Lift, phát hiện Orphan/Unmapped.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EVA-001 | Data Trust: Coverage, Freshness, Revision Stability | W3 | 3 | medium | high | CORE-006, CTR-002 | — |
| EVA-002 | Peer Group percentile + Score + chế độ platform-only | W3 | 5 | high | critical | CORE-006, CTR-003 | — |
| EVA-003 | Gate + máy trạng thái Label + label_history | W4 | 5 | high | critical | EVA-001, EVA-002 | — |
| EVA-004 | Job Evaluation hằng ngày | W6 | 3 | medium | high | EVA-003, CORE-005 | — |
| EVA-005 | Lift + khoảng tin cậy Wilson, basis mmp/platform_only | W6 | 3 | medium | high | EVA-003, CRE-002 | — |
| EVA-006 | Phát hiện Orphan & Unmapped Campaign → data_health_alerts | W5 | 2 | low | high | CORE-004, CORE-003 | — |

## EPIC-CRE — Creative identity & attribute

Gộp Platform Media thành Creative, quản lý Creative Attribute nhiều nguồn.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CRE-001 | Creative Identity: pHash thumbnail, tự gộp, gộp/tách tay | W5 | 5 | medium | high | ING-001, CTR-001, IAM-003 | ING-003 |
| CRE-002 | Creative Attribute: nhiều nguồn, Naming Convention có phiên bản, sửa tay | W5 | 5 | medium | high | CTR-003, IAM-003 | — |
| CRE-003 | Áp dụng enrichment Ads Management vào identity & attribute | W6 | 2 | low | high | ING-008, CRE-001, CRE-002 | — |

## EPIC-AI — AI layer

LlmGateway, Evidence Pack, verifier, Recommendation, Insight, AI attribute.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AI-001 | LlmGateway: Gemini + OpenAI, cấu hình theo purpose, ngân sách, ai_runs | W3 | 5 | medium | high | FND-002, CTR-003 | — |
| AI-002 | Evidence Pack builder (Rust, /internal/evidence-pack) | W5 | 3 | medium | high | EVA-003, CTR-004 | — |
| AI-003 | Verifier + Recommendation (EVALUATION_EXPLAIN) + eval set | W5 | 5 | high | critical | AI-001, CTR-004, IAM-003 | AI-002 |
| AI-004 | Insight drafting (INSIGHT_DRAFT) + API duyệt Insight | W7 | 3 | medium | high | AI-001, EVA-005, IAM-003 | — |
| AI-005 | AI gắn Creative Attribute (CREATIVE_ATTRIBUTES) | W6 | 3 | medium | high | AI-001, CRE-002 | CRE-001 |

## EPIC-API — Dashboard API & Cost Export

API cho Frontend và Cost Export cho Cost Consumer.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| API-001 | Dashboard API đọc số liệu (proxy data-core + RBAC + App Scope) | W5 | 3 | medium | high | IAM-003, CTR-004, CTR-006 | CORE-007 |
| API-002 | API vận hành: Data Health, Anomaly release, Formula Version, FX override | W6 | 3 | medium | high | IAM-003, IAM-005, CTR-003, CTR-002 | — |
| EXP-001 | Cost Export GET /api/export/cost (Rust) + cache | W6 | 3 | medium | high | CORE-005, CTR-004, CTR-003 | — |

## EPIC-FE — Frontend

Hiện thực các màn hình theo prototype đã duyệt.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FE-001 | App shell + component nền theo design system | W1 | 5 | medium | critical | FND-004 | CTR-006 |
| FE-002 | Màn đăng nhập, 2FA, Step-up dialog | W2 | 3 | medium | high | FE-001, CTR-006 | IAM-002 |
| FE-003 | Overview, Campaigns, Campaign detail | W2 | 5 | medium | high | FE-001, CTR-006 | API-001, AI-003 |
| FE-004 | Creatives + Creative detail (attribute, gộp/tách) | W2 | 3 | medium | high | FE-001, CTR-006 | CRE-001, CRE-002 |
| FE-005 | Insights + Lift | W2 | 3 | medium | high | FE-001, CTR-006 | AI-004 |
| FE-006 | Sức khỏe dữ liệu | W2 | 3 | medium | high | FE-001, CTR-006 | API-002 |
| FE-007 | Cài đặt: Kết nối, Apps, Naming, Formula, FX | W2 | 5 | medium | high | FE-001, CTR-006 | CON-002, API-002 |
| FE-008 | Cài đặt: Users, Roles, ma trận quyền, Bảo mật, Audit, API keys | W2 | 5 | medium | high | FE-001, CTR-006 | IAM-005 |
| FE-009 | E2E Playwright các luồng chính | W6 | 3 | medium | high | FE-002, FE-003, FE-005, FE-008, API-001, AI-003, IAM-005 | — |

## EPIC-OPS — CI, quan sát, triển khai

CI, log/metrics, triển khai VPS.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OPS-001 | CI GitHub Actions | W1 | 3 | medium | high | FND-002, FND-003, FND-004 | FND-001 |
| OPS-002 | Quan sát: log có cấu trúc, metrics Prometheus, healthz | W4 | 3 | medium | high | ING-001, CORE-001 | AI-001 |
| OPS-003 | Triển khai VPS: Dockerfile, compose prod, Caddy TLS, backup R2 | W2 | 5 | high | high | OPS-001 | OPS-002, CORE-007, API-001, FE-003 |

## EPIC-EXT — Ads Management (repo khác)

Endpoint nội bộ cung cấp Creative enrichment.

| ID | Task | Wave | Điểm | Độ khó | Ưu tiên | Phụ thuộc cứng | Phụ thuộc mềm |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EXT-001 | Ads Management: GET /internal/v1/creatives (repo ads-management) | W2 | 3 | medium | high | CTR-004 | — |
