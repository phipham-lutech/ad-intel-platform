# Phân tích video Creative và kết nối Claude qua gateway

Ngày nghiên cứu: 2026-12-18. Chỉ dùng nguồn gốc: source code của ba repo (`ad-intel-platform`, `ads-management`,
`meta-ads-management`, đọc ở trạng thái commit mới nhất trên máy) và tài liệu chính thức của Anthropic, Google, Meta.
Trích dẫn code ghi dạng `repo:đường/dẫn:dòng`, trong đó `AI` = `ad-intel-platform`, `AM` = `ads-management`,
`MAM` = `meta-ads-management`. Tài liệu ngoài ghi mã `[C..]`, `[G..]`, `[M..]`, liệt kê ở mục "Nguồn". Điều gì không
tìm được nguồn gốc thì ghi **UNVERIFIED** và gom ở mục "Chưa xác minh". Không có giá trị secret nào trong tài liệu
này; chỉ nêu tên biến.

## Tóm tắt

### Kết luận chính

1. **"ads-meta-management" là hai repo, mỗi repo có một nửa thứ người dùng mô tả.**
   - `meta-ads-management` có phần **giảm chất lượng video** trước khi phân tích (bản nhẹ cạnh ngắn 480 px, H.264
     crf 28, tiếng AAC mono 64 kbps) rồi gửi **nguyên video** cho Gemini, nhưng **không có API** cho hệ thống khác
     gọi; dữ liệu chỉ ra ngoài qua CDC PostgreSQL (§A1.2).
   - `ads-management` (bản đa nền tảng, tách từ cùng codebase, `package.json` cùng tên `meta-ads-manager`) có **API
     nội bộ** `GET /internal/v1/creatives` trả kết quả phân tích, nhưng **chưa port bản nhẹ**: vẫn gửi file gốc
     (§A1.1).
2. **Không có endpoint tra theo `video_id`.** API của `ads-management` là **feed đồng bộ tăng dần**
   (`updated_since`, `cursor`, `limit` ≤ 500), khoá theo `asset_id` nội bộ (uuid) và `sha256` của file. `video_id`
   của Meta nằm trong `platform_refs[].external_ref`, `ad_id` trong `ad_refs[]` (`AM:Backend/src/modules/creative/api/internal/enrichment-creatives.query.ts:36-40`,
   `AM:…/enrichment-creatives.response.ts:44-67`). ad-intel đã có sẵn client, bảng staging và bước apply cho đúng
   feed này, khớp theo `platform_media.external_ref` (= `video_id` Meta). Nhưng **cả hai worker chưa được nối** vào
   workers: `startEnrichmentSyncWorker` không có nơi gọi, `createEnrichmentApplyHandler` cũng vậy. Vì vậy
   `ADS_MANAGEMENT_ENABLED=true` vẫn không chạy (§A2).
3. **Phân tích của Ads Management được làm cho việc viết copy, không khớp catalog Attribute của ad-intel.** Kết quả
   chỉ có `summary` (tiếng Việt), `visualStyle[]`, `detectedHooks[]` dạng chữ tự do, `language`, `hasText` và **một**
   `confidence` do model tự chấm cho cả lượt. Không có `pace_bucket`, `cta`, `hook_seconds`, `audience`, `proof`,
   `character`. Bước apply chỉ nhận giá trị **khớp đúng** một giá trị catalog
   (`AI:Backend/packages/shared/src/naming/parse.ts:19-36`), nên câu như "Câu hỏi tương tác gây tò mò ở đầu video"
   gần như không bao giờ thành Attribute (§A1.3, §A2.3).
4. **Hướng "Nguồn 1 rồi Nguồn 2" đúng về nguyên tắc nhưng phải sửa ba điểm:** (a) Nguồn 1 là feed đồng bộ, không
   phải tra cứu khi cần; (b) dùng phân tích của Nguồn 1 làm **bằng chứng dạng chữ** đưa vào prompt Attribute của
   ad-intel, không ánh xạ thẳng thành Attribute; (c) Nguồn 2 chỉ phủ được Creative mà ad-intel **lấy được file
   video**. Với Meta, việc này cần gọi `GET /{video_id}?fields=source` [M1]; quyền đọc và hạn của URL với video
   quảng cáo là **UNVERIFIED**, phải spike trước (§A4).
5. **Gemini đọc video gốc, Claude thì không.** Gemini nhận video (inline < 20 MB hoặc File API), mặc định lấy 1
   khung hình/giây, **có cả tiếng**, khoảng 100 token mỗi giây ở độ phân giải mặc định [G1]. Claude chỉ nhận chữ và
   ảnh [C5]. Muốn dùng Claude phải tự cắt khung hình thành ảnh, và mất phần tiếng nếu không kèm transcript. Với
   video quảng cáo 30 giây, Gemini rẻ hơn Claude từ một bậc độ lớn trở lên (§B3.3).
6. **Thêm provider `anthropic` vào `llm-gateway` không khó, nhưng vướng ba chỗ:**
   - API version `2026-10-21` **cấm `temperature`** (trả 400) [C4], trong khi config của gateway bắt buộc
     `temperature ≤ 0.2` (`AI:Backend/packages/llm-gateway/src/config.ts:9,22`) và spec MVP cũng ghi vậy
     (`docs/specs/2026-12-13-adintel-mvp-design.md:625`).
   - `effort` là `output_config.effort` (`low`…`max`, mặc định khác nhau theo model) [C2], gateway hiện chưa có
     trường này.
   - Khoá LLM hiện đọc từ env ở **cả** API lẫn workers. Bảng `credentials` mã hoá AES-256-GCM đã có sẵn, dùng lại
     được để cấu hình từ UI (§B1).

### Khuyến nghị ngắn

Xem mục "Khuyến nghị" cuối file. Tóm gọn:

1. Nối `enrichment-sync` + `enrichment-apply`.
2. Đưa `analysis` của Ads Management vào prompt Attribute dưới dạng bằng chứng.
3. Thêm bước phân tích video của chính ad-intel bằng Gemini (bản nhẹ 480p, có tiếng) cho Creative có Spend vượt
   ngưỡng.
4. Thêm provider `anthropic` (Bearer + custom headers + effort, bỏ temperature) cấu hình từ Settings, dùng trước hết
   cho các purpose chữ. Claude chỉ là fallback của video, chạy trên khung hình.

## A. Nguồn phân tích video

### A1. Hai repo ứng viên

#### A1.1 `ads-management` (remote `phipham-lutech/ads-management`)

**Endpoint**

