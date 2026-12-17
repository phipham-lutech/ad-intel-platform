# Attribute Intelligence: spec màn hình

Ngày: 2026-12-17. Người dùng: Team UA (Media Buyer, UA Lead) và Team Mobile (product, creative). Nguồn: spec
`docs/specs/2026-12-17-creative-attribute-intelligence.md`, ADR 0014, GLOSSARY "Tri thức Creative".

Mọi phép chia ở `data-core`; frontend chỉ hiển thị. Số dùng `Metric/Measure` (pending hiện "—" kèm tooltip lý do).

## 1. Creative detail · panel Attribute (hàng 1, cột giữa)

Câu hỏi người xem: "Creative này có những đặc điểm gì, và mỗi đặc điểm đó đang làm ra tiền thế nào trong App?"

| Cột | Nội dung | Căn |
|---|---|---|
| Attribute | Tên (Format, Concept, Hook type, Hook Timing, Character, …) | trái, `grow` |
| Giá trị | giá trị + badge nguồn (AI/Naming/…) + chấm cam nếu confidence < 0.90; dấu ✓ nhỏ nếu là giá trị điển hình của Winning Pattern App | trái |
| Creative | số Creative trong App có cùng giá trị | phải |
| Spend | Spend cộng dồn của giá trị | phải |
| ROAS | ROAS cộng dồn; dòng phụ "phủ x%" khi ROAS coverage < 80% | phải |
| so với App | ROAS giá trị / ROAS App, dạng `×1.25`; ≥ 1.10 màu success, ≤ 0.90 màu destructive, còn lại muted | phải |

- Phạm vi số: App + OS của Campaign có Spend lớn nhất của Creative (hoặc App đang lọc), khoảng ngày đang chọn, Cohort
  Age như trang Creatives. Caption dưới tiêu đề: "Số của {App} · {khoảng ngày}".
- Giá trị trống: "—", các cột số để trống (không phải 0).
- Header: "x/11 có giá trị" + nút Sửa. Chế độ sửa giữ như hiện tại, ẩn các cột số khi sửa.
- Container < 36rem: ẩn cột Creative và "so với App"; < 28rem: ẩn cả Spend (còn Attribute, Giá trị, ROAS).
- Trạng thái: số đang tải → skeleton trong ô số; lỗi số → ô số "—" và một dòng lỗi nhỏ có "Thử lại" dưới bảng (bảng
  giá trị vẫn hiện).

## 2. Insights · tab

Thêm thanh tab dưới PageHeader, giữ trong URL (`?tab=`): **Attribute Performance** (mặc định) · **Winning Pattern** ·
**Insight & Lift** (nội dung hiện có). Bộ lọc toàn cục (App, OS, Ad Platform, khoảng ngày) áp cho mọi tab.

### 2.1 Attribute Performance (Team UA)

- Hàng điều khiển: chọn Attribute bằng segmented control 11 mục (cuộn ngang trên mobile); bên phải là tóm tắt phạm vi:
  "{n} Creative · Spend {x} · ROAS {y} (phủ {z}% Spend)".
- Bảng (DataTable `layout="even"`), một dòng mỗi giá trị, có dòng "Chưa xác định" luôn ở cuối:
  Giá trị (`grow`) | Creative | Spend + thanh tỷ trọng mảnh | ROAS (dòng phụ coverage) | CPI | IPM | CTR | Hook Rate (chỉ
  khi lọc đúng 1 Ad Platform, nếu không ẩn cột). Sắp mặc định Spend giảm dần; cho sắp theo mọi cột số.
- ROAS của dòng so với ROAS toàn phạm vi: chấm màu nhỏ trước số (cao hơn ≥ 10% success, thấp hơn ≥ 10% destructive).
- Bấm một dòng → trang Creatives lọc sẵn `attribute=value` (bộ lọc Attribute đã có).
- Hook Timing hiện theo khoảng 0–1s, 1–2s, 2–3s, 3–5s, ≥ 5s, theo thứ tự thời gian thay vì theo Spend.
- Trạng thái: loading (skeleton 6 dòng), rỗng ("Chưa có Creative có Spend trong phạm vi này"), lỗi có Thử lại, nhóm
  "Chưa xác định" chiếm > 50% Spend → banner info "Phần lớn Spend chưa có giá trị tin cậy cho {Attribute}".

### 2.2 Winning Pattern (Team Mobile)

- Cần đúng một App. Bộ lọc App = "Tất cả" → empty state "Chọn một App để xem Winning Pattern" kèm select App ngay
  trong panel.
- Hàng điều khiển: Ranking Metric (segmented: ROAS · Spend · IPM · CTR · Hook Rate), Spend tối thiểu (input số, mặc
  định $100), tóm tắt "Top {top_n} / {candidates} Creative theo {metric}".
- **Bảng pattern**, một dòng mỗi Attribute: Attribute | Giá trị điển hình (chip, hoặc "Không nổi bật") | Ở Top (x/top_n,
  %) | Ở toàn bộ (%) | Index (`×1.8`) | ROAS nhóm Top có giá trị. Mở rộng dòng → mọi giá trị, mỗi giá trị hai thanh
  ngang mảnh Top vs Toàn bộ.
- **Hook Timing**: một dải ngang 0–8s, hai khoảng p25–p75 (Top màu series-1, Toàn bộ xám) với chấm trung vị và số
  "Top: 1.5s (1.0–2.0s) · Toàn bộ: 2.5s (1.5–3.5s)".
- **Top Creative**: lưới thumbnail nhỏ (tối đa 12), mỗi ô tên rút gọn, giá trị Ranking Metric, Spend; bấm mở Creative.
- Ghi chú cố định dưới tiêu đề: "Mô tả, không phải kiểm định: so tỷ lệ ở Top Creative với toàn bộ Creative của App."
- Trạng thái: loading; `insufficient` → empty state nêu lý do + số ứng viên + nút "Xếp theo Spend" (khi metric ≠
  spend); lỗi có Thử lại.

## 3. Responsive

- ≥ 1280: như trên. 768–1279: bảng cuộn ngang với cột tên ghim; Top Creative 4 cột. < 768: segmented control cuộn
  ngang, Hook Timing xếp chữ dưới dải, Top Creative 2 cột.

## 4. Chưa giải quyết

- Detail API chưa trả `app_id` của Campaign: cần thêm vào `CreativeCampaign` để panel Attribute biết App.
- Giá trị catalog short drama là đề xuất, Team UA rà lại.
