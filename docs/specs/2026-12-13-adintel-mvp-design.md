# AdIntel Platform — MVP Design

- Ngày: 2026-12-13
- Trạng thái: draft v2 (đã qua builder check), chờ chủ dự án duyệt
- Nguồn: blueprint gốc `adintel-claude-blueprint.html` (đã gỡ khỏi repo, xem lại ở commit `33fd25f`), các vòng trao đổi
  2026-12-12/13
- Thuật ngữ: dùng đúng [GLOSSARY.md](../../GLOSSARY.md). Quyết định khó đảo ngược: [docs/adr/](../adr/)

Ký hiệu: **[Đã chốt]** = chủ dự án đã quyết. **[Builder call]** = người viết spec tự quyết, có thể sửa. **[Verify]** =
phải xác minh bằng thực tế khi làm task.

---

## 1. Mục đích

Team UA của công ty mua traffic trên nhiều Ad Platform cho nhiều App. Hiện chưa có chỗ nào gom Spend, Attributed Install
và doanh thu Cohort về một mối, chấm một cách nhất quán Campaign và Creative nào đang thắng, và giải thích vì sao thắng.

AdIntel làm ba việc:

1. **Gom số liệu đúng**: Spend từ Ad Platform (quy USD theo FX Rate từng ngày, giờ UTC+7), Attributed Install và doanh
   thu Ad/IAP/Sub từ MMP (Adjust). Tự chạy bù khi thiếu, chặn dữ liệu bất thường.
2. **Đánh giá nhất quán**: chấm Score, kiểm 5 Gate, gắn Label cho Campaign và Creative.
3. **Gợi ý có căn cứ**: tìm Creative Attribute có Lift cao, AI diễn giải và gợi ý hành động, mọi nhận định đều trích
   bằng chứng và bị code kiểm chứng.

Ngoài ra AdIntel cung cấp Cost Export cho Cost Consumer (service nội bộ, blueprint gọi là "AdMob Service").

## 2. Goals / Non-goals / Anti-goals

**Goals (MVP)**

- G1. Kéo Meta, Google Ads, TikTok và Adjust; Spend theo Reporting Hour, Cohort theo ngày cài đặt.
- G2. Đánh giá được **mọi** Campaign trong các Ad Account đã kết nối, kể cả Campaign tạo tay trên Ad Platform.
- G3. Evaluation cho Campaign và Creative, tách OS, không so chéo Ad Platform.
- G4. Cost Export ổn định, p95 < 50ms (mục tiêu < 5ms khi đọc rollup).
- G5. AI giải thích Evaluation, diễn giải Lift thành Insight, gắn Creative Attribute; không bịa, không nịnh.
- G6. Thêm Ad Platform mới chủ yếu bằng adapter + cấu hình, không sửa phần tính toán.

**Non-goals (MVP, để Phase 2)**

- Evaluation cấp ad set / ad group (schema chừa chỗ, chưa chấm).
- Mintegral, AppLovin.
- OpenSearch k-NN, Pre-Launch Score, băm khung hình video.
- Replay Raw Payload từ R2 và Shadow Backfill công thức (Raw Payload **vẫn được lưu** từ MVP).
- Tự động thao tác lên Ad Platform (bật/tắt/tăng ngân sách). AdIntel chỉ đọc.

**Anti-goals (coi là thất bại dù chạy được)**

- Số liệu AdIntel lệch hóa đơn Ad Platform theo ngày UTC+7.
- Con số tính ở hai nơi cho hai kết quả khác nhau.
- AI đưa ra con số hoặc kết luận không có trong bằng chứng, hoặc đổi theo ý người hỏi.
- Coi Pending là Zero (hoặc ngược lại).
- Phụ thuộc Ads Management để chấm điểm.
- UI nhiều chữ, khó quét.

## 3. Ràng buộc

| Nhóm | Ràng buộc |
|---|---|
| Thời gian | Mọi Reporting Date/Hour là Asia/Ho_Chi_Minh (UTC+7). **[Đã chốt]** |
| Tiền | Lưu `spend_original`, `original_currency`, `fx_rate_applied`, `spend_usd`. Tính toán bằng decimal, không float. |
| Nguyên tử | Chỉ lưu tử số và mẫu số; không lưu tỷ lệ % lấy sẵn từ API. **[Đã chốt — E3]** |
| Quy mô | ~4,700 Creative mới/ngày, ~4,500 Campaign active, ~16M dòng fact/tháng (ước theo blueprint). |
| Hạ tầng | VPS riêng chạy Docker. Postgres 17, Redis 7, Cloudflare R2 (dev: Floci). **[Đã chốt]** |
| Bảo mật | Credential Ad Platform mã hóa AES-256-GCM, nhập qua UI. Không secret nào trong repo/log/ticket. |
| Code | Prettier 120 cột; tối đa 1000 dòng/file; không JSDoc trừ khi thật cần; Conventional Commits; commit không có dấu vết AI. |
| UI | Tiếng Việt qua i18n, thuật ngữ & tên chỉ số tiếng Anh; font Be Vietnam Pro; tối giản chữ; màu theo logo. |

## 4. Các phương án đã cân nhắc

| Chủ đề | Đã chọn | Đã loại | Lý do |
|---|---|---|---|
| Ngôn ngữ backend | Hybrid TS + Rust ngay từ đầu (ADR 0001) | Monorepo TS thuần; Go | Một nơi duy nhất chứa công thức; Rust cho phần tính/ghi nặng. |
| Bảng fact | 3 nhóm theo độ chi tiết (ADR 0002) | Một bảng canonical như blueprint | Tránh cộng trùng Cohort khi gộp theo giờ. |
| Tích hợp Ads Mgmt | API nội bộ, AdIntel kéo (ADR 0003) | CDC; outbox event; đọc chung DB | An toàn, ít gắn kết, sập không ảnh hưởng chấm điểm. |
| Chuẩn hóa điểm | Percentile trong Peer Group (ADR 0004) | Min-max; giá trị tuyệt đối | Cùng thang, chống ngoại lai, không so chéo nền tảng. |
| AI | Advisory + Evidence Pack + verifier (ADR 0005) | Đưa dữ liệu thô / chat tự do | Ít context, kiểm chứng được, chống nịnh. |
| Schema | SQL + dbmate (ADR 0006) | Prisma | Hai ngôn ngữ cùng dùng; cần partition, upsert có điều kiện. |
| Đăng nhập | Mật khẩu + 2FA tùy chọn (ADR 0009) | Google Workspace SSO | Cùng mô hình Ads Management, hỗ trợ user ngoài domain. |

## 5. Người dùng & luồng chính

| Role mặc định | Việc chính |
|---|---|
| viewer | Xem dashboard, Campaign, Creative, Insight trong App Scope. |
| operator | Thêm: duyệt Insight, gộp/tách Creative Identity, sửa Creative Attribute, nhả Anomaly Hold, yêu cầu Recommendation. |
| admin | Thêm: kết nối Ad Account/MMP, Formula Version, FX override, User/Role/Permission. |

Role chỉ là bộ Permission mặc định; mọi quyền có thể grant/revoke theo User (mục 11).

**Luồng hằng ngày của operator:**

1. Mở Tổng quan → lọc App/OS/Ad Platform/khoảng ngày → xem KPI và Campaign đổi Label.
2. Vào Campaign hoặc Creative → xem Gate, Score, Cohort curve, Velocity → yêu cầu Recommendation.
3. Vào Insights → duyệt Insight `proposed`.
4. Vào Data Health khi có cảnh báo Gap, Anomaly Hold, Orphan Campaign, Untracked Ad Account.

## 6. Yêu cầu chức năng