| Mục | Giá trị | Nguồn |
|---|---|---|
| Đường dẫn | `GET /internal/v1/creatives?updated_since=&cursor=&limit=` | `AM:Backend/src/modules/creative/api/internal/enrichment-creatives.controller.ts:11-30` |
| Tham số | `updated_since` RFC 3339 có múi giờ; `cursor` ≤ 512 ký tự; `limit` 1–500, mặc định 100 | `AM:…/enrichment-creatives.query.ts:5-6,36-40` |
| Thứ tự trang | `(updated_at, asset_id)`; `updated_at` hiệu lực = lớn nhất của asset, ref nền tảng, lô, đích | `AM:…/enrichment-creatives.query.ts:44-48`, `AM:Backend/src/modules/creative/infrastructure/persistence/creative-enrichment.repository.ts:61,87-95` |
| Xác thực | Header `x-api-key` so sha256 bằng `timingSafeEqual`; khoá rỗng ⇒ 503; mỗi khoá gắn **một** tổ chức (`INTERNAL_API_ORGANIZATION_ID`) | `AM:…/internal-api-key.guard.ts:9,26-39`, `AM:Backend/src/platform/config/env.schema.ts:359-360` |
| Tra theo `video_id`/`ad_id` | **Không có.** Chỉ feed theo thời gian | như trên |

**Hình dạng phản hồi** (`schema_version: 1`) (`AM:…/enrichment-creatives.response.ts:6-73`)

- `asset_id`, `sha256`, `original_name`, `mime_type`, `updated_at`.
- `naming`: `app_code`, `project`, `concept`, `execution`, `hook`, `naming_type`, `market`, `language`, `date_raw`,
  `naming_ratio`, `seq`.
- `media`: `width`, `height`, `aspect_ratio`, `orientation`, `duration_ms`.
- `analysis`: `summary` (≤ 2000 ký tự), `visual_style[]` và `detected_hooks[]` (mỗi mảng ≤ 20 phần tử, mỗi phần tử
  ≤ 128 ký tự), `language`, `has_text`, `confidence` 0–1. Giá trị là `null` khi asset chưa phân tích
  (`AM:…/creative-enrichment.mapper.ts:32-34,101-116`).
- `platform_refs[]`: `{platform: META|GOOGLE_ADS|TIKTOK, ad_account_external_id, external_ref}`. Với Meta,
  `external_ref` là `video_id` hoặc `image_hash`. Account Meta luôn có tiền tố `act_`
  (`AM:…/creative-enrichment.mapper.ts:122-147`).
- `ad_refs[]`: `{platform, ad_account_external_id, external_ad_id}` của ad đã lên thật
  (`AM:…/creative-enrichment.mapper.ts:149-164`).

**Phân tích được tính lúc nào và bằng gì**

- Phân tích chạy **khi lô được tải lên** (bước `analyze` của pipeline đăng ad), không chạy khi API được gọi. Kết quả
  lưu ở cột jsonb `creative_assets.analysis`; feed chỉ đọc lại cột này.
- File phân tích là **file tạm do người dùng tải lên**, đọc nguyên file vào RAM rồi gửi base64 qua `inline_data`
  (`AM:Backend/src/modules/creative/application/creative-analyze.service.ts:266-278`). Repo này **chưa có bản nhẹ**:
  không có `infrastructure/media/analysis-proxy.ts` và git log không có commit nào về nó.
- Model `GEMINI_MODEL`, mặc định `gemini-2.5-flash`, endpoint `v1` (`AM:Backend/src/platform/config/env.schema.ts:14,429-461`).
  Trần mỗi lượt là `GEMINI_ANALYZE_TIMEOUT_MS` = 240 s; tối đa 5 lần thử, tổng 30 phút
  (`AM:…/env.schema.ts:468-481`).

#### A1.2 `meta-ads-management` (remote `phipham-lutech/meta-ads-management`)

**Không có endpoint nội bộ:** không có controller `internal/*`, không có `INTERNAL_API_KEY`. Repo chỉ có các controller
cho UI (`MAM:Backend/src/modules/creative/api/`). Dữ liệu phân tích ra ngoài bằng **CDC PostgreSQL** (publication
`lutech_creative_cdc`) theo data contract
(`MAM:docs/superpowers/specs/2026-11-18-creative-media-data-contract-team-data.md:294-311`). Theo contract đó:

- Một bản ghi tương ứng một ad Meta, gốc ở `meta_published_ads`. Id media trên Meta nằm ở
  `creative_assets.meta_asset_ref` (video: `video_id`, ảnh: `image_hash`) (`…team-data.md:13,26`).
- Phân tích là **của nhóm**: mỗi `(batch_id, logical_ad_key)` chỉ phân tích một file (file đầu tiên theo tên), các ad
  khác trong nhóm dùng chung kết quả (`…team-data.md:102,283-284`).
- 15 ad không có id media; ad "nội dung động" không nối được về một file (`…team-data.md:290-291`).

**Bản nhẹ để phân tích** (spec `MAM:docs/superpowers/specs/2026-12-15-analyze-video-proxy-design.md`; code
`MAM:Backend/src/modules/creative/infrastructure/media/analysis-proxy.ts`)

| Tham số | Giá trị | Nguồn |
|---|---|---|
| Thu nhỏ | Cạnh ngắn về 480 px, không phóng to, giữ tỉ lệ, cạnh chẵn | `analysis-proxy.ts:73-78` |
| Mã hoá hình | `libx264 -preset veryfast -crf 28 -pix_fmt yuv420p`, `-movflags +faststart` | `analysis-proxy.ts:93,98` |
| Tiếng | **Giữ lại**: `aac 64k`, mono | `analysis-proxy.ts:94-95` |
| fps | Giữ nguyên fps gốc, không lấy mẫu khung hình (Gemini tự lấy mẫu) | `analysis-proxy.ts:84-100` |
| Bỏ | phụ đề, luồng dữ liệu (`-sn -dn`) | `analysis-proxy.ts:89-90` |
| CPU | `nice -n 10`, `-threads 2` | `analysis-proxy.ts:48-53,97` |
| Trần thời gian | 25 s, quá trần thì lùi về gửi file gốc | `analysis-proxy.ts:61` |
| Vòng đời | Ghi vào thư mục tạm, xoá trong `finally`, dọn thư mục sót > 10 phút lúc khởi động. **Không lưu** lên storage | `analysis-proxy.ts:65-71,150-177,211-224` |
| Van tắt | `CREATIVE_ANALYZE_PROXY_ENABLED` (mặc định `true`) | `MAM:Backend/src/platform/config/env.schema.ts:443-446` |

**Số đo của chính repo** (15/12/2026, qua gateway `ai-gateway.lutech.vn`) (`…proxy-design.md:11-26`):

- Video 40 MB / 48 s: gửi bản gốc thì body 53,6 MB, mất 69 s hoặc hết giờ ở 300 s. Bản 480p crf 28 còn 4,4 MB,
  chuyển mã 2,4 s, Gemini trả lời trong 10,8 s.
- Body 111 MB bị gateway trả 413. Bản 480p cho **cùng số token đầu vào** với bản gốc (1.727 so với 1.728) và JSON kết
  quả tương đương.
