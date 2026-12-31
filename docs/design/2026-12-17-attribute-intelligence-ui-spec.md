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

Thiết kế lại 2026-12-30: người xem phải biết mỗi con số lấy từ đâu và phần nào còn thiếu trước khi đọc bảng.

- Câu hỏi của tab, ngay dưới tiêu đề: "Creative có cùng một đặc điểm thì tiêu bao nhiêu và thu về bao nhiêu?".
- Dải nguồn số trên nền `wash`, 3 mục, mỗi mục có InfoTip và một dòng ghi chú đổi theo trạng thái:
  Spend từ Ad Platform | Đã xác định {Attribute} (% Spend) | Đã có Cohort từ Adjust (% Spend).
- Chọn Attribute: danh sách dọc 11 mục kèm % Spend đã xác định; khi vùng nội dung hẹp hơn `@4xl` thì thành select.
  Cạnh tên Attribute đang chọn có một câu nói nó là gì.
- Attribute mở đầu: Hook type; nếu Hook type chưa có giá trị nào thì Attribute được xác định nhiều nhất.
- Bảng (DataTable `layout="even"`): dòng đầu "Mức chung" là mốc so sánh, không bấm được; sau đó mỗi giá trị một dòng;
  "Chưa xác định" luôn ở cuối.
  Giá trị (`grow`) | Creative | Spend + thanh tỷ trọng mảnh | ROAS kèm mốc Cohort, ví dụ "ROAS D7" (dòng phụ coverage) |
  CPI | IPM | CTR | Hook Rate (chỉ khi lọc đúng 1 Ad Platform, nếu không ẩn cột). Tooltip của tiêu đề cột nói nguồn và
  cách tính. Sắp mặc định Spend giảm dần; cho sắp theo mọi cột số.
- ROAS của dòng so với "Mức chung": chấm màu nhỏ trước số (cao hơn ≥ 10% success, thấp hơn ≥ 10% destructive).
- Bấm một dòng → trang Creatives lọc sẵn `attribute=value` (bộ lọc Attribute đã có).
- Hook Timing hiện theo khoảng 0–1s, 1–2s, 2–3s, 3–5s, ≥ 5s, theo thứ tự thời gian thay vì theo Spend.
- Trạng thái: loading (skeleton 6 dòng), rỗng ("Chưa có Creative có Spend trong phạm vi này"), lỗi có Thử lại. Attribute
  chưa có giá trị nào → thay bảng bằng lời giải thích, nút sang Attribute được xác định nhiều nhất và nút mở danh sách
  Creative. Số còn thiếu hiện "—", tooltip nói đang chờ nguồn nào.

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
