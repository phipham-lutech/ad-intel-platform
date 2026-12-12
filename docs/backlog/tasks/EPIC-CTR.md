# EPIC-CTR — Contract & schema

Chốt schema DB, contract TS↔Rust, OpenAPI và golden fixtures để các nhóm làm song song.

## CTR-001 — Migration: danh mục & định danh

**Mục tiêu:** Tạo bảng danh mục và định danh: apps, ad_platforms, credentials, ad_accounts, campaigns, ad_sets, ads, platform_media, creatives, creative_links, adjust_app_map, adjust_campaign_map.

**Trong phạm vi:**
- File SQL trong dải timestamp 20261213000100–20261213000199
- Ràng buộc unique theo spec §9.1 (bundle_id+os, platform_code+external_id…)
- campaigns.app_id NULL + app_mapping_source
- Seed ad_platforms: meta, google, tiktok

**Ngoài phạm vi:** Bảng fact; Bảng đánh giá/IAM

**Tiêu chí chấp nhận:**
- [ ] `dbmate up` rồi `dbmate down` toàn bộ chạy sạch trên Postgres 17
- [ ] Test SQL (pgTAP hoặc script) kiểm unique (platform_code, external_id) của campaigns
- [ ] Không cột nào dùng campaign name làm khóa

**Phụ thuộc:**
- FND-005 (hard): Cần dbmate + Postgres 17 để chạy và kiểm migration

**File sở hữu:** `Backend/db/migrations/20261213000100_*`, `Backend/db/tests/catalog*`
**Truy vết:** SPEC-9.1

## CTR-002 — Migration: fact, rollup, FX, watermark, partition

**Mục tiêu:** Tạo bảng fact theo độ chi tiết (ADR 0002), rollup, fx_daily_rates, ingestion_watermarks, spend_revisions, anomaly_holds, data_health_alerts, fact_skan_daily; partition tháng và index §9.2.

**Trong phạm vi:**
- Dải timestamp 20261213000200–299
- Partition RANGE theo reporting_date/install_date, tạo sẵn 2 tháng + hàm tạo partition tháng tiếp theo
- Index: BRIN observed_at, covering (app_id, os, reporting_date, reporting_hour) INCLUDE (spend_usd), partial WHERE NOT finalized
- Cột tiền NUMERIC; fx_provisional, hourly_unavailable

**Ngoài phạm vi:** Logic ghi dữ liệu

**Tiêu chí chấp nhận:**
- [ ] Migration up/down sạch
- [ ] EXPLAIN truy vấn Cost Export 1 app/os/31 ngày dùng Index Only Scan trên dữ liệu mẫu 1M dòng
- [ ] Insert dòng ngoài khoảng partition bị từ chối hoặc vào partition mặc định có cảnh báo (chọn một, ghi lại)

**Phụ thuộc:**
- CTR-001 (hard): Khóa ngoại tới ads/campaigns/apps

**Giả định / rủi ro:**
- Sai partition key gây write amplification; review bởi database specialist

**File sở hữu:** `Backend/db/migrations/20261213000200_*`, `Backend/db/tests/fact*`
**Truy vết:** SPEC-9.1, SPEC-9.2, ADR-0002

## CTR-003 — Migration: đánh giá, creative, AI, IAM

**Mục tiêu:** Tạo bảng formula_versions, evaluations, label_history, creative_attributes (+ view effective), naming_conventions, lift_results, insights, ai_runs, recommendations, ai_budgets, users, roles, role_permissions, user_permission_overrides, user_app_scope, sessions phụ (nếu cần), audit_log, api_keys, security_settings.

**Trong phạm vi:**
- Dải timestamp 20261213000300–399
- evaluations unique (eval_date, level, subject_id, app_id, os, platform_code); cột platform_only, cohort_age
- lift_results.basis mmp|platform_only
- View creative_attributes_effective chọn nguồn theo ưu tiên manual > enrichment > naming > ai

**Ngoài phạm vi:** Seed user thật

**Tiêu chí chấp nhận:**
- [ ] Migration up/down sạch
- [ ] Test view effective: cùng attribute có 3 nguồn → trả nguồn manual; chỉ ai confidence 0.8 → vẫn trả nhưng kèm confidence
- [ ] formula_versions active bị chặn UPDATE trọng số (trigger) — test

**Phụ thuộc:**
- CTR-001 (hard): Khóa ngoại tới apps/creatives/campaigns

**File sở hữu:** `Backend/db/migrations/20261213000300_*`, `Backend/db/tests/eval*`
**Truy vết:** SPEC-9.1, SPEC-11, SPEC-12

## CTR-004 — Contract JSON Schema TS↔Rust + codegen + drift check

**Mục tiêu:** Định nghĩa contract dùng chung và sinh type cho cả hai ngôn ngữ để các nhóm làm song song trên contract.