- Hướng Gemini Files API đã cân nhắc và bỏ (`…proxy-design.md:46-52`).

**Gọi model**

- `GeminiClient.analyzeMediaOnce` gửi `{text: prompt}` cùng `inline_data` (video/mp4), `temperature 0.2`,
  `responseMimeType: application/json`, key đặt trong header `x-goog-api-key`
  (`MAM:Backend/src/modules/creative/infrastructure/ai/gemini.client.ts:69,98-103,162-179,199-204,383-394`).
- Model `gemini-2.5-flash`, trần 240 s (`MAM:…/env.schema.ts:397,436`).
- Kết quả cache theo `(sha256, PROMPT_VERSION, model)`, single-flight theo cùng khoá
  (`MAM:Backend/src/modules/creative/application/creative-analyze.service.ts:101-104,262-276`).
- Trần upload video là 100 MB (`MAM:…/env.schema.ts:187`).

#### A1.3 Prompt và đầu ra (giống nhau ở cả hai repo)

Prompt `MEDIA_ANALYSIS_PROMPT` (`PROMPT_VERSION = "v1"`) chỉ hỏi sáu trường. Model được dặn "Không suy đoán thông tin
không nhìn thấy được. Không chắc thì hạ confidence xuống"
(`MAM:Backend/src/modules/creative/config/creative.config.ts:16,48-61`). Schema domain là `MediaAnalysis`
(`MAM:Backend/src/modules/creative/domain/media-analysis.ts:21-38`). Ngưỡng tin cậy được định nghĩa: 0,9 tự dùng,
0,7 thì cần xem lại (`media-analysis.ts:9-19`). `confidence` là **một số cho cả lượt** do model tự chấm. Data contract
nói rõ: "Phân tích chỉ mô tả thứ nhìn thấy trong media, không đánh giá hiệu quả quảng cáo" (`…team-data.md:47`).

Hệ quả cho ad-intel: phân tích này phục vụ bước sinh copy, không phục vụ 11 Attribute
(`AI:Backend/packages/shared/src/naming/attributes.ts:1-13`). Các trường `hook_seconds`, `pace_bucket`, `cta`,
`audience`, `proof`, `character` không có tương ứng.

### A2. ad-intel đang tích hợp gì với Ads Management

#### A2.1 Phía API (UI Settings → Connections)

- Provider `ads_management`, kind `api_key`, secret `{base_url, api_key}`
  (`AI:Backend/apps/api/src/modules/connections/connections.schemas.ts:6,25`).
- Form ở Frontend nằm tại `AI:Frontend/src/features/settings/connections/credentialSpecs.ts:53-60`.
- Connector kiểm tra bằng `GET {base}/internal/v1/creatives?limit=1` với header `X-API-Key`
  (`AI:…/credentials/connectors/ads-management.connector.ts:25-52`).
- Secret lưu mã hoá ở `credentials.secret_enc` (AES-256-GCM, `AI:Backend/packages/platform-clients/src/crypto/secret-cipher.ts:5`).
  Trigger cho phép `platform_code` là `adjust` và `ads_management`
  (`AI:Backend/db/migrations/20261214110002_con_002_allow_adjust_and_ads_management_credentials.sql:4-14`).

#### A2.2 Phía workers

- Client `AdsManagementClient` gọi `GET /internal/v1/creatives` với header `X-Api-Key`, kiểm theo contract
  `enrichment-creatives.v1` (`AI:Backend/apps/workers/src/pullers/ads-management/client.ts:33,51-97`).
- **Cấu hình đọc từ env**, không đọc bảng `credentials`: `ADS_MANAGEMENT_ENABLED`, `ADS_MANAGEMENT_URL`,
  `ADS_MANAGEMENT_API_KEY` (`AI:…/pullers/ads-management/config.ts:12-49`). Credential nhập ở UI vì thế không được
  worker dùng.
- Queue `enrichment-sync` có lịch 15 phút (`AI:Backend/apps/workers/src/runtime/queue-registry.ts:47`).
  `startEnrichmentSyncWorker` được định nghĩa (`AI:…/pullers/ads-management/handler.ts:79-83`) nhưng **không có nơi
  gọi**: grep toàn `apps/` và `packages/` chỉ ra chính dòng định nghĩa. `ingestion-host.ts` chỉ khởi động Adjust, FX
  và `ai-attributes` (`AI:Backend/apps/workers/src/ingestion-host.ts:160-188`).
- `enrichment-apply` có handler `createEnrichmentApplyHandler` (`AI:Backend/apps/workers/src/enrichment-apply/index.ts:33-37`)
  và cũng không được đăng ký vào queue nào.
- Watch report F1 quy việc `enrichment-sync` không có worker cho `ADS_MANAGEMENT_ENABLED=false`
  (`docs/backlog/reports/2026-12-18-pipeline-watch-report.md:38-41`). Nguyên nhân sâu hơn là **chưa nối code**. Spec
  Creative Attribute Intelligence ghi đúng điều này: "Enrichment Ads Management chưa nối (DEF-CRE003-01)", để "Sau
  (ngoài đợt này)" (`docs/specs/2026-12-17-creative-attribute-intelligence.md:23,41`).

#### A2.3 `enrichment-apply` ánh xạ gì

- Khớp `platform_refs` với `platform_media` theo `(platform_code, ad_account.external_id, external_ref)`, và
  `ad_refs` với `ads.external_id` (`AI:Backend/apps/workers/src/enrichment-apply/pg-apply-store.ts:30-43`). Sau đó gắn
  `creative_links` source `enrichment` (`pg-apply-store.ts:154-164`).
- Attribute (`AI:Backend/apps/workers/src/enrichment-apply/attributes.ts:45-73`) được lấy như sau:
  - `aspect_ratio` đo từ file: confidence 1.
  - `naming_ratio`, `concept`, `hook` từ tên file: confidence 0,95.
  - `hook_type` lấy từ `detected_hooks[]`, `opening_visual` lấy từ `visual_style[]`, confidence là `analysis.confidence`.
    Giá trị chỉ được nhận khi chuỗi **khớp đúng** một giá trị catalog
    (`AI:Backend/packages/shared/src/naming/parse.ts:30-35`). Mà mẫu thật của contract là câu tiếng Việt tự do
    (`…team-data.md:164-173`), nên kỳ vọng tỉ lệ khớp gần 0. Đây là suy luận, cần đo trên dữ liệu thật.

#### A2.4 Spec nói gì

- MVP: FR-CON-06 kết nối Ads Management làm Enrichment Source; FR-ING-09 kéo `GET /internal/v1/creatives?updated_since=`
  15 phút một lần; FR-CRE-01 ưu tiên ánh xạ Ads Management, rồi đến pHash, rồi gộp tay; FR-CRE-02 thứ tự nguồn
  Attribute `manual > enrichment > naming > ai` (`docs/specs/2026-12-13-adintel-mvp-design.md:112,131-132,146-149`).