ID dùng làm truy vết cho backlog.

### 6.1 Kết nối nguồn

- **FR-CON-01** Admin thêm credential Meta (System User token + app secret), Google Ads (service account JSON, MCC),
  TikTok (App ID/secret + auth_code đổi token dài hạn) qua UI; Backend kiểm tra hợp lệ rồi mã hóa lưu. Cơ chế xác thực
  port từ `ads-management` (mục 9.5).
- **FR-CON-02** Admin thêm Adjust API token và bảng ánh xạ `App + OS → Adjust app token`.
- **FR-CON-03** Sau khi kết nối, hệ thống liệt kê Ad Account mà credential nhìn thấy; admin chọn Ad Account nào được
  theo dõi và gán App + OS cho từng Ad Account hoặc theo quy tắc ánh xạ Campaign → App.
- **FR-CON-04** Quét định kỳ (mỗi 6 giờ) đọc lại trạng thái Ad Account và phát hiện Untracked Ad Account đang có Spend →
  cảnh báo.
- **FR-CON-05** Thay credential, vô hiệu hóa Ad Account mà không mất lịch sử.
- **FR-CON-06** Kết nối Ads Management làm Enrichment Source (URL + API key), có thể tắt.

### 6.2 Ingestion

- **FR-ING-01** Kéo delivery cấp **ad**, breakdown theo giờ, cho từng Ad Account theo 3 Lookback Tier (mục 8.2).
- **FR-ING-02** Kéo cấu trúc Campaign → Ad → Platform Media (tên, trạng thái, video ID/image hash, thumbnail URL).
- **FR-ING-03** Kéo Adjust: Attributed Install, Ad/IAP/Sub Revenue theo Cohort Age, Active Date Ad Revenue; dimension
  `campaign_id_network`, `creative_id_network` (nếu có), OS, ngày cài đặt; `utc_offset=+07:00`.
- **FR-ING-04** Mọi phản hồi gốc nén zstd, lưu R2 tại `raw/{platform}/{yyyy-mm-dd}/{account}_{sha256}.json.zst`;
  trùng SHA-256 với lần trước thì bỏ qua bước ghi DB.
- **FR-ING-05** Kéo FX Rate → USD hằng ngày lúc 00:05 UTC+7 cho **mọi** Original Currency đang có trong Ad Account
  được theo dõi (chủ yếu VND): Vietcombank (tỷ giá bán) là nguồn chính, open.er-api.com dự phòng;
  admin ghi đè theo ngày. Chưa có tỷ giá thì dùng Provisional FX và tự tính lại khi có.
- **FR-ING-06** Kiểm tra contract payload (spend âm, thiếu currency, OS sai, thiếu field bắt buộc) trước khi chuẩn hóa.
- **FR-ING-07** Gap detector mỗi 30 phút trong khung 14 ngày (T-0…T-14, đúng các ngày của Hot và Stabilization), tự
  đẩy job chạy bù về queue của tier sở hữu ngày đó.
- **FR-ING-08** Anomaly Hold: Spend > 300% trung bình 7 ngày cùng giờ, hoặc Link Click/Install tụt > 80% bất thường →
  giữ lô, cảnh báo; operator nhả, hoặc lần kéo kế tiếp ra số nhất quán thì tự nhả. Lô đang bị giữ **chưa được ghi**
  vào fact; giờ đó tính là `pending_hours` trong Cost Export và không có Watermark `ok`.
- **FR-ING-09** Kéo đặc điểm Creative và ánh xạ Platform Media từ Ads Management qua
  `GET /internal/v1/creatives?updated_since=` mỗi 15 phút; lỗi thì chỉ ghi cảnh báo.

### 6.3 Tính toán & đánh giá

- **FR-EVA-01** Tính các chỉ số mục 7.2 tại thời điểm truy vấn hoặc rollup, không lưu tỷ lệ vào fact.
- **FR-EVA-02** Evaluation hằng ngày (sau batch Cohort, ~03:00 UTC+7) cho mọi Campaign và Creative đã có Spend trong
  `cohort_max_window_days`, theo Formula Version đang active của App + OS.
- **FR-EVA-03** Gắn Label theo mục 7.5; lưu lịch sử Label và lý do (Gate nào trượt).
- **FR-EVA-04** Admin tạo Formula Version mới (trọng số, ngưỡng Gate); version cũ không bị sửa; Evaluation ghi version
  đã dùng.
- **FR-EVA-05** Phát hiện Orphan Campaign (có Install trên Adjust, không khớp Campaign đang theo dõi).

### 6.4 Creative

- **FR-CRE-01** Gom Platform Media thành Creative Identity: ưu tiên ánh xạ Ads Management → perceptual hash thumbnail
  → operator gộp/tách tay.
- **FR-CRE-02** Creative Attribute (10 thuộc tính, mục 7.7) ghi kèm Attribute Source và confidence; ưu tiên
  `manual > enrichment > naming > ai`.
- **FR-CRE-03** Naming Convention có phiên bản, cấu hình theo Ad Account; Creative ghi version đã dùng để tách; tên
  không khớp vào hàng chờ "chưa có Attribute".
- **FR-CRE-04** Bảng Lift theo App + OS + Ad Platform + Cohort Age cho từng giá trị Attribute.

### 6.5 AI

- **FR-AI-01** Recommendation cho một Evaluation (Campaign/Creative): giải thích + hành động (scale/hold/cut/refresh).
- **FR-AI-02** Diễn giải Lift nổi bật thành Insight `proposed`; operator duyệt `confirmed` hoặc bỏ; `retired` khi Lift
  không còn đúng.
- **FR-AI-03** AI gắn Creative Attribute cho Creative chưa có Attribute đủ tin cậy, khi Spend ≥ ngưỡng ($200 mặc định)
  hoặc Label = candidate; mỗi Creative Identity chỉ phân tích một lần.
- **FR-AI-04** Ngân sách AI theo ngày (admin cấu hình); hết ngân sách thì dừng, không lỗi hệ thống.
- **FR-AI-05** Theo dõi chi phí, token, độ trễ, tỷ lệ bị verifier từ chối theo purpose/provider/model.

### 6.6 Cost Export

- **FR-EXP-01** `GET /api/export/cost` (mục 10.2), xác thực theo Cost Consumer (API key, IP, chữ ký HMAC), đọc dữ liệu theo campaign và tiền gốc, không cache. Số liệu phản ánh ngay
  Spend đã điều chỉnh trong khung 30 ngày (mục 9.3), tỷ giá chính thức thay Provisional FX, và Anomaly Hold đã được nhả.

### 6.7 Truy cập

- **FR-IAM-01..07** Mục 11.

## 7. Mô hình tính toán

Toàn bộ mục này được hiện thực **chỉ** trong `crates/data-core` (ADR 0001). Mọi công thức có golden test.

### 7.1 Chỉ số nguyên tử (lưu trong fact)

| Chỉ số | Nguồn | Mapping |
|---|---|---|
| spend_original, original_currency | Ad Platform | Meta/TikTok `spend`; Google `metrics.cost_micros / 1e6` |
| spend_usd | Tính lúc chuẩn hóa | `spend_original / fx_rate_applied` (USD thì rate = 1) |
| impressions, reach | Ad Platform | reach chỉ có ở cấp ngày; không cộng reach theo giờ |
| link_clicks | Ad Platform | Meta `inline_link_clicks`; TikTok `clicks`; Google `metrics.clicks` |
| all_clicks | Ad Platform | Meta `clicks`; còn lại = link_clicks |
| click_through_installs, view_through_installs | Ad Platform | Chỉ event install; Meta tách qua `action_attribution_windows`; Google/TikTok **[Verify]** |
| hook_views | Ad Platform | Meta `video_3_sec_watched_actions`; TikTok `video_watched_2s`; Google: NULL |
| video_plays | Ad Platform | Mẫu số phụ cho Hook Rate (lưu để dùng sau) |
| attributed_installs | Adjust | NULL = Pending, 0 = Zero |
| ad_rev / iap_rev / sub_rev theo Dx | Adjust | Lũy kế tới Cohort Age Dx |
| mmp_clicks, mmp_impressions | Adjust | Đối soát click spam |
| retention_users theo Dx | Adjust | Nếu Adjust trả được **[Verify]**; dùng cho S_ret |

