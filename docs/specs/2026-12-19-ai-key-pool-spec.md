# Spec: Kho key AI nhiều khoá cho mỗi provider

Trạng thái: Draft, theo ADR 0016 (Proposed). Ngày: 2026-12-19.
Đối tượng đọc: kỹ sư backend (api, workers, llm-gateway), kỹ sư frontend (màn Kết nối, Mô hình AI), QA.

## 1. Mục tiêu

- Admin thêm nhiều khoá cho cùng một provider (Gemini, OpenAI, Claude qua gateway) và hệ thống dùng chúng như một kho.
- Khi một khoá chạm hạn mức, hết hiệu lực hoặc lỗi tạm thời, gateway chuyển sang khoá khác của cùng provider mà không
  cần người dùng làm gì.
- Admin thấy được trạng thái từng khoá: đang dùng, đang nghỉ, lỗi, số lượt đã dùng hôm nay.

Không thuộc phạm vi: phân quyền khoá theo người dùng; chọn khoá theo purpose; thay đổi ngân sách USD (`ai_budgets`);
thay đổi provider, model, effort của purpose (ADR 0015).

## 2. Người dùng và tình huống

- **Admin** thêm khoá mới khi hạn mức cũ không đủ, tạm tắt một khoá bị rò rỉ hoặc bị thu hồi, xoay khoá định kỳ.
- **Admin** kiểm tra vì sao một purpose chạy chậm hoặc lỗi: xem khoá nào đã bị nghỉ và vì sao.
- **Hệ thống** (gateway) chọn khoá cho từng lượt gọi, ghi nhật ký, và đưa khoá vào cooling hoặc error khi cần.

## 3. Dữ liệu

### 3.1 Bảng `llm_keys`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` |
| `provider` | text NOT NULL | `CHECK (provider IN ('gemini', 'openai', 'anthropic'))` |
| `label` | text NOT NULL | tên hiển thị, duy nhất trong cùng provider, tối đa 100 ký tự |
| `secret_enc` | text NOT NULL | AES-256-GCM qua cipher của `connections.tokens` (`CREDENTIAL_ENCRYPTION_KEY`). Với Claude, payload đã mã hoá là JSON gồm base URL, token, kiểu xác thực và custom headers, đúng như `credentials` hiện nay; không tách ra cột riêng |
| `key_last4` | text NOT NULL | 4 ký tự cuối, dùng để hiển thị |
| `model` | text NOT NULL | cùng regex với `ai_purpose_settings.model`. Xem câu hỏi 5 mục 12 về vai trò của cột này |
| `status` | text NOT NULL | `CHECK (status IN ('active', 'inactive', 'cooling', 'error'))`, mặc định `active` |
| `cooldown_until` | timestamptz | bắt buộc khi `status = 'cooling'`, NULL ở trạng thái khác |
| `last_error_code` | text | mã lỗi chuẩn hoá (xem mục 6), không chứa nội dung từ provider |
| `last_tested_at` | timestamptz | |
| `rpm_limit`, `tpm_limit`, `rpd_limit` | integer NOT NULL | `CHECK > 0`; mặc định theo provider và model (xem mục 9) |
| `created_at`, `updated_at` | timestamptz | |

Ràng buộc: `UNIQUE (provider, label)`. Chỉ cho phép `status = 'inactive'` do admin đặt; các trạng thái khác do hệ thống.

### 3.2 Bảng `llm_key_attempts`

Ghi mỗi lần gọi provider bằng một khoá, kể cả lần thất bại. Dùng để đếm RPD, RPM/TPM và truy vết.

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | uuid PK | |
| `llm_key_id` | uuid NOT NULL | không FK, để giữ lịch sử khi khoá bị xoá |
| `provider`, `model` | text NOT NULL | |
| `purpose` | text NOT NULL | cùng tập giá trị với `ai_purpose_settings.purpose` |
| `outcome` | text NOT NULL | `pending` (ghi trước khi gọi provider), `ok`, `quota_minute`, `quota_day`, `invalid_key`, `transient`, `error` |
| `tokens` | integer NOT NULL default 0 | token thực tế nếu provider trả về, nếu không thì ước lượng |
| `latency_ms` | integer NOT NULL | |
| `attempt_no` | smallint NOT NULL | thứ tự thử trong cùng một lần chạy (1 là lần đầu) |
| `run_id` | uuid | liên kết lần chạy của purpose nếu có |
| `created_at` | timestamptz NOT NULL default `now()` | |

