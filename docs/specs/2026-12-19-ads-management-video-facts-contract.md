# Hợp đồng dữ kiện video: ads-management → ad-intel

Trạng thái: đề xuất (2026-12-19), **đã thay đổi hướng ngày 2026-12-21**: ad-intel không bắt ads-management tải hay phân
tích video giúp nữa (mục 5 và endpoint `/internal/v1/video-analyses` không còn được dùng), và không áp dụng `video_facts`
của feed. Job `video-facts` của ad-intel tự lấy video từ Meta, tạo bản 480p, hỏi model và lưu facts vào
`creative_video_facts` (`source = 'self'`), theo cùng pipeline, cùng hình dạng facts ở mục 3 và 4 (phiên bản facts riêng
của ad-intel, `VIDEO_FACTS_VERSION`). Các mục 3 và 4 vẫn là tham chiếu hình dạng. Người nhận gốc: đội triển khai
`ads-management`. Bối cảnh và bằng chứng:
`docs/research/2026-12-18-video-analysis-and-claude-gateway.md` (mục "Cập nhật 2026-12-19").

## 1. Mục đích và phân vai

ad-intel cần gắn Attribute cho Creative video (Hook, Pace, CTA, Character…) dựa trên **nội dung video thật**, không
phải một ảnh thumbnail. Chỉ có **một** đường ống video, đặt ở `ads-management`:

| Việc | Ai làm |
|---|---|
| Lấy file video (upload của người dùng hoặc tải từ Meta theo `video_id`) | ads-management |
| Tạo bản nhẹ 480p, phân tích bằng model nhận video (có tiếng), lưu kết quả | ads-management |
| Trả **dữ kiện** trung lập, có mốc thời gian, qua feed nội bộ | ads-management |
| Đổi dữ kiện thành Attribute theo catalog của ad-intel, kèm nguồn, bằng chứng, confidence | ad-intel |

Nguyên tắc: ads-management **mô tả cái có trong video**, không biết và không dùng catalog Attribute của ad-intel.
Catalog đổi thì ad-intel sửa prompt của mình, ads-management không phải phân tích lại.

## 2. Thay đổi trên feed `GET /internal/v1/creatives`

- Giữ nguyên đường dẫn, tham số (`updated_since`, `cursor`, `limit`), xác thực (`x-api-key`) và mọi trường của
  `schema_version: 1`, kể cả `analysis` (vẫn phục vụ việc viết copy).
- Tăng `schema_version` lên `2` và thêm **một** trường cấp asset: `video_facts` (object hoặc `null`).
- `video_facts` là `null` khi asset không phải video, chưa phân tích, hoặc phân tích lỗi. Lý do nằm ở
  `video_facts_status` (xem 3.1), để ad-intel phân biệt "chưa có" với "không làm được".
- Asset có `video_facts` mới hoặc đổi phải được **đẩy `updated_at` lên**, để feed tăng dần trả lại nó.
- ad-intel sẽ chấp nhận cả `schema_version` 1 và 2, nên ads-management triển khai lúc nào cũng được.

## 3. Hình dạng `video_facts`

Quy ước chung:

- Thời gian là **mili giây tính từ đầu video** (`*_ms`, số nguyên ≥ 0).
- Chữ (`text`) **giữ nguyên ngôn ngữ gốc**, không dịch, không tóm tắt. Mô tả (`description`) viết bằng **tiếng Anh**,
  ngắn, chỉ tả cái nhìn thấy hoặc nghe thấy, không đánh giá ("a woman slaps a man in an office", không phải
  "a strong emotional hook").
- Không chắc thì để `null` hoặc mảng rỗng, **không đoán**.
- `confidence` (0–1) chỉ có ở mục mang tính diễn giải (cảnh, nhân vật). Mục đo được (thời lượng, số lần cắt) không có.
- Không có trường nào chứa giá trị catalog của ad-intel (`hook_type`, `concept`, `cta`…).

### 3.1 Trường cấp asset

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `video_facts_status` | `"ready" \| "pending" \| "failed" \| "not_video"` | Trạng thái phân tích |
| `video_facts_error` | `string \| null` | Mã lỗi khi `failed`: `source_unavailable`, `not_permitted`, `too_long`, `unsupported_codec`, `model_error`, `timeout` |
| `video_facts` | object \| `null` | Có giá trị khi và chỉ khi `video_facts_status = "ready"` |

### 3.2 `video_facts`