- MVP §12: "Creative Attributes: input là thumbnail + (nếu có) 3 giây đầu video lấy từ Ad Platform"; "Temperature
  ≤ 0.2" (`…mvp-design.md:622-625`).
- Spec CAI ghi hiện trạng: "AI chỉ nhận 1 thumbnail 480×480, không tên, không video (DEF-AI005-01)". Đợt `attrs-v2`
  thêm tên và kind; "3 giây đầu video" để sau (`docs/specs/2026-12-17-creative-attribute-intelligence.md:18,30-41`).

### A3. ad-intel có lưu `video_id` không

Có.

- `platform_media(platform_code, ad_account_id, external_ref, kind[video|image|playable], thumbnail_url, phash,
  creative_id)`, unique theo `(platform_code, ad_account_id, external_ref)`
  (`AI:Backend/db/migrations/20261213000120_create_creatives_and_platform_media.sql:8-19`).
- Với Meta, `external_ref` lấy theo thứ tự `creative.video_id`, rồi `object_story_spec.video_data.video_id`, rồi
  `image_hash`, rồi `playable_asset_id` (`AI:Backend/crates/data-core/src/normalizers/meta/structure.rs:151-175`).
  Field kéo về là `creative.thumbnail_width(480).thumbnail_height(480){id,video_id,image_hash,thumbnail_url}`
  (`AI:Backend/apps/workers/src/pullers/meta/fields.ts:79`).
- TikTok dùng `video_id` (`…/normalizers/tiktok/structure.rs:77-80`), Google dùng `asset.id`
  (`…/normalizers/google/structure.rs:121`).

Map sang id mà Ads Management dùng: khớp `platform_media.external_ref` = `platform_refs[].external_ref` (cùng account,
tiền tố `act_` được bỏ hoặc thêm đúng chỗ), hoặc `ads.external_id` = `ad_refs[].external_ad_id`. Code đã làm đúng
việc này ở §A2.3.

Lỗ hổng: Creative dạng `asset_feed_spec` (Dynamic Creative / nhiều video) không có `creative.video_id`, nên ad-intel
ghi nhận nhiều nhất một media mỗi ad, hoặc không có media nào. Meta mô tả `asset_feed_spec` là "an asset feed with
multiple images, text and other assets" [M2]. Data contract của MAM cũng xác nhận ad "nội dung động" không nối được
về một file (`…team-data.md:290-291`).

### A4. Đánh giá đề xuất "Nguồn 1 rồi Nguồn 2"

**Điểm đúng**

- Một thumbnail 480×480 không chứa hook, nhịp, CTA cuối video hay lời thoại. Spec CAI đã ghi đây là nguyên nhân
  `pace`, CTA, `audience`, `proof` bị bỏ hoặc có confidence < 0,7 (`docs/specs/2026-12-17-creative-attribute-intelligence.md:18`).
- Dùng lại kết quả đã trả tiền ở Ads Management là hợp lý (cùng model `gemini-2.5-flash`, đã cache theo `sha256`).

**Rủi ro và giới hạn**

| # | Rủi ro | Chi tiết | Nguồn |
|---|---|---|---|
| R1 | Phủ không đủ | Ads Management chỉ có phân tích cho file **đi qua pipeline đăng của nó**. Ad do agency, team khác, Google App campaign hay TikTok tạo tay sẽ không có. Phân tích tính theo nhóm, một file đại diện | `…team-data.md:283-284`; tỉ lệ phủ theo Spend: UNVERIFIED |
| R2 | Không tra cứu khi cần được | Chỉ có feed. Muốn "hỏi theo `video_id`" thì phải đồng bộ trước rồi tra cục bộ (đúng thiết kế FR-ING-09) | §A1.1 |
| R3 | Lệch ngữ nghĩa | Chữ tự do tiếng Việt, một `confidence` cho cả lượt, không có `hook_seconds`/`pace`/`cta`… Không ánh xạ thẳng thành Attribute được | §A1.3, §A2.3 |
| R4 | Nhầm nguồn | Bản nhẹ 480p ở MAM, API ở AM. Nếu prod đang chạy MAM thì không có API để gọi; nếu chạy AM thì video ≥ ~75 MB hỏng 413 qua gateway | `…proxy-design.md:17-18` |
| R5 | Cũ | Phân tích gắn với `PROMPT_VERSION` của repo kia; đổi prompt bên đó thì feed đổi `updated_at` (cột `analysis` đổi). ad-intel không quyết định được prompt | `AM:…/creative-enrichment.repository.ts:61,95` |
| R6 | Ràng buộc liên hệ thống | Contract `enrichment-creatives.v1` đã cố định ở `@adintel/contracts`; vỡ contract thì client báo `INVALID_RESPONSE` và alert | `AI:…/pullers/ads-management/client.ts:1,19-20` |
| R7 | Nhân đôi logic | Nguồn 2 lặp lại ffmpeg + prompt + retry của MAM. Chấp nhận được nếu giữ nhỏ (một lệnh ffmpeg cố định, MAM cũng tránh `fluent-ffmpeg`) | `…proxy-design.md:85-86` |
| R8 | Lấy được file video | Meta `source` là "A URL to the raw, playable video file" [M1]. Tài liệu Video node chỉ nói về Page/User token; quyền đọc `source` của ad video bằng system user token có `ads_read` và hạn sống của URL là **UNVERIFIED** | [M1] |
| R9 | Google, TikTok | Google App campaign dùng video YouTube (`asset.id`); tải file từ YouTube có vấn đề điều khoản. Gemini nhận URL YouTube công khai [G1]. Cách lấy file TikTok: UNVERIFIED | [G1] |
| R10 | Chi phí và tải | Chuyển mã khoảng 2,5–3,5 s CPU mỗi video 48 s 1080p; image thêm ffmpeg khoảng 116 MB. Token Gemini mỗi video rất rẻ (§B3.3). Chi phí chính là băng thông tải gốc (30–100 MB mỗi video) | `…proxy-design.md:22-26,99-101` |
| R11 | Lưu trữ | MAM **không lưu** bản nhẹ, tạo lại mỗi lần thử. Lưu vào R2/Floci chỉ có lợi nếu phân tích lại nhiều lần với prompt mới. Phân tích lại theo `prompt_version` là có thật (A3 của spec CAI), nhưng có thể tải lại gốc | `analysis-proxy.ts:67-71`; `docs/specs/2026-12-17-creative-attribute-intelligence.md:35-36` |

**Kết luận đánh giá:** đi theo hướng này được, với các sửa đổi sau:

- **Nguồn 1** = feed đồng bộ (đã có client), dùng `analysis.summary/hooks/style` làm **ngữ cảnh** cho prompt
  Attribute của ad-intel, và dùng `naming`/`media` như hiện tại.
- **Nguồn 2** = ad-intel tự phân tích video, nhưng **chỉ cho Creative ứng viên** theo luật FR-AI-03 (Spend ≥ ngưỡng,
  mặc định $200) (`docs/specs/2026-12-13-adintel-mvp-design.md:159`;
  `AI:Backend/apps/workers/src/jobs/ai-attributes/pg-ai-attribute-store.ts:54`) và trong ngân sách `ai_budgets`.
- **Thứ tự** không phải "1 rồi mới 2". Cả hai cùng đi vào **một** lượt gọi Attribute: có video thì gửi video (bản
  nhẹ) kèm summary của Nguồn 1 nếu có; không lấy được video thì gửi thumbnail kèm summary Nguồn 1; không có gì thì
  dùng thumbnail như hiện nay. Làm vậy giữ được một prompt, một `prompt_version` và một nơi ghi `creative_ai_analyses`.

**Các phương án khác đã cân nhắc**

| Phương án | Được | Mất |
|---|---|---|
| A. Như đề xuất gốc: lấy thẳng `analysis` làm Attribute | Không tốn token | Gần như không ra Attribute (R3), phủ thấp (R1) |
| B. **Khuyến nghị**: feed làm ngữ cảnh + video Gemini của chính ad-intel | Phủ mọi Creative có video lấy được, đủ 11 Attribute, có tiếng | Thêm ffmpeg, cần spike quyền tải video Meta |
| C. Nhờ AM thêm endpoint "phân tích theo `video_id`" | Logic ở một chỗ | AM không có file với ad không do nó đăng; ràng buộc chặt giữa hai hệ; prompt AM không hỏi Attribute |
| D. Tách thư viện phân tích video dùng chung | Không lặp code | Ba repo khác stack phát hành; chi phí phối hợp lớn hơn một lệnh ffmpeg |
| E. Chỉ cắt khung hình gửi Claude | Một provider | Mất tiếng, tốn token gấp nhiều lần (§B3.3) |

## B. Claude qua gateway của người dùng

### B1. `llm-gateway` hiện tại

- Purpose: `EVALUATION_EXPLAIN`, `INSIGHT_DRAFT`, `CREATIVE_ATTRIBUTES`. Provider: `gemini`, `openai`
  (`AI:Backend/packages/llm-gateway/src/types.ts:1-5`).
- Input gồm `system`, `user`, `images[{mimeType, dataBase64}]`. **Không có kiểu video** (`types.ts:19-28`).
- `LlmGatewayConfig`: mỗi purpose có `{provider, model, fallback?, temperature (0–0.2), maxTokens, promptVersion}`, và
  `pricing["provider:model"]` tính bằng micro-USD. Thiếu giá ⇒ lỗi config (`AI:…/llm-gateway/src/config.ts:9-37,56-85`).
- Ngân sách: trước mỗi lần thử, gateway đọc `ai_budgets.daily_usd_limit` theo purpose. Chưa cấu hình ⇒ không được
  tiêu (`AI:…/llm-gateway/src/gateway.ts:102-110`; `AI:…/llm-gateway/src/sql-store.ts:53-59`). Mỗi lần thử ghi một
  dòng `ai_runs`. Cột `provider` chỉ có `CHECK (provider <> '')`, nên **không cần migration** để thêm `anthropic`
  (`AI:Backend/db/migrations/20261213000370_create_ai_and_insights.sql:4-6,61-62`).
- Adapter được dựng trong `createLlmGateway` từ `apiKeys.{gemini, openai}` (`gateway.ts:204-221`). Gemini adapter gọi
  `v1beta …:generateContent`, ảnh đi `inlineData`, có `responseJsonSchema`, key ở header `x-goog-api-key`
  (`AI:…/llm-gateway/src/adapters/gemini.ts:8,49-71`).
- Nạp khoá **từ env ở cả hai nơi**:
  - Workers: `GEMINI_API_KEY`, `OPENAI_API_KEY`, `LLM_GATEWAY_CONFIG_JSON`
    (`AI:Backend/apps/workers/src/jobs/ai-attributes/config.ts:8-18`; `…/jobs/ai-attributes/llm.ts:48-67`).
  - API: `AI:Backend/apps/api/src/env.ts:15-18`; `AI:Backend/apps/api/src/modules/ai/recommendations/recommendation-llm.ts:27-38,105-114`.
  - Model mặc định `gemini-2.5-flash`, fallback `gpt-4.1-mini`; giá mặc định Gemini 0,30/2,50 USD mỗi 1M token,
    OpenAI 0,40/1,60 (`AI:Backend/apps/workers/src/jobs/ai-insights/llm.ts:24-33`).
  - Đổi model hay giá phải sửa `LLM_GATEWAY_CONFIG_JSON` (JSON cả cấu hình) rồi khởi động lại.
- Thumbnail: tải tối đa 4 MB, chỉ nhận jpeg/png/webp/gif, chặn IP nội bộ
  (`AI:Backend/apps/workers/src/jobs/ai-attributes/thumbnail.ts:6-10,35-76`). Prompt `attrs-v2` ghi rõ "You receive
  one still thumbnail" (`…/jobs/ai-attributes/prompt.ts:9,33-46`).

**Dùng lại `credentials` để cấu hình từ UI:** khả thi, theo đúng mẫu Adjust.

- API mã hoá secret (`SECRET_SHAPES` + connector `validate`) (`AI:…/connections/connections.schemas.ts:15-26`).
- Frontend khai field trong `PROVIDER_SPECS` (`credentialSpecs.ts:23-61`). Field hỗ trợ sẵn `multiline`, `optional`,
  `plain`, `mono`, đủ cho cả `custom_headers`.
- Workers đọc bản ghi `active` mới nhất rồi giải mã bằng `CREDENTIAL_ENCRYPTION_KEY`
  (`AI:Backend/apps/workers/src/pullers/adjust/pg-credential-store.ts:11-16,28-49`; `AI:Backend/apps/workers/src/ingestion-host.ts:119-125`).
- Cần thêm `anthropic` (và nên thêm cả `gemini`, `openai`) vào trigger `credentials_check_platform_code`, cùng cách
  `con_002` đã làm.

### B2. Sự thật về Anthropic Messages API và Gemini video

**Anthropic**

