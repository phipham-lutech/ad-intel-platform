# Redesign brief: Ads Analytics

- Ngày: 2026-12-29 · Trạng thái: approved (chủ dự án duyệt prototype 2026-12-29, kèm ba thay đổi ở mục 1a)
- Prototype: `docs/design/prototype-2026-12-29/index.html` (mở thẳng bằng trình duyệt, số liệu giả)
- Yêu cầu chủ dự án: giao diện chỉnh chu, đẹp, cân đối và trẻ trung hơn. Đi cùng mô hình role
  `docs/specs/2026-12-29-role-levels-and-teams.md`.

## 1. Vấn đề đo được trên bản hiện tại (1440×900)

| Chỗ | Vấn đề |
|---|---|
| Header | Ô chọn App rộng ~420px làm bộ lọc rớt thành hai hàng; tiêu đề trang nằm ở hàng thứ ba |
| Cài đặt | 12 tab phẳng một hàng; bộ lọc App/OS/ngày vẫn hiện dù không có tác dụng |
| Tổng quan | Panel "Spend theo nền tảng" trống khoảng 60%; nhãn Break-even bị đường ROAS đè |
| Creative | Bảng tràn ngang; tên còn ~10 ký tự; thumbnail dính nhau; badge Platform-only lặp ở gần mọi dòng |
| Sức khỏe dữ liệu | Lưới KPI thừa một ô; việc cần xử lý và việc đã ổn có cùng độ nổi |
| Ma trận quyền | 12 cột hành động, phần lớn là "–"; tên quyền là key tiếng Anh |
| Đăng nhập | Mảng cong và blob không liên quan sản phẩm |

## 1a. Thay đổi khi duyệt

Bản làm thật theo prototype, trừ ba điểm sau. Chỗ nào prototype khác brief thì brief đúng.

1. Đầu trang không còn bộ lọc. Chỉ có tiêu đề, thông tin phụ và hành động chính.
2. Mỗi màn danh sách có bộ lọc đầy đủ ngay trên bảng: tìm, Label, App, OS, Ad Platform, khoảng ngày. Bộ lọc vẫn lưu trên
   URL. Creative có thêm lọc theo Attribute và giá trị.
3. Creative có bố cục giống Chiến dịch. Chi tiết Campaign giữ đủ thông tin đang có, chỉ đổi bố cục và style.

## 2. Hướng thiết kế

**Ý chính: khối của logo.** Logo LUTECH là các khối vuông xếp chồng. Khối đó thành ngôn ngữ chung: Score là 5 bậc khối
tăng dần, Gate là 5 ô, Spend theo ngày là cột khối, bốn cấp role là bốn bậc, màn đăng nhập là một dãy khối dựng thành
biểu đồ. Không gradient, không blob, không glassmorphism. Ngoại lệ duy nhất: năm ô số chính trong drawer Campaign.

- **Nền có màu, nội dung trên một tấm trắng.** Sidebar nằm thẳng trên nền xanh trời; toàn bộ nội dung nằm trên một tấm
  trắng bo 20px. Trong tấm trắng chia khu bằng khoảng trắng và đường kẻ, không bọc mỗi phần một card.
- **Một hàng đầu trang.** Tiêu đề, thông tin phụ và hành động chính chung một hàng 72px. Bộ lọc nằm trong màn, ngay trên
  dữ liệu mà nó lọc.
- **Màu trẻ hơn, có việc rõ ràng.** Xanh LUTECH giữ cho hành động và mục đang chọn. Vàng, san hô, bạc hà, hồng chỉ dùng
  cho avatar, Label và trạng thái.
- **Mật độ giữ nguyên.** Bảng 13px, dòng 48px, lề và khoảng cột theo quy tắc `layout="even"`.

## 3. Token

| Vai trò | Giá trị | Ghi chú |
|---|---|---|
| Nền | `#E4EDFF` | thay `#F7F8FB` |
| Tấm nội dung / khu phụ | `#FFFFFF` / `#F4F7FF` | |
| Chữ chính / phụ | `#101A3A` / `#56627F` | |
| Primary / soft | `#2547E8` / `#E3EBFF` | giữ primary |
| Nhấn | sky `#74C4FC`, sun `#FFC83D`, coral `#FF7A68`, mint `#3DD6A3`, pink `#FF9CCB` | chỉ làm nền, chữ trên đó là ink |
| Bo góc | tấm 20, khu 14, control 10, khối 3 | thay 12/8/4 |
| Chữ | Be Vietnam Pro; trang 24/700, khu 16/700, KPI 26/700, thân 14, bảng 13, nhãn 12 | bỏ cỡ 11 |