### 7.2 Chỉ số dẫn xuất

| Chỉ số | Công thức |
|---|---|
| CPM | spend_usd / impressions × 1000 |
| Link CTR | link_clicks / impressions × 100 |
| CPC | spend_usd / link_clicks |
| CT CVR | click_through_installs / link_clicks × 100 (≤ 100%) |
| MMP CVR | attributed_installs / link_clicks × 100 |
| IPM | attributed_installs / impressions × 1000 |
| CPI | spend_usd / attributed_installs |
| Platform CPI | spend_usd / (click_through_installs + view_through_installs) |
| ROAS Dx (All/Ad/IAP/Sub) | rev_Dx / spend_usd của ngày cài đặt |
| LTV Dx | rev_Dx / attributed_installs của Cohort |
| Hook Rate | hook_views / impressions × 100, riêng từng Ad Platform |
| Velocity[t] | M[t] − M[t−1] (theo ngày) |
| Acceleration[t] | Velocity[t] − Velocity[t−1] |

Quy tắc: mẫu số 0 → kết quả NULL (không phải 0). Bất kỳ đầu vào Pending → kết quả Pending. Tổng hợp nhiều dòng luôn
cộng tử số và mẫu số trước rồi mới chia.

### 7.3 Score

```
Score = Σ w_k × S_k     (k ∈ rev, acq, conv, ret, stab, trust; Σ w_k = 1)
```

Mỗi S_k là percentile (0–100) của một chỉ số trong Peer Group (cùng App × OS × Ad Platform × Cohort Age, cùng level
Campaign/Creative), tính trên cửa sổ đánh giá (mặc định 14 ngày gần nhất có Cohort Age ≥ Dx).

**Đơn vị Evaluation** **[Builder call]**: một Evaluation cho mỗi `(eval_date, level, subject_id, app_id, os,
platform_code)`, chấm ở **Cohort Age chính** của App (`apps.cohort_primary_age`, mặc định D7). Một Creative chạy cả
Android và iOS có hai Evaluation riêng. Lift cũng tính ở Cohort Age chính. **[Builder call]** cho
chỉ số nguồn:

| S_k | Chỉ số | Chiều |
|---|---|---|
| S_rev | ROAS D7 doanh thu tính tiền (Cohort Age chính theo App; Ad + IAP/Sub net, ADR 0012) | cao tốt |
| S_acq | CPI | thấp tốt |
| S_conv | IPM | cao tốt |
| S_ret | Retention D7 nếu có; không có thì w_ret chia đều cho các S còn lại | cao tốt |
| S_stab | 100 − hệ số biến thiên (CV) của ROAS theo ngày, kẹp 0–100 | cao tốt |
| S_trust | Data Trust | cao tốt |

Peer Group < 5 thành viên → không tính percentile, Score = NULL, Label tối đa `learning`. **[Builder call]**

Cách tính percentile **[Builder call]** (cả S_stab và S_trust cũng xếp hạng, không lấy giá trị thô):

- Percent rank = 100 × (số giá trị kém hơn + (số giá trị bằng − 1) / 2) / (n − 1), với n là số thành viên có giá trị
  của chỉ số đó. Tốt nhất 100, kém nhất 0; giá trị bằng nhau nhận trung bình hạng (Peer Group đồng nhất → 50).
- Thành viên không có giá trị (Pending hoặc không có) không được xếp hạng và không tính vào n; n < 5 → chỉ số đó không
  có percentile cho ai trong Peer Group.
- Chỉ S_ret (chế độ mmp) và S_stab (chế độ platform-only, khi Creative không có chuỗi ROAS theo ngày) được chia trọng
  số khi **không có**. Đầu vào Pending không được coi là "không có": Score = NULL cho tới khi có giá trị.

Trọng số mặc định **[Builder call]**: rev 0.35, acq 0.20, conv 0.15, ret 0.10, stab 0.10, trust 0.10.

### 7.4 Data Trust

```
Data Trust = 0.5 × Coverage + 0.3 × Freshness + 0.2 × Revision Stability
Coverage            = giờ có Watermark ok / giờ lẽ ra phải có (trong cửa sổ đánh giá) × 100
Freshness           = 100 nếu tuổi lần sync cuối ≤ SLA của tier; giảm tuyến tính về 0 tại 4 × SLA
Revision Stability  = 100 × (1 − |tổng điều chỉnh Spend 30 ngày| / Spend 30 ngày), kẹp 0–100
```

SLA của Freshness trong Data Trust theo tier của ngày Delivery mới nhất của subject: Hot (T-0…T-7) 30 phút,
Stabilization (T-8…T-30) 6 giờ, Cohort Maturity 26 giờ, đo trên lần sync thành công mới nhất của các Ad Account của
subject. Giá trị mặc định ở `SlaConfig::DEFAULT`, hiện chưa đọc từ cấu hình. T-0 kéo mỗi 15 phút (mục 7.6) nên Ad
Account đang chạy luôn nằm trong SLA Hot.

Data Health tính độ tươi riêng, theo từng Ad Account từ lần sync thành công mới nhất: fresh ≤ 1 giờ, late ≤ 4 giờ,
stale nếu cũ hơn. Với `delivery-today` mỗi 15 phút, Ad Account đang chạy luôn fresh; late hay stale nghĩa là việc kéo
của account đó đang lỗi, không phải đang chờ tick.

### 7.5 Gate & Label

| Gate | Điều kiện (ngưỡng trong Formula Version) |
|---|---|
| G1 Days | active_days ≥ winner_min_days (mặc định 7 Android; 10 iOS hoặc App subscription) |
| G2 Spend | spend_usd lũy kế ≥ winner_min_spend_usd (mặc định 2,500) |
| G3 Installs | attributed_installs lũy kế ≥ winner_min_installs (mặc định 400) |
| G4 Trust | Coverage ≥ 90 và Data Trust ≥ 82, không có Pending trong cửa sổ |
| G5 Stability | Good Time Ratio ≥ 68 (Good Day = Score ≥ good_score) |

`good_score` (mặc định 70) và mọi ngưỡng Gate nằm trong Formula Version; số trong bảng là giá trị mặc định.

Thứ tự gán Label (dừng ở điều kiện đầu tiên đúng) **[Builder call]**:

1. Label hôm qua là `winner`, **và** Acceleration của ROAS D7 hoặc IPM âm 3 ngày liên tiếp trong khi Spend không giảm →
   `fatigued`.
2. Label hôm qua là `fatigued`:
   - qua cả 5 Gate và Acceleration không âm 3 ngày liên tiếp → `winner`;
   - Score < `good_score` → `underperform`;
   - còn lại → giữ `fatigued`.
3. Trượt G1, G2 hoặc G3 → `learning`.
4. Qua cả 5 Gate → `winner`.
5. Score ≥ `good_score` → `candidate`.
6. Còn lại → `underperform`.

Creative level **[Đã chốt]**: Attributed Install và doanh thu Cohort cấp Creative chỉ có khi Adjust trả
`creative_id_network` khớp được **[Verify]**. Không có → Evaluation ở chế độ **platform-only**:

- G3 dùng Click-through Install do Ad Platform báo thay cho Attributed Install.
- S_conv = trung bình percentile của Link CTR, Hook Rate (nếu nền tảng có) và CT CVR; S_acq = Platform CPI; S_rev và
  S_ret không tính, trọng số của chúng chia đều cho các S còn lại.
- Label tối đa `candidate`; Evaluation gắn cờ `platform_only = true`.
- Lift platform-only coi `candidate` platform-only là "thắng" và lưu tách riêng (`lift_results.basis = platform_only`),
  không trộn với Lift dựa trên Adjust (`basis = mmp`).

### 7.5b App mapping, backfill, SKAN, FX **[Đã chốt]**

- **Campaign → App**: tự động theo app ID mà Ad Platform ghi trong Campaign (Meta `promoted_object.application_id`,
  Google App campaign `app_id`, TikTok `app_id`); không có thì admin gán tay. Chưa gán được → Spend vẫn lưu với
  `app_id = NULL`, alert `unmapped_campaign` ở Data Health, **không** tính vào Cost Export; khi gán xong thì tự tính lại
  rollup.
- **Backfill khi kết nối Ad Account**: mặc định không có (ADR 0017 mục 14): dự án chỉ kéo 14 ngày gần nhất và
  T-0…T-14 đã thuộc Hot và Stabilization. Đặt `SCHEDULER_BACKFILL_DAYS` lớn hơn 14 thì các ngày từ T-15 trở về trước
  được kéo qua queue ưu tiên thấp (`backfill`), không tranh quota với Hot tier và không ngày nào bị kéo hai lần. Khi
  Ad Account được theo dõi, structure và Delivery T-0 (Meta kèm by-country) được đẩy ngay;
  T-1…T-14 tới từ tick của tier và `gap-recovery` (30 phút một lần, Watermark còn thiếu được tính là Gap). Dữ liệu
  theo giờ lấy trong giới hạn nền tảng còn giữ; cũ hơn lấy theo ngày, ghi `reporting_hour = 0` và cờ
  `hourly_unavailable`. Adjust cũng chỉ đọc T-0…T-14.
- **iOS SKAN**: Evaluation iOS dùng số liệu Adjust thông thường (ATT + phần Adjust ước lượng). SKAN lưu bảng riêng
  `fact_skan_daily` (theo ngày nhận postback, cấp Campaign), cờ `estimated`, chỉ để đối soát và hiển thị.
- **FX Vietcombank**: dùng tỷ giá **bán**.

### 7.6 Lookback & Finalized

| Tier | Khoảng | Tần suất | Nguồn |
|---|---|---|---|
| Today | T-0 | 15 phút | Delivery Ad Platform |
| Hot | T-1…T-7 | T-1 mỗi giờ, T-2…T-7 mỗi 4 giờ | Delivery Ad Platform |
| Stabilization | T-8…T-14 | 4 giờ | Delivery Ad Platform |
| Cohort Maturity | T-8…D_max (T-14) | 1 lần/ngày, 02:00 | Adjust |
| MMP Today | T-0 (tick đầu giờ T-0…T-7) | 15 phút | Adjust Cohort (Attributed Install, doanh thu D0/D1/D3/D7) |
| MMP Hot | T-0…T-7 | 1 giờ | Adjust SKAN (iOS) và Cohort theo quốc gia |

Nhịp đi theo tuổi của ngày ([ADR 0017](../adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md)): T-0 mỗi
15 phút, T-1 mỗi giờ, T-2…T-7 mỗi 4 giờ; Cohort Adjust T-1…T-7 đọc mỗi giờ trong cùng call T-0 của tick đầu giờ.
Stabilization kéo lại T-8…T-14 để bắt điều chỉnh muộn của Ad Platform. Data Trust chọn SLA theo khoảng riêng
(mục 7.4).

Quá D_max (14 ngày) → Finalized, không kéo nữa. D30 không được đọc nên là Pending. Evaluation vẫn đọc số đã lưu trong
`COHORT_MAX_WINDOW_DAYS` (mặc định 60) cho lookback của Gate.

### 7.7 Creative Attribute & Lift

Thuộc tính: format, concept, hook_type, hook_seconds (số), opening_visual, pace_bucket, cta, aspect_ratio, audience,
proof. Giá trị là enum mở rộng được (admin quản lý danh mục), riêng hook_seconds là số được bucket hóa khi tính Lift.

```
Win_Rate(X)  = số Creative winner có X / số Creative đã chấm (không tính learning) có X
Lift(X)      = Win_Rate(có X) / Win_Rate(không có X)
```

Chỉ tính khi mỗi phía có ≥ 20 Creative **[Builder call]**; chỉ dùng Attribute có confidence ≥ 0.9 hoặc nguồn manual.
Kèm khoảng tin cậy (Wilson) để AI và UI không phóng đại Lift từ mẫu nhỏ.

## 8. Kiến trúc

### 8.1 Thành phần

```
Frontend (React SPA) ──HTTP──> api (NestJS/Fastify) ──SQL──> Postgres 17
                                   │  └──HTTP──> data-core (evidence pack, recompute)
                                   └──Redis (session, cache)
workers (NestJS + BullMQ) ──fetch──> Meta / Google / TikTok / Adjust / FX / Ads Mgmt
        │ ──put──> R2 (Raw Payload)
        └──XADD──> Redis Stream "ingest.raw" ──XREADGROUP──> data-core (Rust)
                                                              ├─ normalize + validate + anomaly
                                                              ├─ COPY → staging → upsert fact
                                                              ├─ rollup, evaluation, lift
                                                              └─ Axum: /api/export/cost, /internal/*
Cost Consumer ──HTTP (API key)──> data-core /api/export/cost
```

- `api` và `workers` là hai app NestJS chung một pnpm workspace, khác process.
- **Đường đọc số liệu** **[Builder call]**: mọi truy vấn trả chỉ số (Overview KPI, danh sách Campaign/Creative có sort
  theo CPI/ROAS, Cohort curve) do `data-core` phục vụ qua `POST /internal/analytics/*`. `api` lo xác thực, Permission,
  App Scope, rồi gọi `data-core` kèm danh sách `app_id` được phép và trả kết quả về Frontend. `api` không tự chia tử
  số/mẫu số. Nhờ vậy công thức chỉ nằm ở Rust (ADR 0001).
- `data-core` là một binary Rust có hai vai: consumer Redis Stream và HTTP server Axum. Có thể chạy tách 2 process bằng
  cờ khởi động **[Builder call]**.
- Reverse proxy (Caddy) trước `api` và `data-core` trên VPS, TLS. **[Builder call]**

### 8.2 Queue (BullMQ, phía workers)