| Mục | Sự thật | Nguồn |
|---|---|---|
| Endpoint | `POST https://api.anthropic.com/v1/messages`. Gateway đổi gốc URL; Claude Code đọc gốc từ `ANTHROPIC_BASE_URL` | [C1], [C7] |
| Xác thực | `Authorization: Bearer <token>` (access token hoặc Developer API key), hoặc `x-api-key` (legacy, chỉ API key). Bắt buộc `anthropic-version` (ví dụ `2026-10-21`) và `content-type: application/json` | [C1] |
| `ANTHROPIC_AUTH_TOKEN` | Claude Code: "Custom value for the `Authorization` header (the value you set here will be prefixed with `Bearer `)" | [C7] |
| `ANTHROPIC_CUSTOM_HEADERS` | Claude Code: "`Name: Value` format, newline-separated for multiple headers". Mẫu `X-Lutech-User: <giá trị>` đúng định dạng này | [C7] |
| Giới hạn request | 128 MB với Messages trên API first-party; gateway có thể thấp hơn (UNVERIFIED) | [C1] |
| `temperature` | Từ version `2026-10-21`: "The `temperature`, `top_p`, and `top_k` request parameters are removed. A request that sends any of them returns a 400 error on every model." | [C4] |
| Effort | `output_config.effort` ∈ `low`/`medium`/`high`/`xhigh`/`max`. Mặc định `high`, riêng Claude Opus 5.5 và Haiku 5.5 mặc định `medium`. Effort tác động lên mọi token (cả thinking) | [C2] |
| Thinking | Model hiện hành dùng adaptive thinking. Opus 5.5 "always on", không tắt được; `budget_tokens` không được nhận trên model mới. Effort là núm chính | [C2], [C5] |
| JSON có schema | `output_config.format = {type: "json_schema", schema}`. Cần `additionalProperties: false`; `minimum`/`maximum`/`minLength`/`maxLength` không được API ép | [C6] |
| Model (12/2026) | `claude-fable-5-2` $8/$40, `claude-opus-5-5` $4/$20, `claude-sonnet-5-5` $2/$10, `claude-haiku-5-5` từ $0.10/$0.50 (mỗi 1M token vào/ra) | [C5] |
| Ảnh | Tối đa 600 ảnh mỗi request; mỗi ảnh ≤ 8000×8000 px, ≤ 10 MB; quá 20 ảnh thì mỗi ảnh ≤ 3000 px. Claude 4.7 trở lên: cạnh dài tối đa 2576 px, ≤ 4784 token mỗi ảnh. Ví dụ 1920×1080 = 2691 token | [C3] |
| Video | Không nhận video: "All current models support text and image input, text output" | [C5] |

**Gemini video** [G1]

- Truyền video bằng File API (khuyến nghị khi request > 20 MB) hoặc inline cho video ngắn (khoảng < 20 MB tổng
  request). Định dạng mp4, mov, webm…
- Mặc định lấy mẫu **1 khung hình/giây**. Mỗi khung 66 token (`media_resolution` thấp) hoặc 258 token. Tiếng 32
  token/giây. Tổng khoảng **100 token/giây** ở độ phân giải mặc định (thấp), khoảng 300 token/giây ở độ phân giải cao.
- Tuỳ chỉnh được fps (0–24), đoạn cắt (`start_offset`/`end_offset`), lớp nội dung (`frames`, `audio`, `transcript`).
  Tên field trên trang AI Studio là `processing`; tên tương ứng ở endpoint `v1beta generateContent` mà adapter đang
  dùng là UNVERIFIED.

### B3. Khuyến nghị cho Claude

#### B3.1 Thiết kế provider

1. Thêm `"anthropic"` vào `LLM_PROVIDERS` và zod config. `temperature` thành **tuỳ chọn**: provider `anthropic` bỏ
   hẳn trường này khỏi request (vì [C4]). Thêm `effort?: "low"|"medium"|"high"|"xhigh"|"max"`, chỉ hợp lệ khi
   provider là `anthropic`.
2. `AnthropicAdapter.call` gửi `POST {base_url}/v1/messages` với:
   - Header: `Authorization: Bearer {auth_token}`, `anthropic-version`, `content-type`, và từng dòng của
     `custom_headers` tách theo `Name: Value`. Từ chối tên header trùng `Authorization`/`Host`, và mọi ký tự xuống
     dòng trong giá trị.
   - Body: `system`, `messages` (ảnh dạng block `image` base64), `max_tokens`, `output_config: {effort, format:
     {type: "json_schema", schema}}`.
   - Response: đọc `usage.input_tokens`/`output_tokens` để tính tiền; coi `stop_reason = max_tokens` là
     `OUTPUT_TRUNCATED` và `refusal` là lỗi riêng.
   - Theo cùng luật của `postJson`: không đưa URL, key hay body lỗi vào message
     (`AI:…/llm-gateway/src/http.ts:9-36`).
   - Dùng `fetch` như hai adapter hiện có hay dùng `@anthropic-ai/sdk` (SDK tự nhận `baseURL`,
     `authToken`/`defaultHeaders`) là việc người làm tự quyết. Nếu dùng SDK thì phải kiểm phiên bản `anthropic-version`
     mà gateway chấp nhận (UNVERIFIED).
3. Schema JSON của `CREATIVE_ATTRIBUTES` phải thêm `additionalProperties: false` ở mọi object khi gửi Claude [C6].
4. Bảng giá: thêm `anthropic:claude-sonnet-5-5`, `anthropic:claude-haiku-5-5`, `anthropic:claude-opus-5-5` theo [C5].
   Haiku 5.5 có giá "From", nên giá theo độ dài prompt là UNVERIFIED.
5. Spec MVP ghi "Temperature ≤ 0.2" (`…mvp-design.md:625`) và cần sửa (ADR) cho provider `anthropic`. Độ ổn định
   khi đó dựa vào schema và effort thấp, không dựa vào temperature.

#### B3.2 Cấu hình từ UI

| Thứ | Nơi lưu | Lý do |
|---|---|---|
| `base_url`, `auth_token`, `custom_headers` | `credentials` với `platform_code = 'anthropic'`, kind `gateway`; field `base_url` plain, `auth_token` mono, `custom_headers` multiline + optional | Là secret, dùng lại mã hoá và mẫu connector có sẵn |
| Model, effort, fallback, maxTokens theo purpose | Bảng mới, ví dụ `llm_purpose_settings` (không phải secret), kèm `ai_budgets` đã có | Đổi được không cần khởi động lại; ghi audit được |
| Bảng giá | Hằng số trong code, cho phép ghi đè trong bảng trên | Giá đổi theo model, không theo người dùng |

- Connector `validate`: gọi `GET {base}/v1/models`. Gateway có hỗ trợ endpoint này không là UNVERIFIED; Claude Code
  coi việc này là tuỳ chọn ở gateway (`CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY`) [C7]. Nếu không có thì gửi một
  Messages nhỏ với `max_tokens` thấp.
- Màn hình Settings → AI: mỗi purpose chọn provider, model (dropdown từ danh sách cố định hoặc `/v1/models`), effort
  (chỉ hiện khi provider là `anthropic`), fallback và ngân sách ngày. Workers đọc cấu hình lúc chạy tick, không đọc
  lúc khởi động. Env vẫn là đường dự phòng cho dev.
