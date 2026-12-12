# Biểu đồ chuỗi thời gian MVP dùng SeriesChart SVG tự viết thay vì ECharts

Trạng thái: Proposed, lệch spec §13 (Stack ghi ECharts), cần chủ dự án xác nhận.

Overview (Spend & ROAS D7), Cohort và Velocity của Campaign chỉ cần cột + đường, hai trục, vùng tô Cohort chưa đủ D7 và
đường tham chiếu. FE-003 dựng `SeriesChart` bằng SVG (React thuần) thay cho ECharts vì: màu lấy thẳng CSS token nên tự
đổi theo light/dark mà không cần theme ECharts riêng; luôn kèm bảng thay thế cho screen reader và Pending hiện đúng "—";
test jsdom kiểm được cột, vùng tô và bảng (ECharts vẽ canvas, jsdom không đọc được); không thêm vài trăm kB vào bundle.
Đánh đổi: không có zoom, brush, legend toggle, tooltip phức tạp. Màn cần biểu đồ khó hơn (Insights Lift có khoảng tin
cậy, heatmap Creative) vẫn dùng ECharts theo spec; khi đó gom `SeriesChart` vào `components/` hoặc thay bằng wrapper
ECharts dùng chung, không để hai cách vẽ cho cùng một loại biểu đồ.
