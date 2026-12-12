# AI chỉ gợi ý, chỉ đọc Evidence Pack, và luôn bị kiểm chứng bằng code

LLM (Gemini | OpenAI qua `LlmGateway`) không bao giờ đọc dữ liệu thô và không bao giờ đổi Label. Mỗi lần gọi, Rust dựng
Evidence Pack nhỏ (~1–3k token) với dữ kiện đánh mã `E1…En`; LLM trả JSON theo schema, mọi nhận định và hành động phải
trích `evidence_ids`, bắt buộc có bằng chứng ngược chiều, được phép trả `insufficient_evidence`. Code kiểm chứng sau đó:
mã bằng chứng tồn tại, con số khớp, kết luận không trái kết quả Gate; sai thì thử lại một lần rồi bỏ. Prompt không chứa
Label hiện tại hay ý kiến operator, không có giao diện chat tranh luận, để chống bịa và chống nịnh.