- Nên đưa luôn `GEMINI_API_KEY`/`OPENAI_API_KEY` vào cùng nơi, để không còn hai nguồn cấu hình. Watch report F1 cho
  thấy thiếu env làm `ai-attributes` tắt im lặng (`docs/backlog/reports/2026-12-18-pipeline-watch-report.md:38-44`).

#### B3.3 Model nào phân tích video: số liệu cho quảng cáo 30 giây

Giả định: video 30 s, gốc 1080p hoặc 2K khoảng 30 MB. Bản nhẹ 480p theo tham số MAM. Ngoại suy từ số đo 40 MB/48 s
ra 4,4 MB (`…proxy-design.md:22-25`), bản 480p của video 30 s khoảng 2,5–3 MB, base64 khoảng 3,5–4 MB, dưới ngưỡng
inline của Gemini [G1].

Token khung hình của Claude tính theo bảng [C3]. Bảng đó khớp công thức `ceil(w/28) × ceil(h/28)`, ví dụ 1920×1080 ra
69×39 = 2691. Áp vào: 854×480 khoảng **558 token**, 1280×720 khoảng **1196 token** mỗi khung. Công thức là suy luận từ
bảng, không phải câu chữ của tài liệu.

| Cách | Token vào (ước tính) | Có tiếng | Tiền vào / video |
|---|---|---|---|
| Gemini 2.5 Flash, video 480p, độ phân giải mặc định | 30 × (66 + 32) ≈ 2.940 [G1] | Có | ≈ $0,0009 với $0,30/1M (giá trong code; giá riêng cho audio: UNVERIFIED) |
| Gemini 2.5 Flash, độ phân giải cao | 30 × (258 + 32) ≈ 8.700 [G1] | Có | ≈ $0,0026 |
| Claude Sonnet 5.5, 12 khung 480p | 12 × 558 ≈ 6.700 | Không | ≈ $0,013 |
| Claude Sonnet 5.5, 30 khung 720p (1 fps) | 30 × 1196 ≈ 35.900 | Không | ≈ $0,072 |
| Claude Haiku 5.5, 12 khung 480p | ≈ 6.700 | Không | từ ≈ $0,0007 |
| Claude Opus 5.5, 12 khung 480p | ≈ 6.700 | Không | ≈ $0,027 |

Thêm token ra (JSON 11 Attribute + summary, cộng thinking, khoảng 1–3 nghìn token): Gemini $2,50/1M, Sonnet 5.5
$10/1M, Opus 5.5 $20/1M [C5].

Số đo của MAM (1.727 token cho video 48 s, `…proxy-design.md:19`) **thấp hơn** mức khoảng 100 token/giây của tài liệu
[G1]. Phải đo lại trước khi dựa vào con số này (UNVERIFIED).

**Kết luận chọn model**

- Phân tích video (`CREATIVE_ATTRIBUTES` khi có video): **Gemini, đọc video gốc, bản 480p, có tiếng**. Lý do: rẻ hơn
  khoảng 10–80 lần, nghe được lời hook và voice-over, lấy mẫu theo thời gian thật nên trả lời được `hook_seconds` và
  `pace_bucket`.
- Claude làm **fallback** cho purpose này, nhận khung hình (gợi ý: 0, 1, 2, 3 s rồi mỗi 3 s, cạnh ngắn 480, tối đa 20
  ảnh để không chạm giới hạn 3000 px [C3]) và transcript nếu có. Khi đó prompt phải ghi rõ không có tiếng, và hạ
  confidence của `hook_type`/`cta` nếu chúng dựa vào lời.
- Purpose chữ (`EVALUATION_EXPLAIN`, `INSIGHT_DRAFT`): Claude (Sonnet 5.5, effort `low`/`medium`) qua gateway là
  ứng viên tốt cho phần lập luận có verifier. Chọn model nào phải dựa trên eval set ≥ 30 mẫu mà spec yêu cầu
  (`…mvp-design.md:624`).

## Chưa xác minh

1. Ad video Meta: token system user (quyền `ads_read`/`ads_management`) có đọc được `GET /{video_id}?fields=source`
   không, URL sống bao lâu, có chặn tải từ server không. Tài liệu Video node chỉ nêu Page/User token [M1]. Cần spike
   trên một ad thật.
2. Cách lấy file video của TikTok và Google App campaign (YouTube) cho phân tích phía server.
3. Gateway của người dùng: version `anthropic-version` được nhận, header xác thực (Bearer hay `x-api-key`), có
   `/v1/models` không, trần kích thước body (gateway Gemini cùng tổ chức trả 413 giữa 54 và 111 MB,
   `…proxy-design.md:17`), và `X-Lutech-User` có phải định danh theo người (quota cá nhân) không. Gateway này có phải
   `ai-gateway.lutech.vn` mà MAM dùng cho Gemini không.
4. Số token thực của Gemini cho video (MAM đo 1.727 token / 48 s, tài liệu cho khoảng 100 token/s), và giá audio
   token của `gemini-2.5-flash`.
5. Tên field điều chỉnh fps/đoạn cắt của video trên endpoint `v1beta generateContent`.
6. Tỉ lệ Spend của ad-intel nằm trên Creative đi qua Ads Management (độ phủ Nguồn 1).
7. Tỉ lệ `detected_hooks`/`visual_style` khớp đúng catalog (§A2.3), cần đo trên dữ liệu staging thật.
8. Prod đang chạy repo nào (AM hay MAM), và AM có kế hoạch port bản nhẹ không.

## Khuyến nghị

1. **Nối Nguồn 1 trước (rẻ, code có sẵn):**
   - Đăng ký `startEnrichmentSyncWorker` và một queue cho `enrichment-apply` trong `ingestion-host.ts`.
   - Worker đọc credential `ads_management` từ bảng `credentials` thay vì env, để form Settings có tác dụng thật.
   - Chỉ ghi lịch lặp cho queue có worker (F1).
2. **Đổi cách dùng `analysis`:** bỏ ánh xạ `detected_hooks → hook_type`, `visual_style → opening_visual` bằng khớp
   chuỗi. Đưa `summary`, `detected_hooks`, `visual_style`, `language`, `has_text` vào prompt `CREATIVE_ATTRIBUTES` dưới
   dạng "mô tả từ hệ thống khác, có thể sai". Giữ các Attribute đo được (`aspect_ratio`, `format` ảnh) và Attribute từ
   naming như hiện có.