| Trường | Kiểu | Bắt buộc | Ý nghĩa |
|---|---|---|---|
| `facts_version` | int | có | Phiên bản prompt/định dạng phía ads-management. Đổi prompt thì tăng số |
| `analyzed_at` | RFC 3339 | có | Lúc phân tích xong |
| `model` | `{provider, model}` | có | Ví dụ `{"provider": "gemini", "model": "gemini-2.5-flash"}` |
| `input` | object | có | Bản video thực sự đưa cho model, xem 3.3 |
| `language` | BCP 47 \| `null` | có | Ngôn ngữ nói chính (`vi`, `en`, `es-MX`…) |
| `audio` | object | có | Xem 3.4 |
| `transcript` | mảng | có | Lời nói theo đoạn, xem 3.5 |
| `on_screen_text` | mảng | có | Chữ trên màn hình, xem 3.6 |
| `scenes` | mảng | có | Cảnh theo thời gian, xem 3.7 |
| `edit` | object | có | Nhịp dựng, **đo bằng ffmpeg**, xem 3.8 |
| `opening` | object | có | 3 giây đầu, xem 3.9 |
| `cta_moments` | mảng | có | Lời kêu gọi hành động, xem 3.10 |
| `characters` | mảng | có | Nhân vật, xem 3.11 |
| `proof_signals` | mảng | có | Dấu hiệu tạo tin tưởng, xem 3.12 |
| `production` | object | có | Kiểu sản xuất, xem 3.13 |

### 3.3 `input`

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `kind` | `"proxy" \| "original"` | `proxy` khi đã giảm chất lượng |
| `width`, `height` | int | Kích thước bản đưa cho model (ví dụ 480×854) |
| `fps` | number | |
| `duration_ms` | int | Thời lượng thật của video |
| `has_audio` | bool | Bản đưa cho model có tiếng không |
| `bytes` | int | Dung lượng bản đưa cho model |

### 3.4 `audio`

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `has_speech` | bool | Có lời nói |
| `has_voiceover` | bool | Có giọng đọc ngoài khung hình |
| `has_music` | bool | Có nhạc nền |
| `sfx_notable` | bool | Có hiệu ứng âm thanh nổi bật (tát, nổ, chuông…) |

### 3.5 `transcript[]` (tối đa 200 đoạn, mỗi `text` ≤ 500 ký tự)

`{start_ms, end_ms, speaker, text}`, với `speaker` ∈ `"voiceover" | "on_screen" | "unknown"`.

### 3.6 `on_screen_text[]` (tối đa 100 mục, mỗi `text` ≤ 300 ký tự)

`{start_ms, end_ms, text, role}`, với `role` ∈ `"headline" | "subtitle" | "button" | "price" | "rating" | "logo" |
"other"`. Phụ đề trùng lời nói vẫn ghi, nhưng đánh `role = "subtitle"`.

### 3.7 `scenes[]` (tối đa 60 cảnh, mỗi `description` ≤ 300 ký tự)

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `start_ms`, `end_ms` | int | |
| `description` | string | Tả hành động và bối cảnh, tiếng Anh |
| `shot` | `"close_up" \| "medium" \| "wide" \| "screen_capture" \| "text_card" \| "animation"` | Cỡ cảnh hoặc loại hình |
| `setting` | string \| `null` | Bối cảnh ngắn: `office`, `bedroom`, `street`, `game_ui`… |
| `people_count` | int | Số người nhìn thấy, `0` nếu không có |
| `confidence` | number | 0–1 |

### 3.8 `edit` (đo bằng ffmpeg, không hỏi model)

| Trường | Kiểu | Cách đo |
|---|---|---|
| `cut_count` | int | Số lần chuyển cảnh, `ffmpeg` filter `select='gt(scene,0.3)'` trên bản 480p |
| `cuts_per_10s` | number | `cut_count / duration_ms × 10000`, làm tròn 2 chữ số |
| `first_cut_ms` | int \| `null` | Lần cắt đầu tiên |
| `scene_threshold` | number | Ngưỡng đã dùng (mặc định `0.3`), để ad-intel so sánh được giữa các phiên bản |

### 3.9 `opening` (cửa sổ 0–3000 ms)

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `window_ms` | int | Luôn `3000` ở phiên bản này |
| `description` | string | Tả cái người xem thấy và nghe trong 3 giây đầu, ≤ 300 ký tự |
| `first_frame` | `"face" \| "text" \| "product" \| "gameplay" \| "action" \| "animation" \| "other"` | Khung hình đầu tiên chủ yếu là gì |
| `first_speech_ms` | int \| `null` | Lúc bắt đầu có lời nói |
| `first_text_ms` | int \| `null` | Lúc bắt đầu có chữ |
| `hook_moment_ms` | int \| `null` | Thời điểm đầu tiên có xung đột, câu hỏi, cú sốc hoặc tiết lộ khiến người xem muốn xem tiếp; `null` nếu không có |
| `hook_moment_description` | string \| `null` | Tả khoảnh khắc đó, ≤ 200 ký tự |

### 3.10 `cta_moments[]` (tối đa 20 mục)