Màu biểu đồ giữ nguyên `--chart-series-*` và `--platform-*`.

## 4. Từng màn

- **Tổng quan:** dải 6 KPI đều nhau trên nền trắng có viền, không ô nào tô màu. Ngay dưới là một thanh ngang chia
  Spend theo Meta, TikTok, Google (50 khối, mỗi khối 2%, không có tiêu đề riêng), rồi biểu đồ Spend & ROAS D7 và bảng
  Đổi Label gần đây, mỗi phần một hàng hết bề rộng.
- **Chiến dịch:** bộ lọc đầy đủ, bảng ngay dưới, bấm dòng mở drawer, từ drawer mở được trang đầy đủ.
  Trong drawer, năm ô số chính có nền chuyển màu nhạt `--tint-*` sang trắng, chữ mực; sáu số phân phối nằm trong ô nền
  `--wash`. Cơ cấu doanh thu có ba hàng D0, D3, Dn; hàng D3 ghi rõ số ngày install đã đủ tuổi.
- **Creative:** giống Chiến dịch: bộ lọc đầy đủ, bảng, bấm dòng mở drawer. Dạng lưới hình là lựa chọn phụ.
  Drawer xếp số liệu, Attribute, rồi biểu đồ theo ngày; Platform Media hiện 5 cái mới nhất kèm nút "+n". Trang đầy đủ giữ
  bố cục ba cột và liệt kê hết.
- **Insight:** Insight chờ duyệt có khoảng tin cậy của Lift vẽ cạnh câu nhận định; Duyệt và Bỏ ngay trên dòng.
- **Sức khỏe dữ liệu:** việc cần xử lý thành hàng có nút trên nền trắng, chấm vàng hoặc đỏ cho mức độ; mục đã ổn gom một
  dòng; heatmap 48 giờ dùng xanh lá, xám, vàng và viền đỏ.
- **Cài đặt:** menu dọc chia 4 nhóm (Nguồn dữ liệu, Cách tính, Con người, Hệ thống); mục không có quyền thì không hiện.
- **Users, Nhóm, Roles:** avatar màu và chip role; mỗi Nhóm là một khu gồm Leader và thành viên; Roles là bốn bậc kèm bảng
  so sánh. Ma trận quyền còn 5 cột chuẩn và một cột quyền khác, tên tiếng Việt, ô không cấp được có ổ khóa.
- **Đăng nhập:** giữ bố cục và ảnh bên trái của bản trước, form trên mảng xanh đậm bên phải. Trang thiết lập 2FA dùng mảng
  xanh phẳng với dãy khối.

## 5. Responsive và truy cập

- ≥1280 đầy đủ; 1024–1279 sidebar chỉ icon; <1024 sidebar thành drawer, bộ lọc gom vào một nút, menu Cài đặt thành select.
- <640 bảng chỉ giữ 2–3 cột chính, ma trận quyền xếp thành từng khu vực, biểu đồ vẽ theo bề rộng máy để chữ không bị thu nhỏ.
- Focus ring 2px; mọi nút icon có nhãn; trạng thái luôn có chữ hoặc hình kèm màu; tôn trọng `prefers-reduced-motion`.

## 6. Quyết định được thay thế

- Thay dòng 2026-12-14 "đồng bộ giao diện với ads-management": hai sản phẩm sẽ khác nhau cho tới khi ads-management đổi theo.
- Thay dòng 2026-12-14 "Login" (mảng cong) và phần Surface của 2026-12-13.
- Đã ghi vào `.claude/design-knowledge/decisions/DECISION-LOG.md` ngày 2026-12-29.

## 7. Cần kiểm khi làm thật

- Dữ liệu thật có tên Campaign dài 80 ký tự trở lên, nhiều giá trị Pending và 200+ Creative.
- Lưới Creative tải nhiều thumbnail, cần lazy-load.
- Ma trận quyền phải giữ đủ 31 key và các test Step-up hiện có.