Index: `(llm_key_id, created_at)`. Bảng này tăng nhanh; có job dọn dữ liệu quá 30 ngày (xem mục 11).

### 3.3 Migration

1. Tạo `llm_keys`, `llm_key_attempts` (migration `20261219100004_ai_009_create_llm_keys.sql`, chỉ schema).
2. Sao chép ở tầng ứng dụng (một lệnh backfill, chạy một lần), không làm bằng SQL. Với mỗi dòng `credentials` có
   `platform_code IN ('gemini', 'openai', 'anthropic')` và `status = 'active'`, ghi một dòng `llm_keys` với
   `secret_enc` giữ nguyên payload đã mã hoá (không giải mã, không tách). `label` lấy từ `meta->>'label'`,
   `key_last4` lấy từ bí mật đã giải mã trong bộ nhớ, `model` lấy model mặc định của provider (xem câu hỏi 5 mục 12).
   Lý do không làm bằng SQL: `secret_enc` đã mã hoá nên SQL không đọc được cấu hình Claude để tách ra.
3. Gateway đọc `llm_keys` trước. Nếu bảng rỗng, đọc đường cũ (`credentials` + `DISTINCT ON`).
4. Sau khi xác nhận trên staging, xoá các dòng LLM trong `credentials` và gỡ `DISTINCT ON`, trong migration riêng.

Migration bước 4 không chạy tự động trong cùng đợt với bước 1-3.

## 4. API

Tất cả nằm trong module `connections`. `GET /llm-keys` cần `connections.view`; các thao tác ghi cần
`connections.manage` và `@RequireStepUp()`, giống `credentials.controller.ts`.

| Method | Path | Mô tả |
|---|---|---|
| GET | `/llm-keys` | Danh sách khoá kèm trạng thái và số lượt hôm nay. Không trả bí mật |
| POST | `/llm-keys` | Tạo khoá. Gọi thử khoá trước khi lưu; lỗi thì không ghi |
| PATCH | `/llm-keys/{id}` | Đổi `label`, `model`, `status` (`active`/`inactive`), hạn mức, `config` |
| PUT | `/llm-keys/{id}/secret` | Thay bí mật. Gọi thử trước khi ghi, đặt lại `status = active` và xoá cooldown |
| POST | `/llm-keys/{id}/test` | Gọi thử, cập nhật `status`, `last_tested_at`, `last_error_code` |
| DELETE | `/llm-keys/{id}` | Xoá khoá. Không xoá nhật ký |
| POST | `/llm-keys/test-draft` | Gọi thử khoá chưa lưu (màn thêm khoá). Không ghi DB |

Quy tắc:
- Response không bao giờ chứa `secret_enc`, bí mật, hay giá trị header. Chỉ có tên header.
- `PATCH` không nhận `status = 'cooling'` hoặc `'error'`.
- Đổi `provider` của khoá đã tạo bị từ chối (400). Muốn đổi thì tạo khoá mới.
- Xoá khoá đang được gateway dùng trong lượt đang chạy: lượt đó hoàn thành, lượt sau không chọn khoá đã xoá.

## 5. Gateway: chọn và chuyển khoá

Áp dụng cho mỗi lượt gọi của một purpose, sau khi đã chọn `provider` và `model` từ `ai_purpose_settings` như hiện nay.

### 5.1 Chọn khoá trong provider

Đầu vào: `provider`, `now`, `estimated_tokens`. Đọc khoá từ `llm_keys` (cache tối đa 60 giây như hiện nay).

1. Lọc khoá `provider` khớp và `status = 'active'`, hoặc `status = 'cooling'` và `cooldown_until <= now`.
2. Bỏ khoá đã thử trong lượt này (`attempted` set).
3. Bỏ khoá chạm hạn mức:
   - RPM: số lượt trong 60 giây gần nhất >= `rpm_limit`
   - TPM: tổng token 60 giây gần nhất + `estimated_tokens` > `tpm_limit`
   - RPD: số lượt từ 00:00 giờ Việt Nam hôm nay >= `rpd_limit`
