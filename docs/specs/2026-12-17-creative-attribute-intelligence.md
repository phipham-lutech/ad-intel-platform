# Creative Attribute Intelligence

Ngày: 2026-12-17 · Trạng thái: Draft · Liên quan: GLOSSARY (Tri thức Creative), ADR 0005, ADR 0014, spec MVP mục 7.7

## 1. Nhu cầu

- **Team UA**: biết hook, concept, CTA, nhân vật nào mang ROAS tốt để nhân bản. Cách làm: AI gắn Creative Attribute cho
  từng video, cộng dồn Spend và ROAS theo từng giá trị trên toàn bộ Creative (**Attribute Performance**).
- **Team Mobile**: với một App (Store ID), trong các Creative đang quảng cáo cho App đó, Creative tốt thường là format gì,
  concept gì, hook kiểu gì, hook đặt ở giây thứ mấy (**Winning Pattern**).
- **Creative detail**: bảng Attribute đang trống 7/10 và không có số; mỗi giá trị cần kèm số liệu của giá trị đó trong App.

## 2. Hiện trạng (đã kiểm chứng trong code)

> **Cập nhật 2026-12-21.** Bảng dưới là hiện trạng lúc viết spec. Đối chiếu lại với code: dòng 1 đến 7 đã được xử lý
> (`ai-attributes` chạy trên queue riêng mỗi 5 phút, prompt `attrs-v3` nhận thumbnail hoặc video facts kèm tên
> Creative, phân tích lại theo `prompt_version`, có cột `creative_ai_analyses.summary`, Naming bỏ hậu tố ` (n)` và đọc
> token `NxM`, có Attribute `character`, `enrichment-sync` và `enrichment-apply` đã đăng ký). Dòng 8 chưa kiểm tra lại.
> Điểm nghẽn còn lại là độ phủ video facts: giá trị đọc từ một thumbnail bị chặn confidence tối đa 0.50 nên không
> bao giờ đạt ngưỡng 0.9 của Lift, Attribute Performance và Winning Pattern.


| # | Vấn đề | Chỗ | Hệ quả |
|---|---|---|---|
| 1 | Job `ai-attributes` chưa nối vào workers (DEF-AI005-02) | `apps/workers/src/runtime/ingestion-host.ts` | Không Creative mới nào được gắn Attribute |
| 2 | AI chỉ nhận 1 thumbnail 480×480, không tên, không video (DEF-AI005-01) | `jobs/ai-attributes/prompt.ts`, `pullers/meta/fields.ts:79` | pace, CTA, audience, proof, ratio bị bỏ hoặc < 0.7 |
| 3 | Creative đã `analyzed` không bao giờ được phân tích lại | `pg-ai-attribute-store.ts:34-46` | Đổi prompt/catalog không lấp được chỗ trống |
| 4 | `summary` bị gán cứng `null`, không có cột lưu | `pg-creative-detail-reader.ts:119` | "Model không trả tóm tắt" |
| 5 | Naming chỉ chạy khi tạo Naming Convention, khớp tuyệt đối (`9x16 (3)` hỏng cả tên) | `naming/parse.ts`, `naming.service.ts` | aspect_ratio trống dù tên có `9x16` |
| 6 | Catalog thiên về game, không có giá trị short drama, không có Character | migration `cre_002` | Gắn sai (`motion` cho phim) hoặc bỏ |
| 7 | Enrichment Ads Management chưa nối (DEF-CRE003-01) | `pullers/ads-management/handler.ts` | Mất concept/hook/visual/summary từ Ads Management |
| 8 | Lift không bao giờ được tính, `GET /lift` trả 501 (DEF-103) | `eval/lift/store.rs:203` | Không có số theo Attribute |

## 3. Phạm vi

### A. Điền đủ Creative Attribute

- **A1** Nối `ai-attributes` vào workers trên queue `ai-attributes` (5 phút), kèm chặn host nội bộ cho thumbnail fetcher
  (DEF-AI005-03) trước khi bật.
- **A2** Prompt `attrs-v2`: gửi thumbnail + tên Creative (tên Ad) + kind (video/image) + kích thước media nếu có; cho
  phép suy luận từ tên (`9x16`, `Film`, `VID`, mã ngôn ngữ); hỏi thêm `summary_vi` ≤ 2 câu mô tả nội dung. Lưu summary
  vào cột mới `creative_ai_analyses.summary`, detail reader trả ra.
- **A3** Phân tích lại một Creative khi `prompt_version` của lần trước khác bản hiện tại, hoặc còn Attribute chưa có giá
  trị tin cậy; mỗi Creative tối đa 1 lần cho mỗi `prompt_version`.
- **A4** Naming: bỏ hậu tố ` (n)` khi chuẩn hóa token; đọc token dạng `NxM` trong tên làm `aspect_ratio` (nguồn naming,
  confidence 0.95) kể cả khi không có Naming Convention.
- **A5** Catalog: thêm Attribute `character` và giá trị cho short drama (bảng 4). Sửa CHECK ở `creative_attributes`,
  `creative_attribute_values`, `lift_results`, danh sách TS/Rust/contracts/Frontend cùng lúc.
- **Sau (ngoài đợt này)**: 3 giây đầu video (DEF-AI005-01), nối enrichment (DEF-CRE003-01), trang quản lý catalog.

### B. Attribute Performance

Phạm vi: App (nhiều), OS, Ad Platform, khoảng ngày, Cohort Age; như trang Creatives.

- Đơn vị: (Creative, App, OS, Ad Platform) giống danh sách Creative; giá trị Attribute lấy từ
  `creative_attributes_effective`, chỉ dùng giá trị tin cậy (manual hoặc confidence ≥ 0.9, như Lift). Đơn vị không có
  giá trị tin cậy vào nhóm `unknown` để tổng các dòng luôn bằng tổng phạm vi.
