# Kho key AI: nhiều key cho mỗi provider, chọn và chuyển key trong gateway

Trạng thái: Proposed (chờ chủ dự án xác nhận). Bổ sung ADR 0015 ở phần "một key cho mỗi provider"; không thay đổi
quy tắc chọn provider/model/effort theo purpose của ADR 0015.

## Bối cảnh

Từ ADR 0015, khoá provider (Gemini, OpenAI, Claude qua gateway) lưu trong `credentials`, và mỗi provider chỉ có một
khoá dùng được. Truy vấn nạp khoá của gateway dùng `DISTINCT ON (platform_code)` và `ORDER BY COALESCE(rotated_at,
created_at) DESC` ([Backend/packages/llm-gateway/src/runtime.ts](Backend/packages/llm-gateway/src/runtime.ts#L258-L262)),
nên khi có nhiều khoá đang `active` thì khoá mới nhất thắng, khoá còn lại bị bỏ qua lặng lẽ. Hệ quả:

- Không thể cộng hạn mức của nhiều khoá để tăng throughput, và khi một khoá chạm RPM/RPD thì mọi lượt gọi đều lỗi.
- Không có chuyển khoá tự động khi khoá bị thu hồi, hết hạn mức ngày hoặc lỗi tạm thời.
- Không có bộ đếm theo khoá (RPM/TPM/RPD), cooldown, hay nhật ký lượt gọi theo khoá để biết khoá nào đã tiêu hao.
- `credentials` đang dùng chung cho token của nền tảng quảng cáo (Meta, Google Ads, Adjust...) và khoá LLM. Gắn thêm
  logic pool vào bảng này làm lẫn ngữ nghĩa, và `DISTINCT ON` là chỗ phải bỏ.

Dự án `feature-intake-portal` đã giải quyết cùng bài toán với bảng `ai_keys` riêng, mã hoá AES-256-GCM, trạng thái
`active`/`inactive`/`cooling`/`error`, giới hạn RPM/TPM/RPD mỗi khoá, chọn khoá còn nhiều hạn mức nhất, và chuyển khoá
khi gặp lỗi hết hạn mức hoặc khoá không hợp lệ. Cơ chế đó được tham khảo ở đây, nhưng bộ đếm phút trong bộ nhớ của
dự án kia không dùng được cho ad-intel vì API và workers là hai tiến trình tách biệt.

## Quyết định

1. **Bảng riêng `llm_keys`** cho khoá LLM, tách khỏi `credentials`. Mỗi dòng là một khoá của một provider
   (`gemini`, `openai`, `anthropic`). Bí mật mã hoá AES-256-GCM bằng cùng cipher với `credentials`
   (`CREDENTIAL_ENCRYPTION_KEY`). Chỉ lưu `key_last4` để hiển thị. Khoá Claude lưu kèm base URL, kiểu xác thực và
   custom headers của chính khoá đó.

2. **Gateway chọn khoá, không phải purpose.** `ai_purpose_settings` vẫn chọn `provider`, `model`, `effort`,
   `fallback_*` như ADR 0015. Người dùng không chọn khoá theo purpose. Trong một provider, gateway chọn khoá theo
   thuật toán: bỏ khoá `inactive`/`error`/đang `cooling`, bỏ khoá chạm RPM/TPM/RPD trong thời điểm gọi, rồi chọn khoá
   còn tỷ lệ hạn mức ngày cao nhất.

3. **Chuyển khoá trong cùng provider trước khi chuyển sang fallback provider.** Lỗi hết hạn mức ngày đưa khoá vào
   cooling đến nửa đêm (giờ Việt Nam, để khớp với ngày quota của các provider), lỗi hết hạn mức phút cooling theo
   `retry-after` hoặc 60 giây, khoá không hợp lệ chuyển sang `error` và cần admin kiểm tra. Khi mọi khoá của provider
   đều không dùng được, gateway chuyển sang `fallback_provider` của purpose như hiện nay.

4. **Bộ đếm lưu trong Postgres**, không trong bộ nhớ tiến trình. RPM/TPM được đếm trong cửa sổ 60 giây trên bảng
   `llm_key_usage`, RPD đếm theo ngày. Ngân sách USD theo purpose (`ai_budgets`) không đổi và vẫn được kiểm tra trước
   mỗi lượt gọi.

5. **Một kho chung cho toàn hệ thống.** Ad-intel là công cụ nội bộ do admin quản lý, nên không có khoá riêng theo người
   dùng như `feature-intake-portal`. Đây là quyết định đơn giản hoá có chủ đích; nếu sau này cần phân quyền theo người
   thì mở ADR mới.

6. **Chuyển đổi không gián đoạn.** Khoá LLM hiện có trong `credentials` được sao chép sang `llm_keys` bằng migration
   một lần. Gateway đọc `llm_keys` trước; nếu bảng rỗng thì đọc đường cũ, để có thể triển khai từng bước. Sau khi xác
   nhận, các dòng LLM trong `credentials` bị xoá và `DISTINCT ON` được gỡ bỏ. Biến môi trường `GEMINI_API_KEY`,
   `OPENAI_API_KEY`, `LLM_GATEWAY_CONFIG_JSON` vẫn là đường dự phòng như ADR 0015.

## Hệ quả

- Thêm một bảng, một bảng nhật ký lượt gọi theo khoá, và một module pool trong `llm-gateway`. Gateway không còn nhận
  một secret cho mỗi provider mà nhận danh sách khoá.
- Đếm RPM/TPM qua Postgres tốn một lần ghi và đọc cho mỗi lượt gọi. Với lưu lượng hiện tại (purpose chạy theo lô,
  không phải chat realtime) chi phí này chấp nhận được. Nếu lưu lượng tăng, mới cân nhắc Redis và ghi lại trong ADR.
- Đổi hành vi chọn khoá làm kết quả khó so sánh giữa các lần chạy cũ và mới khi khoá khác nhau có hạn mức khác nhau.
  Lần chạy phải ghi `llm_key_id` để truy vết (áp dụng cùng nguyên tắc ghi effort/temperature của ADR 0015).
- Gateway tự chuyển khoá có thể làm tăng số lượt gọi cho một lần chạy. Phải ghi số lần thử trong nhật ký.
- Không còn khoá LLM trong `credentials`: mọi code đọc `credentials` cho `gemini`/`openai`/`anthropic` (màn Kết nối,
  workers) phải chuyển sang `llm_keys` trong cùng đợt triển khai.

## Phương án đã cân nhắc

- **Giữ `credentials` và bỏ `DISTINCT ON`, cho phép nhiều dòng `active`.** Đơn giản nhất về schema, nhưng lẫn khoá LLM
  với token nền tảng quảng cáo, và không có chỗ cho cooldown, hạn mức, nhật ký theo khoá.
- **Đếm hạn mức trong bộ nhớ như `feature-intake-portal`.** Không đúng với kiến trúc hai tiến trình của ad-intel.
- **Chọn khoá theo purpose trong ai_purpose_settings.** Tăng độ phức tạp của màn Mô hình AI mà không đem lại lợi ích
  rõ ràng; admin chỉ cần thêm khoá là đủ.

## Liên quan

- ADR 0015: provider, model, effort theo purpose.
- Spec: [docs/specs/2026-12-19-ai-key-pool-spec.md](docs/specs/2026-12-19-ai-key-pool-spec.md).
- Đối chiếu: `feature-intake-portal` (`lib/ai/keys.ts`, `lib/ai/pool.ts`, `lib/ai/poolDb.ts`, `lib/ai/crypto.ts`).