4. Chọn khoá có `(rpd_limit - used_today) / rpd_limit` lớn nhất. Hoà thì chọn khoá có lượt gần nhất cũ hơn.
5. Không còn khoá nào: chuyển sang bước 5.2.

Hai lượt đồng thời có thể chọn cùng một khoá vì đọc rồi mới ghi. Chấp nhận sai lệch nhỏ, nhưng phải ghi lượt
vào `llm_key_attempts` trước khi gọi provider (ghi "đang chờ") để lượt sau thấy. Chi tiết khoá thực hiện ở mục 11.

### 5.2 Chuyển sang fallback

Không còn khoá nào trong provider chính: nếu purpose có `fallback_provider`, lặp lại 5.1 với provider đó. Nếu không có
fallback, lượt gọi thất bại với lỗi `no_available_key`.

### 5.3 Xử lý kết quả

| Kết quả từ provider | Hành động với khoá | Lượt gọi |
|---|---|---|
| Thành công | Giữ `active` | Trả kết quả |
| Hết hạn mức phút (429, retry-after) | `cooling`, `cooldown_until = now + retry-after` (mặc định 60 giây) | Thử khoá khác cùng provider |
| Hết hạn mức ngày | `cooling`, `cooldown_until = 00:00 giờ Việt Nam ngày kế tiếp` | Thử khoá khác cùng provider |
| Khoá không hợp lệ hoặc bị thu hồi (401/403 do khoá) | `error`, `last_error_code = invalid_key` | Thử khoá khác |
| Lỗi tạm thời (5xx, timeout, mạng) | Giữ nguyên trạng thái | Thử lại đúng khoá đó một lần, sau đó thử khoá khác |
| Model không tồn tại hoặc ngừng hỗ trợ | Giữ nguyên trạng thái (lỗi do cấu hình, không do khoá) | Không thử khoá khác; báo cấu hình model |
| Lỗi nội dung hoặc schema | Giữ nguyên trạng thái | Không đổi khoá; theo chính sách retry hiện có |

Tổng số lần thử trong một lượt bị giới hạn bằng số khoá của provider cộng 1 (để tránh vòng lặp vô hạn).

### 5.4 Ngân sách

`ai_budgets` (USD theo purpose) được kiểm tra trước lần thử đầu tiên, như hiện nay. Mỗi lần thử đều cộng chi phí
vào ngân sách. Chi phí của lượt thất bại do hết hạn mức có thể bằng 0 (tuỳ provider), nhưng phải ghi attempt để đếm.

### 5.5 Không có khoá nào: hiển thị lỗi thế nào

- Purpose có `provider` nhưng không có khoá `active` hoặc `cooling` quá hạn, và không có fallback: `no_available_key`.
  Ghi cảnh báo trong run, không chứa bí mật.
- Hiện tại `SqlLlmSettingsSource` bỏ qua purpose nếu provider không có credential và rơi về route mặc định. Hành vi này
  giữ nguyên cho trường hợp không có khoá nào trong `llm_keys` và không có env key.

## 6. Mã lỗi `last_error_code`

Chỉ lưu mã, không lưu thông báo từ provider (thông báo có thể chứa một phần khoá hoặc nội dung nhạy cảm).

| Mã | Ý nghĩa | Hiển thị cho admin |
|---|---|---|
| `invalid_key` | Khoá sai hoặc bị thu hồi | Khoá không hợp lệ. Thay khoá mới |
| `quota_minute` | Chạm giới hạn phút | Đang nghỉ tới {thời điểm} |
| `quota_day` | Hết hạn mức ngày | Hết hạn mức hôm nay, mở lại lúc {thời điểm} |
| `model_unavailable` | Model không dùng được với khoá này | Đổi model của khoá |
| `transient` | Lỗi mạng hoặc provider quá tải | Lỗi tạm thời, thử lại sau |
| `decrypt_failed` | Không giải mã được bí mật | Khoá hỏng. Nhập lại bí mật |
| `test_failed` | Gọi thử thất bại khi lưu | Hiển thị thông báo đã che bí mật |

## 7. Giao diện

