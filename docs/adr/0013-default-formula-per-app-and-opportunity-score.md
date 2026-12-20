# Mỗi App có Formula Version riêng tự cấp, và Opportunity là điểm thứ hai bên cạnh Score

Trạng thái: Accepted (2026-12-17, theo auto-approve của chủ dự án). Bổ sung ADR 0004; không đổi cách tính Score.
Spec: `docs/specs/2026-12-17-campaign-evaluation-list.md`.

Bối cảnh. Job Evaluation chỉ chạy cho App và OS có Formula Version `active`. Không ai tạo Formula Version, nên dev DB có
8 App, 0 Formula Version, 0 Evaluation, và cột Label, Score, Gates của danh sách Campaign trống. Spec 7.5 có sẵn ngưỡng
mặc định, nhưng ngưỡng cứng 2,500 USD và 400 install không phù hợp với App chi vài chục USD mỗi tháng lẫn App chi hàng
chục nghìn.

Quyết định.

1. Khi chạy, nếu App có monetization mà App và OS chưa có version active, job tạo và kích hoạt một Default Formula
   Version trong cùng transaction với Evaluation (`created_by` NULL). Version tự cấp được thay như mọi version khác
   (Settings tạo version mới, kích hoạt thì version cũ thành retired). Không bao giờ sửa version đã có.
2. Trọng số theo monetization: iaa nặng revenue và acquisition, sub nặng retention, hybrid ở giữa.
3. Ngưỡng Spend và Install là trung vị của các Campaign đã chạy đủ ngày Gate G1, kẹp trong [50, 2,500] USD và [25, 400]
   install; thiếu mẫu thì dùng mọi Campaign có Spend, rồi mới tới mặc định spec. Chọn mẫu "đã chạy đủ ngày" vì trung vị
   của mọi Campaign bị đuôi dài Campaign test kéo về vài USD. Calibrate chỉ xảy ra lúc tạo version; một App thay đổi quy
   mô thì người dùng tạo version mới.
4. Opportunity = 0.5 Score + 0.3 Headroom + 0.2 Momentum, lưu ở `evaluations.opportunity`, NULL khi không có Score.
   Headroom là 100 trừ percent rank của Spend cửa sổ trong Peer Group, Momentum là tỷ lệ 3 ngày gần nhất có ROAS không
   giảm, bằng 0 khi `fatigued`. Opportunity không tham gia Gate hay Label.

Hệ quả. Mọi App có monetization đều có Label sau lần chạy Evaluation đầu. App chưa có monetization (vừa được phát hiện
từ Campaign, chưa ai gắn) tạm thời được đánh giá như iaa: doanh thu tính chỉ gồm ad revenue (ADR 0011) nên Score và
Gate đọc cùng số với danh sách Campaign. Khi admin gắn monetization, trọng số của Formula Version tạo sau đó mới đổi
theo; version đã tự cấp không bị sửa. Trọng số tự cấp là Builder call, chưa hiệu chỉnh với kết quả thật; cần xem lại
sau vài tuần dữ liệu. `evaluate` (data-core CLI) chạy Evaluation một lần cho một ngày mà không cần chờ event.