| Queue | Lịch | Việc |
|---|---|---|
| `fx-daily` | 00:05 | Lấy FX Rate, ghi DB, đánh dấu Provisional nếu lỗi |
| `delivery-today` | 15 phút (`DELIVERY_TODAY_EVERY_MS`) | Delivery T-0 theo Ad Account; tick đầu giờ kèm by-country |
| `delivery-hot` | 1 giờ | Delivery T-1 mỗi giờ, T-2…T-7 mỗi 4 giờ (ADR 0017) |
| `delivery-stabilize` | 4 giờ | Delivery T-8…T-14 |
| `structure-sync` | 1 giờ | Campaign/Ad/Platform Media + thumbnail |
| `cohort-maturity` | 02:00 | Adjust cho Cohort chưa Finalized |
| `account-discovery` | 6 giờ | Liệt kê lại Ad Account, đọc lại trạng thái hoạt động, tìm Untracked Ad Account |
| `mmp-today` | 15 phút | Adjust Cohort T-0; tick đầu giờ T-0…T-7 (ADR 0017) |
| `mmp-hot` | 1 giờ | Adjust SKAN + Cohort by-country T-0…T-7 |
| `reconciliation` | 03:00 | Đối soát số liệu với nguồn |
| `reconcile-requests` | 1 phút | Yêu cầu đối soát từ Data Health |
| `backfill` | tắt theo mặc định, ưu tiên thấp | Delivery từ T-15 khi `SCHEDULER_BACKFILL_DAYS` > 14 |
| `enrichment-sync` | 15 phút | Ads Management |
| `gap-recovery` | 30 phút | Quét Watermark, đẩy job bù |
| `ai-attributes` | liên tục, giới hạn ngân sách | Gắn Creative Attribute bằng AI |
| `video-facts` | 5 phút | AI trích video facts từ proxy 480p, vài video Meta mỗi tick; queue riêng vì video chạy lâu |
| `ai-insights` | sau Evaluation hằng ngày | Diễn giải Lift → Insight proposed |

Mỗi job khóa idempotent `lock:pull:{platform}:{account}:{date}` (Redis SET NX + TTL); token bucket theo Ad Account;
429/quota → delay job, không retry dồn. Tối đa 5 lần thử, backoff mũ có jitter, sau đó vào DLQ. Job Adjust đọc một
nhóm app mỗi call (`app_token__in`) rồi cắt lại một Raw Payload cho mỗi app và ngày (ADR 0017).

Evaluation, rollup và Lift chạy trong `data-core` theo lịch riêng (tokio cron), kích hoạt sau khi `cohort-maturity`
xong (TS phát sự kiện `cohort.batch.completed` qua Redis Stream).

### 8.3 Contract TS ↔ Rust

- Redis Stream `ingest.raw`: `{ schema_version, source, account_id, kind, reporting_date, hours[], r2_key, sha256,
  fetched_at, fx_provisional }`.
- Redis Stream `events`: `cohort.batch.completed`, `fx.updated`, `spend.revised`.
- HTTP nội bộ `data-core`: `POST /internal/analytics/*` (body JSON, vì danh sách `app_id` có thể dài), `POST /internal/evidence-pack`, `POST /internal/recompute`
  (bảo vệ bằng token nội bộ, chỉ nghe mạng Docker).
- JSON Schema tại `Backend/contracts/schemas/`, sinh Zod (TS) và serde (Rust); CI kiểm tra bản sinh không lệch.

### 8.4 Cấu trúc repo

```
ad-intel-platform/
├── Backend/
│   ├── apps/api/                 NestJS (Fastify adapter)
│   ├── apps/workers/             NestJS + BullMQ
│   ├── crates/data-core/         Rust (Axum, sqlx, rust_decimal, tokio)
│   ├── packages/platform-clients/  Meta/Google/TikTok/Adjust/FX clients (port từ ads-management)
│   ├── packages/shared/          crypto, money, env schema, i18n codes
│   ├── contracts/                schemas/, openapi.yaml, fixtures/ (golden)
│   ├── db/migrations/            dbmate SQL
│   ├── docker-compose.yml        postgres:17, redis:7, floci
│   ├── pnpm-workspace.yaml, Cargo.toml
├── Frontend/                     React + Vite, client sinh từ ../Backend/contracts/openapi.yaml (copy khi tách repo)
├── docs/                         specs/, adr/, backlog/
├── GLOSSARY.md
└── .gitignore, commitlint.config.cjs, .husky/, .editorconfig
```

## 9. Dữ liệu

### 9.1 Bảng chính

Tên cột chi tiết để task migration quyết; dưới đây là khóa và cột bắt buộc.

**Danh mục & định danh**

- `apps(id, store_id, os, name, monetization[iaa|iap|sub|hybrid], cohort_primary_age, created_at)` — unique
  `(store_id, os)`.
- `ad_platforms(code, display_name, is_active, field_mapping jsonb, timezone_cfg)` — registry.
- `ad_accounts(id, platform_code, external_id, name, currency, timezone, is_tracked, credential_id, last_seen_spend_at)`.
- `credentials(id, platform_code, kind, secret_enc, meta jsonb, status, rotated_at)` — mã hóa AES-256-GCM.
- `campaigns(id uuid, platform_code, ad_account_id, external_id, app_id null, app_mapping_source[platform|manual],
  name, status, attribution_window,
  first_seen_at)` — unique `(platform_code, external_id)`.
- `ad_sets(id, campaign_id, external_id, name)` — **chừa chỗ, chưa dùng để chấm**.
- `ads(id, ad_set_id null, campaign_id, external_id, name, platform_media_id, status)`.
- `platform_media(id, platform_code, ad_account_id, external_ref, kind[video|image|playable], thumbnail_url, phash,
  creative_id)`.
- `creatives(id uuid, display_name, created_at)` — Creative Identity; `creative_links(creative_id, platform_media_id,
  source[enrichment|phash|manual], confidence, decided_by)`.
- `adjust_app_map(app_id, adjust_app_token)`; `adjust_campaign_map(campaign_id, adjust_network, adjust_campaign_key)`.

**Fact** (partition RANGE theo `reporting_date`, mỗi tháng một partition, tạo trước 2 tháng)

- `fact_delivery_hourly(reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code, spend_original,
  original_currency, fx_rate_applied, fx_provisional, spend_usd, impressions, link_clicks, all_clicks,
  click_through_installs, view_through_installs, hook_views, video_plays, observed_at)` — PK `(reporting_date,
  reporting_hour, ad_id)`.
- `fact_delivery_daily_reach(reporting_date, ad_id, reach)` — reach không cộng được theo giờ.
- `fact_cohort_daily(install_date, campaign_id, creative_id null, app_id, os, is_skan, attributed_installs null,
  ad_rev jsonb, iap_rev jsonb, sub_rev jsonb, retention jsonb, mmp_clicks, mmp_impressions, finalized, observed_at)` —
  JSONB khóa `d0,d1,d3,d7,d14,d30`, giá trị decimal dạng chuỗi.
- `fact_active_ad_revenue(reporting_date, app_id, os, campaign_id, ad_rev)`.
- `fact_skan_daily(postback_date, campaign_id, app_id, installs, conversion_values jsonb, revenue_estimated, observed_at)`
  — chỉ đối soát.

**Rollup**

- `agg_app_hourly_spend(reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, spend_original_by_ccy
  jsonb, impressions, link_clicks, updated_at)` — nguồn của Cost Export.
- `agg_campaign_daily(reporting_date, campaign_id, …tổng delivery…)`, `agg_creative_daily(reporting_date, creative_id,
  platform_code, …)`.

**Đánh giá**

- `formula_versions(id, app_id, os, weights jsonb, thresholds jsonb, status[draft|active|retired], created_by,
  activated_at)` — bất biến sau khi active.
- `evaluations(id, eval_date, level[campaign|creative], subject_id, app_id, os, platform_code, cohort_age,
  formula_version_id, peer_group_key, peer_size, component_scores jsonb, score, gates jsonb, label, data_trust,
  platform_only, inputs_hash)` — unique `(eval_date, level, subject_id, app_id, os, platform_code)`.
- `label_history(subject, from_label, to_label, changed_on, reason jsonb)`.
- `creative_attributes(creative_id, attribute, value, source, confidence, naming_version_id null, decided_by null,
  updated_at)` — nhiều nguồn cùng tồn tại; view `creative_attributes_effective` chọn nguồn ưu tiên cao nhất.