Vị trí: màn **Cài đặt → Kết nối**, thêm mục "Kho key AI" phía trên bảng credential nền tảng quảng cáo. Mục "Mô hình
AI" không đổi ngoài việc hiển thị provider đã có khoá `active` trong dropdown. Provider không có khoá nào được đánh
dấu "chưa có key" và không chọn được.

### 7.1 Bảng khoá (DataTable, `layout="even"`)

Cột: **Nhà cung cấp** · **Tên** (cột `grow`, cắt chữ khi hết chỗ) · **Model** · **Khoá** (`••••abcd`) · **Trạng thái** ·
**Hôm nay** (số lượt / RPD) · **Lần kiểm tra cuối** · **Thao tác**.

Trạng thái hiển thị bằng nhãn và màu có ký hiệu, không chỉ bằng màu:

| Trạng thái | Nhãn | Ghi chú |
|---|---|---|
| active | Đang dùng | |
| cooling | Đang nghỉ đến {giờ} | Lý do lấy từ `last_error_code` |
| error | Lỗi | Hiển thị gợi ý từ mục 6 |
| inactive | Đã tắt | Mờ hàng, không tính vào lựa chọn |

### 7.2 Trạng thái cần có

- **Loading**: skeleton 3 hàng.
- **Empty**: "Chưa có khoá nào cho nhà cung cấp này" kèm nút "Thêm khoá". Nếu toàn kho trống, hiển thị cảnh báo:
  "Trợ lý AI chưa có khoá hoạt động; các purpose sẽ không chạy được."
- **Error** tải danh sách: thông báo và nút thử lại. Không ẩn bảng cũ nếu đã có dữ liệu.
- **Disabled**: nút Thử lại và Tắt bị khoá trong lúc đang gọi thử.
- **Validation** (form thêm khoá): tên trùng trong cùng provider, khoá để trống, model sai định dạng, hạn mức không
  phải số nguyên dương. Báo lỗi ngay dưới trường.
- **Hover, focus, active**: theo `ui-design-system`. Hàng bảng có focus ring khi điều hướng bằng bàn phím.

### 7.3 Form thêm khoá

Các trường: Nhà cung cấp, Tên, Khoá API (ô mật khẩu, không hiển thị lại sau khi lưu), Model (gợi ý theo provider, cho
phép nhập tự do), và với Claude thêm Base URL, Kiểu xác thực, Custom headers. Hạn mức nằm trong mục "Nâng cao",
mặc định đóng.

Nút "Kiểm tra" gọi `/llm-keys/test-draft`. Nút "Lưu" chỉ bật khi đã kiểm tra thành công, hoặc khi người dùng chọn
"Lưu dù chưa kiểm tra" và xác nhận (khoá vẫn được lưu với `status = active`, `last_tested_at = null`).

### 7.4 Nội dung không được xuất hiện

Bí mật, header có giá trị, phần thân lỗi từ provider. Kiểm tra bằng test: chuỗi bí mật không xuất hiện trong response,
log, hay `last_error_code`.

## 8. Quan sát và nhật ký

- Log có cấu trúc cho mỗi lượt: `purpose`, `provider`, `llm_key_id`, `attempt_no`, `outcome`, `latency_ms`. Không log
  bí mật hay nội dung prompt.
- Metric: số lượt theo khoá và outcome, số lần chuyển khoá trong một lượt, số lượt `no_available_key`.
- Màn Kết nối hiển thị số lượt hôm nay của mỗi khoá, đọc từ `llm_key_attempts`.

## 9. Mặc định hạn mức

Giá trị ban đầu, admin có thể sửa từng khoá:

- Gemini: lấy `freeTier` của model trong `gemini.ts` (`getModelSpec`).
- OpenAI: để admin nhập, mặc định RPM 60, TPM 150 000, RPD 10 000 cho đến khi có số liệu thật.
- Claude: RPM 50, TPM 400 000, RPD 5 000 (cùng mức với `feature-intake-portal`).

Các giá trị này chỉ dùng để chặn phía client sớm. Provider vẫn là nguồn sự thật: khi provider trả 429 thì cooldown theo
mục 5.3.

## 10. Kiểm thử

Unit (llm-gateway):
- Chọn khoá: bỏ khoá inactive, error, cooling chưa hết hạn; bỏ khoá chạm RPM/TPM/RPD; chọn theo tỷ lệ còn lại; hoà thì
  chọn khoá cũ hơn.