`{start_ms, channel, text}`, với `channel` ∈ `"voice" | "text" | "button" | "end_card"`, và `text` là câu gốc
("Tải ngay", "Watch now"…).

### 3.11 `characters[]` (tối đa 10 nhân vật)

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `label` | string | Nhãn tự đặt trong video này: `"woman_1"`, `"man_in_suit"` |
| `role` | `"lead" \| "support" \| "background"` | Mức nổi bật trên màn hình |
| `apparent_age_band` | `"child" \| "teen" \| "adult" \| "elder" \| null` | Tuổi **nhìn thấy**, không suy đoán danh tính |
| `is_human` | bool | `false` cho sinh vật, quái vật, nhân vật hoạt hình không phải người |
| `description` | string | Ngoại hình và hành động, ≤ 200 ký tự; không nêu tên người thật |
| `screen_time_ms` | int | Ước lượng thời gian xuất hiện |
| `first_seen_ms` | int | |
| `confidence` | number | 0–1 |

### 3.12 `proof_signals[]` (tối đa 20 mục)

`{start_ms, type, text}`, với `type` ∈ `"rating" | "download_count" | "award" | "creator" | "testimonial" |
"press" | "other"`, và `text` là câu hoặc con số gốc ("4.8★", "10M+ downloads").

### 3.13 `production`

Các cờ boolean, mỗi cờ kèm `evidence_ms` (mốc giây làm bằng chứng, hoặc `null` khi cờ là `false`):

`is_live_action`, `is_animation`, `is_gameplay_capture`, `is_screen_recording`, `is_ugc_style` (quay kiểu người dùng,
cầm tay, nói vào camera), `is_slideshow` (ảnh tĩnh nối nhau), `is_film_footage` (cảnh phim/drama có dựng).

Hình dạng: `{"is_live_action": {"value": true, "evidence_ms": 0}, …}`.

## 4. Yêu cầu xử lý video

- **Bản nhẹ:** cạnh ngắn 480 px, giữ fps, giữ tiếng (mono AAC 64k), cùng lệnh ffmpeg với
  `meta-ads-management` (`analysis-proxy.ts:84-100`). Video dài hơn 180 giây: không phân tích, trả
  `failed/too_long`.
- **Không lưu bản nhẹ** lâu dài; xoá sau khi phân tích. Lưu kết quả theo khoá `(sha256, facts_version, model)`, cùng
  file thì không phân tích lại.
- **Model:** model nhận video có tiếng (Gemini 2.5 Flash như MAM). Model phải trả JSON đúng schema (structured
  output); ads-management kiểm schema trước khi lưu, sai schema thì `failed/model_error`.
- `edit` đo bằng ffmpeg, không lấy từ model.

## 5. Yêu cầu phân tích theo `video_id` (video không upload qua ads-management)

ad-intel thấy nhiều Creative có spend cao nhưng chưa từng đi qua ads-management. Cần một endpoint để yêu cầu:

`POST /internal/v1/video-analyses` (header `x-api-key`)

```json
{ "platform": "META", "ad_account_external_id": "act_1621579432780647", "video_id": "1234567890123456" }
```

Phản hồi `202`:

```json
{ "request_id": "uuid", "status": "queued" }
```

- `status` ∈ `"queued" | "already_ready" | "rejected"`. `rejected` kèm `reason`: `unknown_account` (tổ chức của key
  không quản lý account này) hoặc `rate_limited`.
- **Idempotent** theo `(platform, video_id)`: gửi lại khi đang chờ thì trả cùng `request_id`.
- ads-management tải video qua Graph API (`GET /{video_id}?fields=source`) bằng token của chính nó, tạo asset nguồn
  `platform_import` với `platform_refs` chứa `video_id`, rồi chạy đúng đường ống mục 4. Kết quả về ad-intel **qua feed**
  như mọi asset khác; không có callback.
- `GET /internal/v1/video-analyses/{request_id}` trả `{status, video_facts_status, video_facts_error, asset_id}` để
  ad-intel biết lý do khi không làm được.
- Giới hạn: tối đa 200 yêu cầu/giờ cho mỗi key (ad-intel tự giới hạn theo ngưỡng spend và ngân sách).

## 6. ad-intel dùng dữ kiện thế nào (để tham khảo, không ràng buộc ads-management)

| Attribute ad-intel | Dữ kiện chính |
|---|---|
| `format` | `production.*`, `scenes[].shot` |
| `concept` | `scenes[].description`, `transcript`, `on_screen_text` |
| `hook_type` | `opening.hook_moment_description`, `opening.description`, `transcript` đầu |
| `hook_seconds` | `opening.hook_moment_ms` (đổi ra giây) |
| `opening_visual` | `opening.first_frame`, `scenes[0]` |
| `pace_bucket` | `edit.cuts_per_10s` (ngưỡng do ad-intel đặt) |
| `cta` | `cta_moments[].text`, `on_screen_text[role=button]` |
| `audience` | `characters`, `concept`, `language` (diễn giải, confidence thấp hơn) |
| `proof` | `proof_signals[].type` |
| `character` | `characters[]` (`role = lead`, `apparent_age_band`, `is_human`) |
| `aspect_ratio` | `media.aspect_ratio` (đã có ở v1) |

