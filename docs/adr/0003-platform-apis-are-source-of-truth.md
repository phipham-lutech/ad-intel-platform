# API Ad Platform là nguồn sự thật; Ads Management chỉ là Enrichment Source qua API nội bộ

Nhiều Campaign được tạo thẳng trên Ad Platform, ngoài Ads Management. Vì vậy cấu trúc Campaign → Ad → Creative và mọi số
liệu đều kéo trực tiếp từ API Ad Platform, còn Attributed Install/doanh thu từ MMP; hệ thống phải chấm được Evaluation khi
không có Ads Management. Ads Management chỉ bổ sung Creative Attribute và ánh xạ Platform Media qua endpoint nội bộ chỉ
đọc, có phiên bản (`GET /internal/v1/creatives?updated_since=`), do AdIntel chủ động kéo. AdIntel giữ kho credential
riêng, không dùng chung với Ads Management.

## Considered Options

- **CDC / logical replication:** gắn chặt vào schema nội bộ của Ads Management, replication slot có thể làm đầy đĩa
  bên nguồn, phải mở cổng Postgres. Bị loại.
- **Event qua outbox:** an toàn nhưng phải dựng hạ tầng nhận event, xử lý trùng/sai thứ tự; quá nặng cho nhu cầu hiện tại.
- **Đọc chung DB hoặc dùng chung credential:** hai hệ thống sập kéo nhau. Bị loại.
