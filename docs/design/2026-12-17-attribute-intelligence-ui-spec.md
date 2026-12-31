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

## 2. Insights

Thiết kế lại 2026-12-31 ([ADR 0020](../adr/0020-insights-compares-creative-kinds-by-platform-cpi.md)), thay hai tab
Attribute Performance và Winning Pattern. Một câu hỏi duy nhất: **"App này nên làm thêm Creative kiểu nào?"**

Bộ lọc App, Ad Platform và khoảng ngày áp cho cả màn. Mỗi App chỉ thuộc một OS nên bộ lọc OS không đổi kết quả.

### 2.1 Kiểu Creative

Đọc từ trên xuống, càng xuống càng chi tiết:

1. **Kết luận** (nền `wash`): tối đa 3 kiểu nên làm thêm, kèm "Rẻ hơn x%"; một dòng các kiểu đang đắt hơn; một dòng nói
   CPI do Ad Platform báo, không phải Adjust, không cho biết doanh thu. Không có kiểu nào rẻ hơn thì nói rõ vì sao: chưa có
   Install, chưa Creative nào đủ Spend, chưa có nhãn, chưa kiểu nào đủ 5 Creative, hoặc chưa kiểu nào khác biệt.
   Bên dưới là ba số có InfoTip: CPI chung của App | Installs | Creative được so.
2. **Bảng so từng kiểu** (DataTable `layout="even"`): Kiểu Creative (`grow`, dòng phụ là tên Attribute) | So với mức chung
   | CPI | Creative rẻ hơn (x / n) | Spend | Ví dụ (tối đa 3 thumbnail). Thứ tự: rẻ hơn, ngang, đắt hơn. Kiểu có dưới 5
   Creative ẩn sau nút "Xem thêm". Bấm một dòng → trang Creatives lọc sẵn `attribute=value` (trừ Hook Timing, vì trang
   Creatives lọc theo giây chứ không theo khoảng). Dưới bảng ghi các Attribute chưa có nhãn.
3. **Creative có CPI thấp nhất**: tối đa 12 ô, bấm mở chi tiết Creative. Vẫn dùng được khi chưa có nhãn nào.

- App có Spend trên nhiều Ad Platform: segmented control ở góc phải tiêu đề để đổi nơi so.
- Trạng thái: chưa chọn App → select App ngay trong panel; App không còn → chọn App khác; không có Spend → gợi ý khoảng
  ngày dài hơn và nút sang Ad Platform có Spend; loading → skeleton; lỗi → Thử lại. CPI trống hiện "—", không bao giờ là 0.

### 2.2 Insight & Lift

Chỉ hiện (`?tab=lift`) khi đã có ít nhất một Insight hoặc một dòng Lift. Chưa có thì không có thanh tab, và link
`?tab=lift` mở màn Kiểu Creative.

## 3. Responsive

- Ba số trong Kết luận xếp 3 cột khi vùng nội dung từ `@2xl`, hẹp hơn thì xếp dọc. Bảng cuộn ngang với cột tên ghim. Lưới
  Creative 2 cột trên mobile.

## 4. Chưa giải quyết

- Detail API chưa trả `app_id` của Campaign: cần thêm vào `CreativeCampaign` để panel Attribute biết App.
- Giá trị catalog short drama là đề xuất, Team UA rà lại.