- Mỗi (attribute, value): số Creative, Spend, tỷ trọng Spend, Impressions, CTR, CPM, Attributed Install, CPI, IPM, ROAS
  (Counted Revenue / Spend của các đơn vị có Cohort), **ROAS coverage** = Spend có Cohort / Spend. Tỷ lệ là tổng tử chia
  tổng mẫu, tính bằng `crate::metrics` (ADR 0001). Hook Rate chỉ trả khi lọc đúng 1 Ad Platform.
- Hook Timing gom khoảng: 0–1s, 1–2s, 2–3s, 3–5s, ≥ 5s (đồng bộ `eval/lift/bucket.rs`).

### C. Winning Pattern (theo App)

- Ứng viên: Creative của App (gộp các Ad Platform, tách OS vì Store ID theo OS) có Spend ≥ `min_spend` (mặc định $100)
  trong khoảng ngày và có Ranking Metric (ROAS cần Cohort; Creative ROAS Pending bị loại khỏi xếp hạng ROAS).
- Top Creative = ⌈n/4⌉ ứng viên đứng đầu theo Ranking Metric; cần n ≥ 8, nếu không trả `insufficient` kèm lý do và số ứng
  viên (UI gợi ý đổi sang Spend).
- Mỗi (attribute, value): `top_count`, `all_count`, `top_share`, `all_share`, `index = top_share / all_share`, Spend và
  ROAS của nhóm Top có giá trị đó. Giá trị **điển hình** của một Attribute: `top_share` cao nhất với `index ≥ 1.2` và
  `top_count ≥ 2`; không có thì "Không nổi bật".
- Hook Timing: trung vị và khoảng p25–p75 của Top so với toàn bộ.
- Kèm danh sách Top Creative (tên, thumbnail, Ranking Metric, Spend) để người xem mở ra xem tận mắt.

### D. Giao diện

- **Creative detail · Attribute**: cột Attribute | Giá trị (nguồn, confidence) | Creative cùng giá trị | Spend | ROAS | so
  với App (ROAS giá trị / ROAS App). Số lấy từ Attribute Performance trong App + OS của Creative, khoảng ngày đang chọn.
  Giá trị khớp Winning Pattern của App được đánh dấu. Bảng giãn đều theo DataTable `layout="even"`, không để khoảng
  trống cuối panel (hàng giãn theo chiều cao hàng của subgrid).
- **Insights** (thay bằng một màn so Platform CPI từ 2026-12-31, xem
  [ADR 0020](../adr/0020-insights-compares-creative-kinds-by-platform-cpi.md)): thêm tab
  "Attribute Performance" (bảng theo từng Attribute, chọn Attribute, sắp theo Spend/ROAS) và tab "Winning Pattern"
  (chọn App, Ranking Metric; mỗi Attribute một dòng: giá trị điển hình, Top x/y vs toàn bộ, index; Hook Timing; lưới
  Top Creative). Prototype trước khi code thật.

## 4. Catalog bổ sung (migration, admin sửa được sau)

| Attribute | Thêm |
|---|---|
| format | film, live_action, slideshow |
| concept | romance, revenge, billionaire, werewolf, rebirth, family_drama, mystery, comedy |
| hook_type | cliffhanger, conflict, plot_twist, emotional |
| character (mới) | female_lead, male_lead, couple, ceo, villain, child, elder, creature, gamer, none |
| opening_visual | action_scene, dialogue, close_up |
| cta | watch_now, read_now, download |
| audience | women_18_34, women_35_plus, men_18_34, men_35_plus |

## 5. API

- `GET /creative-attributes/performance?app_id&os&platform&from&to&cohort_age&attribute` → `{scope, total, items:[{attribute,
  value, creatives, spend_usd, spend_share, impressions, ctr, cpm, attributed_installs, cpi, ipm, roas, roas_coverage,
  hook_rate?}]}`.
- `GET /apps/{id}/winning-pattern?from&to&ranking=roas|spend|ipm|ctr|hook_rate&min_spend` → `{status: ready|insufficient,
  reason?, ranking, candidates, top_n, attributes:[{attribute, typical?, values:[{value, top_count, all_count, top_share,
  all_share, index, spend_usd, roas}]}], hook_timing:{top:{p25, median, p75}, all:{...}}, top_creatives:[...]}`.
- Cả hai do `data-core` tính (`/internal/analytics/attribute-performance`, `/internal/analytics/winning-pattern`), API chỉ
  kiểm quyền App Scope và chuyển tiếp, như các báo cáo hiện có.

## 6. Kiểm thử

- Rust: gom nhóm và tỷ lệ tổng-tử/tổng-mẫu, nhóm `unknown`, ROAS coverage, chọn Top ⌈n/4⌉, `insufficient` khi n < 8,
  index và giá trị điển hình, bucket Hook Timing.
- Workers: prompt v2 có tên, parse `summary_vi`, claim lại theo `prompt_version`, chặn host nội bộ, token `NxM` và hậu tố
  ` (n)`.
- API: e2e quyền App Scope; Frontend: bảng Attribute có số, tab Insights, trạng thái loading/empty/insufficient/error.

## 7. Rủi ro và câu hỏi mở

- Chi phí LLM khi phân tích lại toàn bộ Creative: giới hạn theo Spend ≥ $200 như hiện tại, batch 10/5 phút.
- Chỉ dùng giá trị tin cậy nên lúc đầu nhóm `unknown` lớn; UI phải hiện tỷ trọng `unknown` để không đọc sai.
- Giá trị catalog cho short drama là đề xuất ban đầu, cần Team UA rà lại.
