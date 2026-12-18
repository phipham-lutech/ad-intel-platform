# Temperature hoặc effort tuỳ provider

Spec MVP §12 ghi "Temperature ≤ 0.2" cho mọi lần gọi AI. Từ API version `2026-10-21`, Anthropic Messages API trả 400 cho
mọi request có `temperature`, `top_p` hay `top_k`, và model Claude hiện hành điều khiển lượng suy luận bằng
`output_config.effort` (`low`, `medium`, `high`, `xhigh`, `max`) thay vì nhiệt độ
(`docs/research/2026-12-18-video-analysis-and-claude-gateway.md`, mục B2). Vì vậy quy tắc đổi thành: Gemini và OpenAI
giữ temperature ≤ 0.2 (mặc định 0.1); provider `anthropic` không bao giờ nhận temperature, mỗi purpose chọn effort
(mặc định `low` khi không chọn). Độ ổn định của câu trả lời Claude dựa vào JSON schema có `additionalProperties: false`,
effort thấp, verifier và eval set ≥ 30 mẫu, không dựa vào temperature.

Provider, model, effort và fallback của từng purpose chọn ở Settings và lưu trong `ai_purpose_settings`; khoá provider
(Claude qua gateway tương thích Anthropic: base URL, Bearer token, custom headers; Gemini; OpenAI) lưu mã hoá trong
`credentials`. API và workers đọc lại tối đa mỗi 60 giây, nên đổi không cần khởi động lại; env (`GEMINI_API_KEY`,
`OPENAI_API_KEY`, `LLM_GATEWAY_CONFIG_JSON`) chỉ còn là đường dự phòng. Prompt version và max tokens vẫn cố định trong
code vì chúng đi cùng nội dung prompt.

Giá: model trong danh mục có giá theo bảng trong `@adintel/llm-gateway` (Claude theo models overview 12/2026; Haiku 5.5
là giá "từ", nên `cost_usd` của nó là cận dưới). Model id ngoài danh mục do admin gõ được tính theo giá của model đắt
nhất trong danh mục, để ngân sách ngày chặn sớm thay vì chặn muộn.

Đánh đổi: không còn một núm chung cho cả ba provider, nên so sánh kết quả giữa provider phải ghi kèm effort hay
temperature của lần chạy; và gateway của người dùng phải chấp nhận `anthropic-version: 2026-10-21`.
