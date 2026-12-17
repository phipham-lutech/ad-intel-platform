# Design Decision Log

Record decisions that should remain consistent across future screens.

| Date | Area | Decision | Rationale | Scope | Status |
|---|---|---|---|---|---|
| 2026-12-13 | Typography | Be Vietnam Pro cho toàn UI | Hiển thị dấu tiếng Việt chuẩn, theo yêu cầu chủ dự án | Product-wide | Accepted |
| 2026-12-13 | Copy | Tối giản chữ trên UI: nhãn ngắn, ưu tiên icon + tooltip, không câu giải thích dài trên màn hình | Người dùng là chuyên gia UA, cần quét nhanh; yêu cầu chủ dự án | Product-wide | Accepted |
| 2026-12-13 | Language | UI tiếng Việt qua i18n; thuật ngữ kỹ thuật và tên chỉ số nền tảng giữ tiếng Anh (Spend, CPI, ROAS D7, Hook Rate) | Khớp thuật ngữ trong GLOSSARY.md và cách team đang nói | Product-wide | Accepted |
| 2026-12-13 | Color | Màu lấy từ logo công ty: #2F5EC4, #4D8BF3, #77C3FC, nền #F6F8FC; semantic token trong `foundations/color-system.md` | Nhận diện thương hiệu; contrast đã đo | Product-wide | Proposed |
| 2026-12-13 | Density | Compact-balanced: bảng 40px/13px, KPI & tiêu đề balanced | Chuyên gia UA quét so sánh nhiều dòng | Product-wide | Proposed |
| 2026-12-13 | Surface | Panel chỉ viền 1px, không shadow; shadow chỉ cho overlay; không card lồng card | Giảm nhiễu, theo design-principles Restraint | Product-wide | Proposed |
| 2026-12-13 | Data display | Pending hiện "—" kèm tooltip, không bao giờ hiện 0; Hook Rate chỉ hiện khi lọc 1 Ad Platform | Anti-goal trong spec | Product-wide | Accepted |
| 2026-12-13 | Layout | Tham chiếu bố cục: sidebar trái, filter bar, hàng KPI, chart + bảng (ảnh tham chiếu analytics dashboard) | Phù hợp dashboard dữ liệu dày | Product-wide | Proposed |
| 2026-12-13 | Charts | Chart chuỗi thời gian (cột + đường, 2 trục, vùng tô Pending) dùng `SeriesChart` SVG theo token; ECharts dành cho chart phức tạp (Lift CI, heatmap) | Theo theme token, có bảng thay thế, test được trong jsdom; xem ADR 0010 | Overview, Campaign detail | Proposed |
| 2026-12-14 | Login | Màn đăng nhập chia đôi theo feature-intake-portal: trái minh hoạ luồng Meta/Google/TikTok → AdIntel → Tổng quan, phải mảng `--brand-deep` có lưới, form tone inverse, nút pill | Đồng bộ trải nghiệm đăng nhập giữa các sản phẩm Lutech, theo yêu cầu chủ dự án | `/login` (kể cả bước 2FA); màn cài 2FA giữ `AuthLayout` | Accepted |
| 2026-12-14 | Brand | Tên sản phẩm hiển thị là "Ads Analytics" (wordmark LUTECH + dòng phụ ADS ANALYTICS); định danh kỹ thuật `adintel` giữ nguyên | Chủ dự án đổi tên; đổi định danh hạ tầng cần kế hoạch migrate riêng | Product-wide | Accepted |
| 2026-12-14 | Color, Layout | Đồng bộ giao diện với ads-management: bảng màu sáng, bo góc 12/8px, sidebar nổi chia nhóm có icon màu, nút thu gọn trên header, menu tài khoản ở góc phải, ô icon + nhóm ở đầu trang. Thay mục Color và Surface ngày 2026-12-13 | Hai sản phẩm LUTECH cùng một hệ nhìn | Product-wide | Accepted |
| 2026-12-14 | Account | Hồ sơ của tôi (`/profile`) chỉ gồm phần có API: thông tin tài khoản, 2FA, đổi mật khẩu; chưa có avatar, phiên đăng nhập, lịch sử đăng nhập | Không làm chức năng giả | `/profile` | Accepted |
| 2026-12-15 | Charts | `SeriesChart` bỏ 2 trục Y: mỗi đại lượng một pane xếp chồng chung trục X, chung crosshair và tooltip. Line mượt monotone (không vọt quá điểm thật), có dot ở mỗi điểm khi đủ chỗ, gắn số ở đỉnh, đáy và điểm cuối; mốc tham chiếu là nét đứt xám ghi tên và số. Màu chart lấy từ `--chart-series-*` và `--chart-negative`, đã qua validator CVD | Line ROAS bị chìm giữa cột Spend cùng tông xanh; điểm giao giữa 2 trục không mang nghĩa. Thay dòng Charts ngày 2026-12-13 | Overview, Campaign detail | Accepted |
| 2026-12-17 | Tables | Mọi bảng dữ liệu chia cột cân đối: lề trái cột đầu = lề phải cột cuối = 12px, phần trống còn lại chia đều thành khoảng giữa các cột (tối thiểu 24px, không trần), không cột nào hay khoảng sau cột cuối ôm phần thừa. Cột tên `grow` tối đa 480px, co tới 180px rồi cuộn ngang. Mặc định của `DataTable` (`layout="even"`) | Chủ dự án yêu cầu khoảng trắng giữa các cột bằng nhau và hai mép cân đối | Product-wide | Accepted |
| 2026-12-17 | Labels | Giá trị Label hiển thị viết hoa chữ cái đầu (Winner, Candidate, Learning, Fatigued, Underperform, Platform-only); trạng thái chưa có Label trước đó là badge "New" viền nét đứt | Đồng bộ thuật ngữ tiếng Anh, dễ quét | Product-wide | Accepted |
| 2026-12-17 | Charts | `--chart-series-3` đổi từ tím `#7c3aed` sang teal `#0d9488` | Tím và xanh `--chart-series-1` gần trùng: validator CVD ΔE 1.1 (protan), 12.1 với mắt thường; teal qua mọi kiểm tra all-pairs (CVD ≥ 8.6, mắt thường ≥ 17.1) | Mọi chart | Accepted |
| 2026-12-17 | Creative detail | Màn hình đầu ưu tiên Attribute: cột trái Preview, Platform Media, Phân tích AI; vùng chính 2 cột (Attribute + Evaluation / KPI 4×2 + chart theo ngày + Nguồn dữ liệu) khi rộng ≥ 48rem; Campaigns và Ads nằm dưới | Attribute là nội dung chính; người dùng muốn đọc hết thông tin trong một màn hình 1920×1080 | Creative detail | Accepted |

When a decision changes, add a new entry rather than silently rewriting history.
