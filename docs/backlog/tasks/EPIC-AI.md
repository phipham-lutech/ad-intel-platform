# EPIC-AI — AI layer

LlmGateway, Evidence Pack, verifier, Recommendation, Insight, AI attribute.

## AI-001 — LlmGateway: Gemini + OpenAI, cấu hình theo purpose, ngân sách, ai_runs

**Mục tiêu:** Một cổng gọi LLM có fallback, temperature thấp, JSON mode, theo dõi chi phí và ngân sách ngày.

**Trong phạm vi:**
- Interface LlmGateway.generate({purpose, input, schema}) → {output, usage}
- Adapter Gemini, OpenAI; cấu hình purpose → provider, model, fallback, temperature ≤ 0.2, prompt_version
- Ngân sách ngày theo purpose; hết → lỗi AI_BUDGET_EXCEEDED
- Ghi ai_runs

**Ngoài phạm vi:** Prompt nghiệp vụ

**Tiêu chí chấp nhận:**
- [ ] Provider chính lỗi 5xx → fallback, ai_runs ghi cả hai attempt
- [ ] Hết ngân sách → không gọi provider
- [ ] API key LLM không xuất hiện trong log

**Phụ thuộc:**
- FND-002 (hard): Tích hợp với output của task này
- CTR-003 (hard): ai_runs, ai_budgets

**File sở hữu:** `Backend/packages/llm-gateway/**`
**Truy vết:** FR-AI-04, FR-AI-05, SPEC-12

## AI-002 — Evidence Pack builder (Rust, /internal/evidence-pack)

**Mục tiêu:** Dựng gói dữ kiện nhỏ, đánh mã E1…En, không chứa Label hiện tại hay ý kiến người.

**Trong phạm vi:**
- Dữ kiện: chỉ số chính + percentile + window, kết quả Gate, xu hướng velocity/acceleration, ≤5 Insight confirmed liên quan
- Giới hạn ~3k token (ước bằng độ dài)

**Ngoài phạm vi:** Gọi LLM

**Tiêu chí chấp nhận:**
- [ ] Pack không có trường label (test schema)
- [ ] Cùng input → cùng evidence_pack_hash
- [ ] Pack vượt giới hạn → cắt bớt Insight trước, không cắt Gate

**Phụ thuộc:**
- EVA-003 (hard): Gate
- CTR-004 (hard): Contract evidence-pack

**File sở hữu:** `Backend/crates/data-core/src/http/evidence/**`
**Truy vết:** ADR-0005, SPEC-12

## AI-003 — Verifier + Recommendation (EVALUATION_EXPLAIN) + eval set

**Mục tiêu:** Recommendation có căn cứ: verifier quy tắc cố định, thử lại 1 lần, lưu kết quả; bộ eval ≥30 ca.

**Trong phạm vi:**
- POST recommendations {evaluation_id} (campaigns|creatives.request_recommendation), PATCH accept/reject
- Verifier: JSON schema, evidence_ids tồn tại, số khớp (dung sai làm tròn), cấm scale khi learning/underperform hoặc Gate ngoài G5 trượt, counter_evidence ≥1
- Eval harness chạy ≥30 Evaluation lịch sử, báo cáo theo prompt_version

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Output nêu số không có trong pack → rejected sau 1 lần thử lại
- [ ] verdict scale với Label learning → rejected
- [ ] Prompt gửi đi không chứa label hiện tại (test snapshot)

**Phụ thuộc:**
- AI-001 (hard): Gateway
- CTR-004 (hard): Contract output
- AI-002 (soft): Pack thật; trước đó dùng fixture
- IAM-003 (hard): Guard

**File sở hữu:** `Backend/apps/api/src/modules/ai/recommendations/**`, `Backend/packages/llm-gateway/src/verifier/**`, `Backend/tools/ai-eval/**`
**Truy vết:** FR-AI-01, ADR-0005

## AI-004 — Insight drafting (INSIGHT_DRAFT) + API duyệt Insight

**Mục tiêu:** Sau Evaluation hằng ngày, Lift nổi bật được diễn giải thành Insight proposed; operator confirm/retire.

**Trong phạm vi:**
- Queue ai-insights
- Statement có evidence (lift_results ids)
- GET insights, PATCH status (insights.review)
- Tự retire khi CI cắt 1

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Lift có CI chứa 1 → không tạo Insight
- [ ] Confirm ghi reviewed_by/at và audit

**Phụ thuộc:**
- AI-001 (hard): Tích hợp với output của task này
- EVA-005 (hard): Lift
- IAM-003 (hard): Guard

**File sở hữu:** `Backend/apps/workers/src/jobs/ai-insights/**`, `Backend/apps/api/src/modules/insights/**`
**Truy vết:** FR-AI-02

## AI-005 — AI gắn Creative Attribute (CREATIVE_ATTRIBUTES)

**Mục tiêu:** AI gắn attribute cho Creative đáng phân tích, mỗi identity một lần, theo ngưỡng tin cậy.

**Trong phạm vi:**
- Điều kiện: Spend ≥ $200 (cấu hình) hoặc Label candidate; chưa có attribute đủ tin cậy
- ≥0.9 áp dụng, 0.7–0.9 hàng chờ duyệt, <0.7 bỏ

**Ngoài phạm vi:** Băm khung hình

**Tiêu chí chấp nhận:**
- [ ] Creative đã phân tích không gọi lại
- [ ] Hết ngân sách → dừng, không lỗi hệ thống

**Phụ thuộc:**
- AI-001 (hard): Tích hợp với output của task này
- CRE-002 (hard): Bảng attribute
- CRE-001 (soft): Identity để không phân tích trùng

**File sở hữu:** `Backend/apps/workers/src/jobs/ai-attributes/**`
**Truy vết:** FR-AI-03