- `naming_conventions(id, ad_account_id, version, fields jsonb, status)`.
- `lift_results(computed_on, basis[mmp|platform_only], app_id, os, platform_code, cohort_age, attribute, value, with_n, without_n, win_rate_with,
  win_rate_without, lift, ci_low, ci_high)`.
- `insights(id, status[proposed|confirmed|retired], scope jsonb, statement_code, params jsonb, evidence jsonb,
  ai_text_vi, created_by_run, reviewed_by, reviewed_at)`.

**AI**

- `ai_runs(id, purpose, provider, model, prompt_version, evidence_pack_hash, input_tokens, output_tokens, cost_usd,
  latency_ms, verifier_result, attempts, created_at)`.
- `recommendations(id, evaluation_id, ai_run_id, verdict, claims jsonb, counter_evidence jsonb, actions jsonb,
  status[shown|accepted|rejected], decided_by)`.
- `ai_budgets(purpose, daily_usd_limit)`.

**Vận hành**

- `fx_daily_rates(rate_date, source_currency, target_currency, rate, provider, is_override, fetched_at)`.
- `ingestion_watermarks(platform_code, ad_account_id, reporting_date, reporting_hour, kind, status[pending|ok|
  gap_retrying|anomaly_hold], payload_sha256, r2_key, fx_provisional, last_synced_at)`.
- `anomaly_holds(id, watermark_ref, rule, observed, baseline, status, resolved_by)`.
- `spend_revisions(reporting_date, ad_account_id, old_spend_usd, new_spend_usd, detected_at)` — nguồn của Revision
  Stability.
- `data_health_alerts(id, kind[gap|anomaly|orphan_campaign|untracked_account|unmapped_campaign|enrichment_down|
  fx_provisional|credential_error|ai_key_error], ref,
  status, created_at)`.

**Truy cập**: mục 11.

### 9.2 Index chính

- `fact_delivery_hourly`: BRIN `observed_at`; B-tree `(app_id, os, reporting_date, reporting_hour) INCLUDE (spend_usd)`.
- `fact_cohort_daily`: partial `(install_date, app_id) WHERE NOT finalized`.
- `creative_attributes`: `(attribute, value)`.
- Các khóa ngoại phổ biến của `evaluations`, `ads`, `platform_media`.

### 9.3 Ghi dữ liệu

Rust COPY vào bảng UNLOGGED staging → `INSERT … ON CONFLICT DO UPDATE … WHERE (cột) IS DISTINCT FROM EXCLUDED.(cột)`.
Spend thay đổi trong khung điều chỉnh 30 ngày (T-1…T-30, phủ cả tier Stabilization, cấu hình `SPEND_REVISION_WINDOW_DAYS`)
→ ghi `spend_revisions`, phát `spend.revised`. Revision Stability (mục 7.4) đọc cùng
khung này.

### 9.4 Lưu trữ

- Fact giữ trong Postgres tối thiểu 13 tháng **[Builder call]**; partition cũ hơn có thể detach sau (Phase 2).
- Raw Payload trên R2 giữ 60 ngày (lifecycle rule) **[Builder call]**.
- `ai_runs` giữ 90 ngày.

### 9.5 Port từ ads-management

Copy rồi chỉnh (không chia sẻ package giữa hai repo):

- `shared/crypto/secret-cipher.ts`, `shared/money*`, `shared/concurrency-limiter.ts`.
- Google: `google-jwt.ts`, `google-token.provider.ts`, `google-http.ts`, phân trang `googleAds:search`.
- Meta: `graph-error.ts`, `quota-usage.ts`, `paginate.ts`, helper `appsecret_proof`.
- TikTok: `callTiktok`, đổi auth_code lấy token.
- Mẫu BullMQ module và env schema Zod.
- Tham khảo `ai` module (GeminiClient, semaphore, budget) cho `LlmGateway`.

Viết mới: toàn bộ insights/reporting, Adjust client, FX client.

**[Verify]** Google Ads: ads-management gọi được không có header `developer-token`; AdIntel phải xác minh, nếu cần thì
thêm field developer token vào credential Google.

**[Verify]** Meta insights cấp ad theo giờ: dùng async report job (`POST /act_x/insights` → poll) và breakdown
`hourly_stats_aggregated_by_advertiser_time_zone`; múi giờ Ad Account khác UTC+7 phải quy đổi giờ (chỉ khả thi khi
lệch nguyên giờ; múi lệch nửa giờ ghi cảnh báo).

## 10. Giao diện API

### 10.1 API dashboard (`api`, prefix `/api/v1`)

OpenAPI 3.1 tại `Backend/contracts/openapi.yaml`, sinh từ code NestJS và commit. Nhóm endpoint:

- `auth/*`: login, logout, me, 2FA setup/verify/disable, step-up, đổi mật khẩu.
- `apps`, `ad-accounts`, `credentials`, `adjust-mappings`, `naming-conventions`.
- `overview?app&os&platform&from&to`: KPI + chuỗi theo ngày.
- `campaigns`, `campaigns/:id`, `creatives`, `creatives/:id`: danh sách có lọc/sort/phân trang cursor; chi tiết gồm Gate,
  Score, Cohort curve, Velocity.
- `creatives/:id/attributes` (PUT manual), `creatives/merge`, `creatives/:id/split`.
- `insights` (list, PATCH status), `lift`.
- `recommendations` (POST yêu cầu cho evaluation; PATCH accept/reject).
- `data-health/*`: gaps, anomaly-holds (POST release), alerts.
- `formula-versions`, `fx-rates` (GET, PUT override).
- `users`, `roles`, `permissions` (catalog), `users/:id/overrides`, `users/:id/app-scope`, `settings/security`.

Lỗi: `{ code: "UPPER_SNAKE", params?: {} }`; Frontend dịch qua i18n. Không trả chuỗi tiếng Việt từ Backend.

### 10.2 Cost Export (`data-core`)

Một endpoint dùng chung cho nhiều Cost Consumer. Trả Spend theo campaign, nhóm theo Ad Platform, mỗi campaign giữ đúng tiền tệ gốc. Không quy đổi, không cộng tổng ở bất kỳ cấp nào; Cost Consumer tự quy đổi và cộng.

```
GET /api/export/cost?store_id=com.x&platform=meta,tiktok&from=YYYY-MM-DD&to=YYYY-MM-DD
Header: X-Api-Key, X-Timestamp, X-Signature
200 {
  "store_id", "from", "to", "timezone": "Asia/Ho_Chi_Minh",
  "platform_filter": ["meta", "tiktok"],
  "by_platform": [{
    "platform": "meta",
    "campaigns": [{ "campaign_id": "cmp_0001", "name": "UA_VN_Android_Install",
                    "currency": "USD", "cost": "300.0000" }]
  }],
  "data_as_of": "2026-12-20T22:41:00+07:00"
}
```

**Tham số**
- `store_id` — bắt buộc. Mã của App trên store: package name Google Play hoặc App Store ID iOS (xem Store ID trong [GLOSSARY.md](GLOSSARY.md)). Tra cứu `apps` theo `store_id`; mỗi OS có mã store riêng nên tổng cả Android và iOS là hai lần gọi. Thiếu → 400 `STORE_ID_REQUIRED`.
- `platform` — bắt buộc. Slug cố định: `meta`, `google`, `tiktok`, `mintegral`, `applovin`; nhiều giá trị ngăn cách bằng dấu phẩy. Thiếu → 400 `PLATFORM_REQUIRED`. Không hợp lệ hoặc rỗng → 400 `PLATFORM_INVALID` với `params.value`.
- `from`, `to` — tùy chọn, dạng `YYYY-MM-DD` theo `Asia/Ho_Chi_Minh`. Không truyền `to` thì lấy hôm nay; không truyền `from` thì lấy 3 tháng trước `to`, nhưng không quá 92 ngày. Yêu cầu `from ≤ to` và tối đa 92 ngày; vi phạm → 400 `EXPORT_RANGE_INVALID`.