- Chuyển khoá: 429 phút chuyển khoá và đặt cooldown đúng retry-after; 429 ngày cooldown đến nửa đêm giờ Việt Nam;
  invalid key chuyển sang `error`; transient thử lại đúng khoá một lần rồi mới đổi khoá; model_unavailable không đổi khoá.
- Số lần thử không vượt số khoá + 1.
- Fallback sang provider khác khi hết khoá của provider chính.

Integration (Postgres):
- Migration sao chép đúng khoá từ `credentials`, không sao chép dòng đã `inactive`/`error`.
- Hai lượt đồng thời không vượt RPD trong sai lệch cho phép (xem mục 5.1).
- `DELETE` khoá không xoá `llm_key_attempts`.

API (e2e):
- Response không chứa bí mật, header có giá trị, hoặc `secret_enc`.
- Thêm khoá khi gọi thử thất bại: không có dòng mới trong DB.
- Đổi provider của khoá đã tạo: 400.
- Người không phải admin: 403.

Frontend:
- Bảng có đủ trạng thái loading, empty, error; nút bị khoá khi đang gọi thử.
- Form không lưu khi chưa kiểm tra, trừ khi xác nhận "lưu dù chưa kiểm tra".
- Không có chuỗi bí mật trong DOM sau khi lưu.

Visual QA: màn Kết nối ở 1440px, 800px và 390px. Ghi rõ đã kiểm tra những viewport nào trong báo cáo.

## 11. Dọn dữ liệu và vận hành

- Job hằng ngày xoá `llm_key_attempts` cũ hơn 30 ngày. Thống kê dài hạn lấy từ `ai_runs` như hiện nay.
- Khoá `cooling` đã quá `cooldown_until` được trả về `active` khi lần chọn kế tiếp đọc tới (không cần job).
- Gateway đọc `llm_keys` tối đa mỗi 60 giây, nên đổi khoá có hiệu lực trong vòng 1 phút, không cần khởi động lại.
- Khi `CREDENTIAL_ENCRYPTION_KEY` thiếu, ghi khoá trả 503 (như `credentials` hiện nay), đọc vẫn hoạt động.

## 12. Ngoài phạm vi và các điểm chưa chốt

Ngoài phạm vi: phân quyền khoá theo người dùng; tự động xoay khoá; đồng bộ hạn mức với tài khoản provider qua API;
dashboard chi phí theo khoá (chỉ có số lượt).

Cần chủ dự án quyết định trước khi triển khai:

1. Chấp nhận kho chung một cấp (không có khoá riêng theo người dùng) như mục 1 của ADR 0016?
2. Có cho phép "Lưu dù chưa kiểm tra" không, hay bắt buộc kiểm tra thành công?
3. Hạn mức mặc định OpenAI (mục 9) lấy từ đâu: gói tài khoản thật của dự án?
4. Ngày 00:00 giờ Việt Nam có khớp với ngày quota của Gemini và OpenAI không? Nếu không, mục 5.3 phải đổi theo
   múi giờ của provider.
5. Cột `llm_keys.model` có cần thiết không? Hiện `ai_purpose_settings` chọn model theo purpose, còn spec này ghi model
   trên từng khoá. Nếu cả hai cùng tồn tại, lượt gọi dùng model nào khi khác nhau? Đề xuất: model thuộc purpose, cột
   `llm_keys.model` chỉ là giá trị mặc định khi backfill và có thể bỏ ở migration sau.

## 13. Thứ tự triển khai

1. Migration bảng `llm_keys`, `llm_key_attempts`, và bước sao chép (mục 3.3, bước 1-2).
2. Module chọn khoá và chuyển khoá trong `llm-gateway`, kèm unit test (mục 5, 10).
3. Gateway đọc `llm_keys` có đường dự phòng (mục 3.3, bước 3).
4. API `/llm-keys` và test (mục 4, 10).
5. Màn Kết nối: Kho key AI (mục 7).
6. Dọn dẹp: migration xoá dòng LLM trong `credentials`, gỡ `DISTINCT ON` (mục 3.3, bước 4), sau khi chạy ổn định
   trên staging.

Mỗi bước là một PR riêng. Bước 6 không gộp với bước khác.
