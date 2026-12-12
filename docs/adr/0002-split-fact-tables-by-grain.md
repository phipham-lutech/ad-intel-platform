# Tách bảng fact theo độ chi tiết thay vì một bảng canonical

Blueprint gốc đặt Spend theo giờ và doanh thu Cohort (JSONB D0…D30) chung một dòng `canonical_fact_metrics`. Cách đó
cộng trùng doanh thu khi gộp theo giờ và trộn kết quả tính toán (`winner_status`, `creative_features`) vào dữ liệu nguyên
tử. Chúng tôi tách thành `fact_delivery_hourly` (số liệu Ad Platform theo Reporting Hour), `fact_cohort_daily` (Attributed
Install và doanh thu theo ngày cài đặt × Cohort Age) và nhóm bảng đánh giá riêng (`evaluations`, `label_history`,
`lift_results`, `creative_attributes`, `insights`…) cho mọi thứ suy ra.
