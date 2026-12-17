# Winning Pattern xếp hạng Creative theo Ranking Metric, không dùng lại Lift

Lift so tỷ lệ winner nên cần Evaluation, mà Evaluation cấp Creative chỉ có khi Adjust trả Attributed Install cấp Creative
và đủ ≥ 20 Creative mỗi phía; với phần lớn App (nhất là short drama chạy Meta) điều kiện này hiếm khi đạt, nên Lift gần
như luôn trống. Winning Pattern vì vậy chọn Top Creative trong từng App bằng Ranking Metric (mặc định ROAS, đổi được sang
Spend, IPM, CTR, Hook Rate) trên khoảng ngày đang xem, rồi so tỷ lệ mỗi giá trị Creative Attribute ở Top Creative với
toàn bộ Creative của App. Đổi lại, Winning Pattern là mô tả, không phải kiểm định thống kê: UI luôn ghi số Creative mỗi
phía và Ranking Metric đã dùng, và không gọi kết quả là Lift. Lift giữ nguyên định nghĩa cũ cho khi Evaluation đủ dày.