**Cost Consumer**

Mỗi Cost Consumer là một service nội bộ, có cấu hình riêng:

| Thuộc tính | Ý nghĩa |
|---|---|
| `name` | Tên service, dùng trong lịch sử gọi |
| `api_key` | Gửi trong `X-Api-Key`. Chỉ lưu hash |
| `signing_secret` | Khóa HMAC riêng. Lưu mã hóa at rest, vì cần giữ giá trị gốc để tính lại chữ ký |
| `ip_allowlist` | Danh sách IP hoặc CIDR được phép gọi |
| `store_ids` | Danh sách `store_id` được phép đọc. Gọi với `store_id` ngoài danh sách → 403 `STORE_ID_FORBIDDEN` |
| `status` | `active` hoặc `revoked`. Xoay key: tạo key mới, revoke key cũ |

Mỗi consumer một cấu hình. Không dùng chung key giữa các consumer, để có thể thu hồi từng service độc lập.

**Quy tắc**
- Dữ liệu tính đến thời điểm xử lý request, gồm cả giờ hiện tại đã ingest. Không có khung giờ và không có `pending_hours`. `data_as_of` là mốc dữ liệu mới nhất đã ghi vào hệ thống.
- `cost` là tiền gốc của campaign, theo `currency` của chính campaign. Không quy đổi FX, không có `total` ở cấp response hay cấp platform.
- Platform được yêu cầu nhưng không có campaign nào, hoặc chưa kết nối Ad Account: `campaigns: []`, không báo lỗi.
- Campaign chưa gán App (`app_id = NULL`) không xuất hiện trong response (mục 7.5b).
- Số tiền là chuỗi decimal.
- Nguồn dữ liệu: `fact_delivery_hourly`, đã có `campaign_id`, `spend_original`, `original_currency`. Cách tổng hợp theo campaign và ngày cần kiểm chứng bằng `EXPLAIN` (xem `Backend/db/README.md`) để giữ p95 trong mục G4.
- Không cache. Lý do: số T-0 được kéo mỗi 15 phút, cache làm dữ liệu cũ hơn nhịp gọi.

**Bảo mật** (chi tiết ở mục 11). Thiết kế đơn giản, không dùng mTLS:
- IP allowlist theo consumer, kiểm tra ở ingress và trong app. Sai IP → 403 `IP_NOT_ALLOWED`.
- `X-Api-Key` xác định consumer. Sai hoặc revoke → 401 `UNAUTHENTICATED`.
- `X-Timestamp`: lệch quá ±5 phút → 401 `TIMESTAMP_INVALID`.
- `X-Signature` = `HMAC-SHA256(signing_secret, method + "\n" + path + "\n" + sorted_query + "\n" + timestamp)`, so sánh constant-time. Sai → 401 `SIGNATURE_INVALID`.
- Không có nonce. Chấp nhận rủi ro replay trong cửa sổ 5 phút, đổi lấy cấu hình đơn giản. Khi cần chặt hơn thì thêm nonce bằng Redis `SET NX`.
- Bắt buộc TLS, rate limit theo consumer, không ghi key hay signing secret vào log.
- **Lịch sử gọi:** mọi lần gọi đều được ghi, kể cả lần bị từ chối. Mỗi bản ghi gồm thời điểm, consumer, IP, `store_id`, `platform`, `from`, `to`, mã trạng thái và thời gian xử lý. Thời gian lưu giữ **[Builder call]**.

**Chưa chốt:**
- Thời gian lưu lịch sử gọi. **[Builder call]**


## 11. Xác thực & phân quyền

- **FR-IAM-01** Đăng nhập email + mật khẩu (scrypt), session cookie HttpOnly lưu Redis, CSRF token, khóa tạm sau nhiều
  lần sai.
- **FR-IAM-02** 2FA TOTP tùy chọn trong hồ sơ, kèm recovery codes. Bắt buộc khi: Role có cờ `require_2fa`, hoặc cờ hệ
  thống `require_2fa_all`. User thuộc diện bắt buộc mà chưa bật → chỉ vào được màn hình cài 2FA.
- **FR-IAM-03** Step-up Auth (nhập lại mật khẩu/TOTP, hiệu lực 10 phút) cho: credential, Formula Version, User/Role,
  cờ bảo mật.
- **FR-IAM-04** Permission khai báo trong code dạng `feature.action` (catalog sinh ra API cho UI ma trận). Route không
  có `@RequirePermission` bị chặn; test kiến trúc kiểm tra.
- **FR-IAM-05** Quyền hiệu lực = Permission của Role ∪ grant − revoke. Super Admin có mọi Permission và mọi App.
- **FR-IAM-06** App Scope: User chỉ thấy dữ liệu của App được gán (hoặc tất cả); áp ở tầng truy vấn, không chỉ ở UI.
- **FR-IAM-07** Audit log mọi thao tác ghi (ai, gì, khi nào, trước/sau), xem được trong Settings.
- **FR-IAM-08** Super Admin là cờ trên User; chỉ Super Admin thao tác được lên Super Admin và luôn còn ít nhất một.
- **FR-IAM-09** Người không phải Super Admin chỉ cấp được Permission và App mà chính họ có.
- **FR-IAM-10** Xóa User là xóa mềm; Role hệ thống hoặc đang được dùng không xóa được. Chi tiết:
  [spec RBAC](2026-12-29-rbac-user-permission-management.md).

Catalog Permission ban đầu **[Builder call]**:

| Feature | Actions |
|---|---|
| overview | view |
| campaigns | view, request_recommendation |
| creatives | view, edit_attributes, merge_split, request_recommendation |
| insights | view, review |
| data_health | view, release_hold, run_backfill |
| connections | view, manage |
| formulas | view, manage |
| fx | view, override |
| users | view, create, update, delete |
| roles | view, create, update, delete |
| security | manage |
| audit | view |
| export_keys | manage |

## 12. AI Layer

- `LlmGateway` interface; adapter Gemini và OpenAI; cấu hình `purpose → {provider, model, fallback, temperature,
  max_tokens, prompt_version}`. Purpose: `EVALUATION_EXPLAIN`, `INSIGHT_DRAFT`, `CREATIVE_ATTRIBUTES`.
- Evidence Pack do `data-core` dựng (`POST /internal/evidence-pack`): dữ kiện đánh mã `E1…En`, mỗi dữ kiện
  `{id, metric, stat, value, unit, cohort_age?, peer_percentile?, window}` (theo `evidence-pack.v1`); kèm kết quả Gate; kèm tối đa 5 Insight confirmed liên quan. Không
  chứa Label hiện tại, ý kiến operator hay tên người.
- Output JSON schema: `verdict ∈ {scale, hold, cut, refresh_creative, insufficient_evidence}`, `claims[{text_vi,
  evidence_ids[]}]`, `counter_evidence[{text_vi, evidence_ids[]}]` (≥ 1 khi verdict ≠ insufficient_evidence),
  `actions[{action, text_vi, evidence_ids[]}]`.
- Verifier (TS, quy tắc cố định): JSON hợp lệ; mọi `evidence_ids` tồn tại; mọi số xuất hiện trong `text_vi` khớp (sai
  số làm tròn) với một số trong dữ kiện được trích; `verdict=scale` bị cấm khi Label ∈ {learning, underperform} hoặc
  có Gate trượt ngoài G5. Sai → thử lại 1 lần kèm lỗi; vẫn sai → lưu `verifier_result=rejected`, UI hiện "Không đủ căn
  cứ".