Mỗi Attribute ad-intel lưu kèm nguồn `video_facts`, `facts_version`, và mốc `*_ms` làm bằng chứng.

## 7. Ví dụ (video 30 giây, rút gọn)

```json
{
  "schema_version": 2,
  "asset_id": "6f1c…",
  "sha256": "9a0e…",
  "platform_refs": [{ "platform": "META", "ad_account_external_id": "act_1621579432780647", "external_ref": "1234567890123456" }],
  "video_facts_status": "ready",
  "video_facts_error": null,
  "video_facts": {
    "facts_version": 1,
    "analyzed_at": "2026-12-19T03:10:00Z",
    "model": { "provider": "gemini", "model": "gemini-2.5-flash" },
    "input": { "kind": "proxy", "width": 480, "height": 854, "fps": 30, "duration_ms": 30040, "has_audio": true, "bytes": 1830000 },
    "language": "en",
    "audio": { "has_speech": true, "has_voiceover": false, "has_music": true, "sfx_notable": true },
    "transcript": [
      { "start_ms": 600, "end_ms": 2100, "speaker": "on_screen", "text": "You will never touch my daughter again." }
    ],
    "on_screen_text": [
      { "start_ms": 27000, "end_ms": 30040, "text": "Watch now", "role": "button" }
    ],
    "scenes": [
      { "start_ms": 0, "end_ms": 2400, "description": "A man in a suit slaps a younger man in an office", "shot": "medium", "setting": "office", "people_count": 3, "confidence": 0.9 }
    ],
    "edit": { "cut_count": 14, "cuts_per_10s": 4.66, "first_cut_ms": 2400, "scene_threshold": 0.3 },
    "opening": {
      "window_ms": 3000,
      "description": "Office argument; a slap at 0.4s with a loud sound effect, then a threat",
      "first_frame": "action",
      "first_speech_ms": 600,
      "first_text_ms": null,
      "hook_moment_ms": 400,
      "hook_moment_description": "Sudden slap between two men"
    },
    "cta_moments": [{ "start_ms": 27000, "channel": "end_card", "text": "Watch now" }],
    "characters": [
      { "label": "man_in_suit", "role": "lead", "apparent_age_band": "adult", "is_human": true, "description": "Older man in a grey suit, angry", "screen_time_ms": 18000, "first_seen_ms": 0, "confidence": 0.85 }
    ],
    "proof_signals": [],
    "production": {
      "is_live_action": { "value": true, "evidence_ms": 0 },
      "is_animation": { "value": false, "evidence_ms": null },
      "is_gameplay_capture": { "value": false, "evidence_ms": null },
      "is_screen_recording": { "value": false, "evidence_ms": null },
      "is_ugc_style": { "value": false, "evidence_ms": null },
      "is_slideshow": { "value": false, "evidence_ms": null },
      "is_film_footage": { "value": true, "evidence_ms": 0 }
    }
  }
}
```

## 8. Tiêu chí nghiệm thu phía ads-management

1. Feed trả `schema_version: 2`; asset cũ chưa phân tích có `video_facts_status = "pending"` và `video_facts = null`.
2. Mọi `video_facts` trả ra đều qua kiểm schema mục 3; mọi `*_ms` nằm trong `[0, input.duration_ms]`.
3. Cùng `sha256` và `facts_version` thì không gọi model lần hai.
4. `edit` khớp kết quả chạy tay `ffmpeg` scene detect trên cùng bản nhẹ.
5. `POST /internal/v1/video-analyses` idempotent; video không đọc được trả `failed/not_permitted` hoặc
   `failed/source_unavailable`, không treo ở `pending`.
6. Không log URL `source` của Meta, token, hay nội dung transcript ở mức info.

## 9. Câu hỏi mở

1. Token Meta nào ads-management dùng để tải video của account mà ad-intel theo dõi, và account đó có nằm trong tổ chức
   của key cấp cho ad-intel không? (Liên quan `unknown_account`.)
2. Giới hạn 180 giây và 200 yêu cầu/giờ có phù hợp với thư viện video hiện tại không?
3. `facts_version` tăng khi đổi prompt: ads-management có phân tích lại toàn bộ không, hay chỉ asset mới? ad-intel
   chấp nhận cả hai, miễn `updated_at` được đẩy lên khi dữ kiện đổi.