**Trong phạm vi:**
- Backend/contracts/schemas: ingest-raw.v1, events.v1 (cohort.batch.completed, fx.updated, spend.revised, mapping.changed), evidence-pack.v1, llm-recommendation-output.v1, llm-insight-output.v1, llm-creative-attributes-output.v1, analytics-*.v1 (overview, campaign-list, campaign-detail, creative-list, cohort-curve), enrichment-creatives.v1 (Ads Management)
- Codegen: TS (Zod) vào packages/contracts-ts, Rust (serde) vào crates/contracts
- Script `pnpm contracts:gen` + check không lệch

**Ngoài phạm vi:** Implementation dùng contract

**Tiêu chí chấp nhận:**
- [ ] Mỗi schema có ≥1 ví dụ hợp lệ và ≥1 không hợp lệ; test cả TS lẫn Rust parse đúng/sai như nhau
- [ ] Tiền trong contract là string decimal; Pending biểu diễn null, Zero là '0'
- [ ] CI-check thất bại khi sửa schema mà chưa gen lại

**Phụ thuộc:**
- FND-002 (hard): Cần workspace TS để chứa type sinh ra
- FND-003 (hard): Cần Cargo workspace để chứa crate contracts

**Giả định / rủi ro:**
- Contract sai làm vỡ nhiều nhóm; review kiến trúc bắt buộc

**File sở hữu:** `Backend/contracts/schemas/**`, `Backend/packages/contracts-ts/**`, `Backend/crates/contracts/**`, `Backend/scripts/contracts-*`
**Truy vết:** SPEC-8.3, SPEC-10, SPEC-12, ADR-0001, ADR-0005

## CTR-005 — Golden fixtures cho chuẩn hóa và tính toán

**Mục tiêu:** Bộ dữ liệu mẫu + kết quả mong đợi dùng cho test hồi quy của data-core.

**Trong phạm vi:**
- Backend/contracts/fixtures/<case>/input/*.json + expected/*.json
- Ca bắt buộc: Meta VND giao ngày 23:45, Google cost_micros, Adjust NULL vs 0, iOS SKAN trễ 48h, view-through > link clicks, revision Spend T-5, Peer Group < 5, fatigued 3 ngày, Ad Account múi giờ khác UTC+7, Provisional FX rồi FX chính thức, campaign không có app_id, creative platform-only
- README mô tả từng ca và công thức tính expected

**Ngoài phạm vi:** Code tính toán

**Tiêu chí chấp nhận:**
- [ ] ≥12 ca, mỗi ca có expected tính tay và giải thích trong README
- [ ] Không chứa dữ liệu thật hay ID tài khoản thật

**Phụ thuộc:**
- SPK-001 (soft): Hình dạng response thật giúp fixture sát thực tế
- SPK-002 (soft): Như trên
- SPK-003 (soft): Như trên

**File sở hữu:** `Backend/contracts/fixtures/**`
**Truy vết:** SPEC-16, SPEC-7

## CTR-006 — OpenAPI pipeline: sinh từ NestJS, client Frontend, drift check

**Mục tiêu:** openapi.yaml sinh tự động từ code api, Frontend sinh type/client từ đó; CI chặn lệch.

**Trong phạm vi:**
- @nestjs/swagger xuất Backend/contracts/openapi.yaml
- Contract-first: khai báo TOÀN BỘ endpoint spec §10.1 dưới dạng controller stub (DTO request/response đầy đủ, handler trả 501 NOT_IMPLEMENTED) để Frontend sinh type ngay
- Frontend: openapi-typescript sinh src/api/schema.d.ts + client fetch có cookie/CSRF + MSW handler sinh từ ví dụ trong openapi
- Quy ước lỗi {code, params} và phân trang cursor trong components

**Ngoài phạm vi:** Logic endpoint (task API/IAM/CON/CRE/AI điền handler, không đổi DTO nếu không qua review kiến trúc)

**Tiêu chí chấp nhận:**
- [ ] openapi.yaml có đủ nhóm endpoint §10.1, mỗi response có ví dụ
- [ ] Frontend gọi một endpoint bất kỳ qua MSW nhận dữ liệu đúng type
- [ ] Script check thất bại khi openapi.yaml không khớp code

**Phụ thuộc:**
- FND-002 (hard): Cần app api
- FND-004 (hard): Cần Frontend để sinh client

**Giả định / rủi ro:**
- openapi.yaml là file sinh dùng chung: mọi task API phải gen lại, xung đột merge xử lý bằng gen lại

**File sở hữu:** `Backend/apps/api/src/openapi/**`, `Backend/contracts/openapi.yaml`, `Frontend/src/api/**`, `Backend/scripts/openapi-*`
**Truy vết:** ADR-0008, SPEC-10.1
