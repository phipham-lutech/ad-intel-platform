# EPIC-EVA — Đánh giá

Data Trust, Score, Gate, Label, Lift, phát hiện Orphan/Unmapped.

## EVA-001 — Data Trust: Coverage, Freshness, Revision Stability

**Mục tiêu:** Tính Data Trust theo §7.4 cho mỗi đối tượng trong cửa sổ đánh giá.

**Trong phạm vi:**
- SLA theo tier cấu hình được

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Golden: coverage 23/24 giờ = 95.83
- [ ] Freshness giảm tuyến tính về 0 tại 4×SLA
- [ ] Revision Stability kẹp 0–100

**Phụ thuộc:**
- CORE-006 (hard): Thư viện số
- CTR-002 (hard): Watermark, revisions

**File sở hữu:** `Backend/crates/data-core/src/eval/trust/**`
**Truy vết:** SPEC-7.4

## EVA-002 — Peer Group percentile + Score + chế độ platform-only

**Mục tiêu:** Tính Component Score bằng percentile trong Peer Group và Score theo Formula Version.

**Trong phạm vi:**
- Peer Group = App × OS × Ad Platform × Cohort Age chính × level
- Peer < 5 → Score NULL
- Platform-only: S_conv = TB percentile Link CTR, Hook Rate (nếu có), CT CVR; S_acq = Platform CPI; chia lại trọng số
- Retention thiếu → chia w_ret

**Ngoài phạm vi:** Gate/Label

**Tiêu chí chấp nhận:**
- [ ] Golden Peer < 5
- [ ] Không bao giờ trộn 2 Ad Platform trong một Peer Group (test)
- [ ] Tổng trọng số sau chia lại = 1

**Phụ thuộc:**
- CORE-006 (hard): Tích hợp với output của task này
- CTR-003 (hard): formula_versions

**File sở hữu:** `Backend/crates/data-core/src/eval/score/**`
**Truy vết:** SPEC-7.3, ADR-0004, SPEC-7.5

## EVA-003 — Gate + máy trạng thái Label + label_history

**Mục tiêu:** Kiểm 5 Gate và gán Label đúng thứ tự §7.5 (gồm fatigued), lưu lịch sử và lý do.

**Trong phạm vi:**
- Ngưỡng từ Formula Version
- Platform-only tối đa candidate

**Ngoài phạm vi:** Lập lịch

**Tiêu chí chấp nhận:**
- [ ] Golden fatigued 3 ngày
- [ ] fatigued + qua 5 Gate + accel không âm 3 ngày → winner
- [ ] Creative không có cohort không bao giờ winner
- [ ] Mỗi lần đổi Label có label_history.reason ghi Gate trượt

**Phụ thuộc:**
- EVA-001 (hard): Trust cho G4
- EVA-002 (hard): Score cho G5

**File sở hữu:** `Backend/crates/data-core/src/eval/label/**`
**Truy vết:** FR-EVA-03, SPEC-7.5

## EVA-004 — Job Evaluation hằng ngày

**Mục tiêu:** Chạy Evaluation cho mọi Campaign/Creative sau cohort.batch.completed, theo Formula Version active.

**Trong phạm vi:**
- Lắng nghe events, idempotent theo eval_date
- Ghi evaluations + inputs_hash

**Ngoài phạm vi:** Lift

**Tiêu chí chấp nhận:**
- [ ] Chạy lại cùng ngày không tạo bản ghi trùng
- [ ] Đổi Formula Version → Evaluation ngày sau ghi version mới

**Phụ thuộc:**
- EVA-003 (hard): Tích hợp với output của task này
- CORE-005 (hard): Rollup daily

**File sở hữu:** `Backend/crates/data-core/src/eval/job/**`
**Truy vết:** FR-EVA-02, FR-EVA-04

## EVA-005 — Lift + khoảng tin cậy Wilson, basis mmp/platform_only

**Mục tiêu:** Tính Win Rate và Lift theo Creative Attribute hiệu lực, kèm CI.

**Trong phạm vi:**
- n ≥ 20 mỗi phía; chỉ attribute confidence ≥ 0.9 hoặc manual
- basis platform_only coi candidate platform-only là thắng

**Ngoài phạm vi:** Insight text (AI-004)

**Tiêu chí chấp nhận:**
- [ ] Golden Lift + CI
- [ ] Mẫu < 20 → không có dòng
- [ ] Không trộn basis

**Phụ thuộc:**
- EVA-003 (hard): Label
- CRE-002 (hard): Attribute hiệu lực

**File sở hữu:** `Backend/crates/data-core/src/eval/lift/**`
**Truy vết:** FR-CRE-04, SPEC-7.7

## EVA-006 — Phát hiện Orphan & Unmapped Campaign → data_health_alerts

**Mục tiêu:** Cảnh báo dữ liệu không khớp để không âm thầm mất Spend/Install.

**Trong phạm vi:**
- Orphan: Install Adjust không khớp campaign
- Unmapped: campaign có Spend mà app_id NULL

**Ngoài phạm vi:** UI

**Tiêu chí chấp nhận:**
- [ ] Fixture campaign không app_id → 1 alert unmapped_campaign, không trùng khi chạy lại

**Phụ thuộc:**
- CORE-004 (hard): Fact
- CORE-003 (hard): Cohort

**File sở hữu:** `Backend/crates/data-core/src/health/**`
**Truy vết:** FR-EVA-05, SPEC-7.5b