3. **Nguồn 2 trong ad-intel:**
   - Bước `video-proxy` trong job `ai-attributes`, chỉ cho Creative ứng viên (Spend ≥ ngưỡng) và `kind = video`:
     tải gốc, tạo bản nhẹ bằng đúng lệnh ffmpeg của MAM (`analysis-proxy.ts:84-100`) vào thư mục tạm, gửi Gemini
     inline, xoá trong `finally`.
   - Không lưu bản nhẹ lên R2. Cache kết quả theo `(platform_code, external_ref, prompt_version, model)`.
   - Mở rộng `LlmInput` thêm `media[{mimeType, dataBase64, kind: image|video}]`. Prompt `attrs-v3` nói rõ có video
     và có tiếng.
   - Trước khi code: spike quyền và hạn URL `source` của Meta (Chưa xác minh #1).
4. **Provider `anthropic`:** adapter Messages API với Bearer + custom headers + `output_config.effort/format`, không
   gửi `temperature`. Credential `anthropic` cấu hình ở Settings. Bảng cấu hình purpose (provider/model/effort/
   fallback) chỉnh từ UI, đọc lúc chạy. Dùng trước cho `EVALUATION_EXPLAIN`/`INSIGHT_DRAFT`, làm fallback cho
   `CREATIVE_ATTRIBUTES` qua khung hình. Ghi ADR về việc bỏ ràng buộc temperature cho provider này.
5. Giữ Gemini là model chính cho phân tích video. Không đổi sang "cắt khung hình gửi Claude" làm đường chính, vì mất
   tiếng và đắt hơn nhiều lần.

## Câu hỏi mở cần người dùng quyết

1. "ads-meta-management" là repo nào: `meta-ads-management` (có bản nhẹ 480p, không có API) hay `ads-management`
   (có API, chưa có bản nhẹ)? Prod đang chạy repo nào, và có cấp `INTERNAL_API_KEY` cho ad-intel không?
2. Có muốn port bản nhẹ 480p sang `ads-management` không (việc của repo kia), để phân tích bên đó ổn định với video
   ≥ 75 MB?
3. Chấp nhận phương án B (feed làm ngữ cảnh + ad-intel tự phân tích video bằng Gemini) thay cho "lấy thẳng `analysis`
   làm Attribute" không?
4. Ngưỡng Spend để phân tích video (mặc định FR-AI-03 là $200) và ngân sách ngày cho purpose video. Có tách purpose
   mới (ví dụ `CREATIVE_VIDEO_ATTRIBUTES`) để có ngân sách riêng không?
5. Có cho phép ad-intel tải file video gốc từ Meta (băng thông 30–100 MB mỗi video) không? Có cần lưu bản nhẹ trên R2
   để phân tích lại khi đổi prompt không (khuyến nghị: không lưu)?
6. Gateway Claude: dùng một định danh dịch vụ chung cho `X-Lutech-User` hay định danh của admin cấu hình? Gateway có
   nhận `anthropic-version: 2026-10-21` và `/v1/models` không?
7. Có chuyển luôn `GEMINI_API_KEY`/`OPENAI_API_KEY` sang cấu hình từ UI không? Gemini có đi qua cùng gateway Lutech
   (như MAM) không?
8. Đồng ý sửa spec MVP "Temperature ≤ 0.2" thành "temperature hoặc effort tuỳ provider" (ADR) không?
9. Model mặc định cho purpose chữ khi bật Claude: Sonnet 5.5 (cân bằng) hay Opus 5.5 (mạnh hơn, đắt gấp đôi), và
   effort mặc định (`low` hay `medium`)?

## Cập nhật 2026-12-19: ads-management là dự án vận hành lâu dài

Người dùng xác nhận: `meta-ads-management` sẽ tắt; `ads-management` là dự án vận hành sau này và sẽ port bước tạo bản
nhẹ 480p trước khi phân tích. Kết luận đổi như sau:

- **Một đường ống video duy nhất, đặt ở `ads-management`:** tải video từ Meta, tạo bản 480p, phân tích bằng Gemini,
  cache theo `sha256`. ad-intel **không** tự dựng đường ống tải/ffmpeg thứ hai (bỏ mục 3 của "Khuyến nghị" ở trên),
  tránh hai nơi cùng tải, cùng trả tiền phân tích một video.
- **Nối theo `video_id` không cần endpoint mới:** feed `/internal/v1/creatives` đã có `platform_refs[].external_ref`
  (Meta `video_id`), ad-intel có `platform_media.external_ref`; ghép hai cột này khi apply.
- **Việc của `ads-management` (người dùng quyết, không sửa từ ad-intel):**
  1. Port bản nhẹ 480p.
  2. Trả phân tích dạng **dữ kiện có mốc thời gian**, trung lập với catalog của ad-intel: transcript, chữ trên màn
     hình, danh sách cảnh (giây bắt đầu, mô tả), 3 giây đầu, CTA (có/không, giây xuất hiện), nhịp cắt, nhân vật.
  3. Một cách yêu cầu phân tích theo `video_id` cho video ad-intel cần (Spend ≥ ngưỡng) mà ads-management chưa có.
- **Việc của ad-intel:** nối `enrichment-sync` + `enrichment-apply`; bước gắn Attribute đọc dữ kiện trên (chỉ chữ, nên
  Claude hoặc Gemini đều làm được), mỗi Attribute ghi nguồn (`video_analysis` / `thumbnail` / `naming`), bằng chứng
  (mốc giây hoặc câu trích) và confidence. Khi chưa có phân tích video, Attribute từ thumbnail bị giới hạn confidence
  thấp và hiện rõ nguồn trên giao diện.

## Nguồn

Code (đọc trên máy ngày 2026-12-18)

- `AI` = `ad-intel-platform` (branch `development`), `AM` = `ads-management` (commit mới nhất 2026-12-18),
  `MAM` = `meta-ads-management` (commit `0dc24597`, 2026-12-16). Đường dẫn và số dòng ghi ngay trong bài.

Anthropic

- [C1] API overview (headers, request size): https://platform.claude.com/docs/en/api/overview
- [C2] Effort: https://platform.claude.com/docs/en/build-with-claude/effort
- [C3] Vision (giới hạn ảnh, token): https://platform.claude.com/docs/en/build-with-claude/vision
- [C4] API versions (`2026-10-21` bỏ `temperature`): https://platform.claude.com/docs/en/api/versioning
- [C5] Models overview (ID, giá, chỉ nhận chữ và ảnh): https://platform.claude.com/docs/en/about-claude/models/overview
- [C6] Structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
- [C7] Claude Code environment variables (`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_BASE_URL`):
  https://code.claude.com/docs/en/env-vars

Google

- [G1] Gemini video understanding: https://ai.google.dev/gemini-api/docs/video-understanding (chuyển hướng tới
  https://aistudio.google.com/docs/video-understanding)

Meta

- [M1] Graph API Video node (`source`): https://developers.facebook.com/docs/graph-api/reference/video/
- [M2] Marketing API Ad Creative (`video_id`, `thumbnail_url`, `asset_feed_spec`):
  https://developers.facebook.com/docs/marketing-api/reference/ad-creative/