- Creative Attributes: input là thumbnail + (nếu có) 3 giây đầu video lấy từ Ad Platform; output theo danh mục enum;
  confidence ≥ 0.9 tự áp dụng, 0.7–0.9 vào hàng chờ duyệt, < 0.7 bỏ.
- Eval set: ≥ 30 Evaluation lịch sử đã biết kết quả, chạy khi đổi model/prompt; lưu điểm theo prompt_version.
- Temperature ≤ 0.2 với Gemini và OpenAI; Claude không nhận temperature mà dùng effort theo purpose
  (ADR 0015). Không có màn hình chat.

## 13. Giao diện người dùng

Theo `.claude/CLAUDE.md` và `.claude/design-knowledge/`. Prototype được duyệt **trước** khi code thật.

- Stack: React + Vite + TypeScript, TanStack Router/Query/Table, Tailwind, shadcn/ui, ECharts, i18next.
- Font Be Vietnam Pro; số dùng tabular figures. Màu từ logo (#2F5EC4, #4D8BF3, #77C3FC, nền #F6F8FC); semantic token
  chốt ở bước `ui-design-system`.
- Tối giản chữ: nhãn ngắn, icon + tooltip, không đoạn giải thích trên màn hình; tên chỉ số tiếng Anh.
- Bố cục tham chiếu: sidebar trái, header lọc (App, OS, Ad Platform, khoảng ngày), hàng KPI, chart, bảng.

Màn hình MVP:

| Màn hình | Nội dung chính |
|---|---|
| Overview | KPI: Spend, Installs, CPI, ROAS D7, Winners, Data Trust; Spend & ROAS theo ngày; phân bổ theo Ad Platform; Label thay đổi gần đây |
| Campaigns | Tabs theo Label; bảng: tên, Ad Platform, OS, Spend, CPI, ROAS D7, Score, 5 Gate (✓/✗), Label |
| Campaign detail | Gate checklist, Score breakdown, Cohort curve D0–D30, Velocity/Acceleration, Creatives con, Recommendation |
| Creatives | Lưới/bảng có thumbnail; lọc theo Attribute; Label; Ad Platform |
| Creative detail | Thumbnail/preview, Attribute (nguồn + confidence, sửa được), Platform Media gộp, Evaluation theo từng Ad Platform |
| Insights | Bảng Lift (kèm CI), Insight proposed/confirmed/retired, duyệt |
| Data Health | Gap, Anomaly Hold, Orphan Campaign, Untracked Ad Account, FX provisional, Enrichment status |
| Settings | Connections, Apps & mapping, Naming Convention, Formula Version, FX, Users, Roles & Permission matrix, Security, Audit, API keys |

Mọi màn hình có loading, empty, error; bảng có sort, lọc, phân trang, sticky header. Desktop-first (1440), dùng được ở
tablet (1024); mobile chỉ cần xem Overview.

## 14. Vận hành & quan sát

- Log JSON có cấu trúc (pino ở TS, tracing ở Rust), không log secret/token.
- Metrics Prometheus: độ trễ ingestion theo tier, số Gap, Anomaly Hold mở, độ trễ Redis Stream, p95 Cost Export, chi phí
  AI/ngày. Dashboard/alert cụ thể **[Builder call]**.
- Health check `/healthz` cho api, workers, data-core.
- Backup Postgres hằng ngày (pg_dump hoặc pgBackRest) lên R2 bucket riêng **[Builder call]**.

## 15. Lỗi & phục hồi

| Tình huống | Xử lý |
|---|---|
| Ad Platform 429/quota | Delay job theo header/quota, không retry dồn |
| Ad Platform 5xx/timeout | Retry ≤ 5, backoff mũ + jitter → DLQ → Gap detector chạy bù |
| Token hết hạn/thu hồi, secret không giải mã được | Đánh dấu credential lỗi, alert `credential_error`, dừng job của Ad Account đó |
| FX lỗi | Provisional FX, tính lại khi có |
| data-core chậm/dừng | Stream giữ message (consumer group, XPENDING claim lại); workers không chờ |
| Adjust trễ | Giá trị Pending, Gate G4 trượt, Label không lên winner |
| Ads Management sập | Alert `enrichment_down`, mọi thứ khác chạy bình thường |
| LLM lỗi | Fallback provider; hết thì UI báo "AI tạm không khả dụng". Mọi key đang bật của một provider lỗi: alert `ai_key_error` |
| Dữ liệu bất thường | Anomaly Hold (FR-ING-08) |

Mọi job idempotent theo (platform, account, date, hour, kind).

## 16. Kiểm thử

- Golden fixtures tại `Backend/contracts/fixtures/` (≥ các ca: Meta VND giao ngày 23:45, Google cost_micros, Adjust
  NULL vs 0, iOS SKAN trễ 48h, view-through > link clicks, revision Spend ngày T-5, Peer Group < 5, fatigued 3 ngày).
- Rust: `cargo test` unit + golden + integration với Postgres thật (testcontainers).
- TS: Jest + supertest; test kiến trúc (mọi route có Permission, App Scope áp ở repository).
- Contract: schema TS ↔ Rust và openapi ↔ client Frontend không lệch.
- Frontend: Vitest + Testing Library; Playwright cho login, Overview, Campaign detail, duyệt Insight.
- AI: verifier unit test đầy đủ; eval set chạy thủ công/CI theo lịch.
- CI: GitHub Actions — lint, typecheck, test TS, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, kiểm tra
  file sinh.

## 17. Quy chuẩn repo

- Prettier: printWidth 120, nháy kép, chấm phẩy, trailing comma all. rustfmt `max_width = 120`.
- ESLint: `max-lines: 1000` (không tính dòng trống/comment), `max-len: 120`, chặn JSDoc `/** */` (cho phép khi có
  `eslint-disable-next-line` kèm lý do), không `any`, không non-null assertion, import order.
- TS strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- Conventional Commits; commitlint + husky; hook `commit-msg` từ chối `Co-Authored-By`, `Generated with`, tên công cụ/model
  AI; không thêm trailer nào.
- `.gitignore`: `.env*` (trừ `.env.example`), `*.cert.json`, `*.token.json`, `*.pem`, `*.key`,
  `.claude/settings.local.json`, `node_modules`, `dist`, `target/`, `coverage`, `*.dump`, `*.sql.gz`, `.DS_Store`,
  `playwright-report`, `test-results`.
- Thư mục `.claude/skills` và `.claude/design-knowledge` được commit.

## 18. Cần xác minh khi làm task

1. Google Ads có cần header `developer-token` không.
2. Endpoint tỷ giá Vietcombank (tỷ giá bán) còn dùng được, định dạng, điều khoản.
3. Adjust có trả số liệu cấp creative (`creative_id_network`) khớp được với Ad/Platform Media không; có retention theo
   Cohort không.
4. Cách lấy click-through vs view-through install cho Google và TikTok.
5. Thumbnail/media ID: Google App campaign (`ad_group_ad_asset_view`), TikTok.
6. Meta async insights cấp ad theo giờ: giới hạn số dòng, thời gian chạy ở quy mô ~4,500 Campaign.
7. Ads Management cần thêm endpoint `GET /internal/v1/creatives` (task riêng cho repo đó).

## 19. Để lại cho người thực hiện

- Tên cột chi tiết, kiểu dữ liệu chính xác ngoài các cột tiền (NUMERIC) và thời gian.
- Thư viện cụ thể trong phạm vi stack đã chọn (ví dụ Kysely cho query TS, sqlx cho Rust — đề xuất, có thể đổi).
- Tham số retry/backoff, kích thước batch COPY, số worker.
- Bố cục chi tiết từng màn hình (chốt ở prototype).
