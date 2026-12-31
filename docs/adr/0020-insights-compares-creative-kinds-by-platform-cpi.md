# Insights so kiểu Creative bằng CPI do Ad Platform báo, không chờ ROAS

Trạng thái: Accepted (2026-12-31). [ADR 0014](0014-winning-pattern-ranks-creatives-instead-of-reusing-lift.md) vẫn đúng
cho Winning Pattern ở chi tiết Creative; màn Insights không còn dùng Winning Pattern.

Màn Insights phải trả lời được một câu: App này nên làm thêm Creative kiểu nào. Attribute Performance và Winning Pattern
trả lời bằng ROAS, mà ROAS cấp Creative cần Adjust trả số cấp Creative. Đến nay chưa có dòng Cohort nào gắn được với
Creative, nên hai bảng đó luôn trống phần quan trọng nhất. Spend và Installs do Ad Platform báo thì có đủ cho từng
Creative.

Vì vậy Insights dùng **Creative Cost**: với một App trên một Ad Platform, so Platform CPI của từng giá trị Creative
Attribute với Platform CPI chung của App.

- Chỉ so trong một Ad Platform, vì mỗi nơi tự ghi nhận Install theo cách riêng. Không chọn thì lấy Ad Platform có Spend
  lớn nhất.
- Chỉ so Creative đã tiêu từ 20 USD. Một kiểu cần ít nhất 5 Creative mới được kết luận.
- "Rẻ hơn" là CPI thấp hơn mức chung từ 10% **và** ít nhất một nửa số Creative của kiểu đó rẻ hơn mức chung; "đắt hơn" thì
  ngược lại. Điều kiện thứ hai để một Creative tiêu nhiều không quyết định thay cho cả nhóm.
- Màn hình luôn ghi đây là số của Ad Platform, không phải Adjust, và không nói gì về doanh thu.

Tab Insight & Lift chỉ hiện khi đã có Insight hoặc Lift.

## Phương án đã bỏ

- **Chờ có ROAS cấp Creative**: chưa biết khi nào Adjust trả được, trong khi Team UA cần quyết định hằng ngày.
- **Chia ROAS của Campaign xuống Creative theo Spend hoặc Installs**: ra một con số trông như thật nhưng chỉ là giả định.
- **Trộn CPI của nhiều Ad Platform**: chênh lệch khi đó có thể chỉ là khác cách ghi nhận Install.
- **Giữ hai tab cũ và thêm giải thích**: đã thử ngày 2026-12-30, người dùng hiểu từng con số nhưng vẫn không biết màn
  hình giải quyết việc gì.

## Hệ quả

- CPI thấp chưa chắc là Creative tốt: người chơi rẻ có thể không tạo doanh thu. Có ROAS cấp Creative rồi thì xem lại
  quyết định này.
- Country và mục tiêu Campaign chưa được tách, nên chênh lệch CPI có thể đến từ hai thứ đó. Màn hình ghi rõ điều này và
  khuyên thử vài Creative trước khi dồn Spend.
- Endpoint Attribute Performance và Winning Pattern vẫn còn. Winning Pattern còn dùng ở chi tiết Creative; Attribute
  Performance hiện không có màn hình nào gọi.
