# Sức khỏe dữ liệu: tiến độ đồng bộ theo Ad Account · spec màn hình

Ngày: 2026-12-19. Người dùng: Team UA và admin vận hành (kiểm tra pipeline mỗi sáng). Màn hình: `/data-health`.

Câu hỏi người xem: "Dữ liệu của từng tài khoản đã đến giờ nào, có trễ không, pipeline có đang chạy không?"

Hiện tại màn hình chỉ có Gap (giờ đang thiếu), Anomaly Hold và heatmap ok/pending theo giờ. Không có thời điểm dữ liệu
mới nhất, không có độ trễ, nên Gap = 0 có thể vẫn nghĩa là một tài khoản đã đứng yên nhiều giờ. "Cập nhật 17:20" là lúc
trình duyệt tải lại, không phải lúc dữ liệu được kéo về.

Nguồn số: `ingestion_watermarks` (kind `delivery`, status `ok`) — mỗi lần kéo thành công ghi `last_synced_at`. Không
dùng `ad_accounts.last_seen_spend_at`: cột đó do discovery ghi, không phản ánh dữ liệu đã vào fact.

## 1. Thanh tóm tắt (đầu panel mới)

Một dòng, ba số, không card:

| Ô | Nội dung |
|---|---|
| Đồng bộ gần nhất | thời điểm `last_synced_at` mới nhất trong phạm vi, ví dụ "17:05 19/12" |
| Trễ nhất | độ trễ lớn nhất trong phạm vi, ví dụ "3 giờ 10 phút · LT Games VN 01" |
| Đúng hạn | "41 / 44 tài khoản" |

Số trễ tính từ `now` tới cuối slot mới nhất đã ok (`reporting_date` + `reporting_hour` + 1 giờ, múi giờ UTC+7).

## 2. Bảng tiến độ theo tài khoản

Vị trí: ngay dưới thanh tóm tắt, trên Cảnh báo. DataTable `layout="even"`. Một dòng mỗi tài khoản đang theo dõi.

| Cột | Nội dung | Căn | Ghi chú |
|---|---|---|---|
| Tài khoản | nền tảng (caption uppercase) + tên | trái, `grow` | truncate, `title` đầy đủ |
| Dữ liệu đến | ngày giờ slot ok mới nhất, ví dụ "18/12 23:00" | phải, số | `num` |
| Đồng bộ gần nhất | `last_synced_at`, ví dụ "17:05 19/12" | phải, số | |
| Độ trễ | "2 giờ 14 phút" | phải, số | |
| Trạng thái | chấm + nhãn (xem bảng dưới) | trái | |

Trạng thái theo độ trễ (tính từ `last_synced_at`, không từ slot):

| Trạng thái | Điều kiện | Chấm | Nhãn |
|---|---|---|---|
| Đúng hạn | ≤ 1 giờ | success | Đúng hạn |
| Trễ | 1 giờ – 4 giờ | warning | Trễ |
| Rất trễ | > 4 giờ | destructive | Rất trễ |
| Chưa có dữ liệu | không có watermark ok | neutral | Chưa có dữ liệu |

- Sắp mặc định: độ trễ giảm dần, để tài khoản cần xem lên đầu. Cho sắp theo mọi cột.
- Lọc theo nền tảng dùng `FilterBar` toàn cục (`platform`), không thêm bộ lọc mới.
- Bấm dòng: mở tab Gap của cảnh báo lọc theo tài khoản (`ad_account_id`). Nếu chưa có cơ chế lọc theo tài khoản ở
  panel cảnh báo, dòng không có hành động (ghi rõ trong "Quyết định chưa chốt").
- Số độ trễ dùng `num`, không dùng màu cho cả dòng; chỉ chấm trạng thái mang màu.

## 3. Trạng thái

- **Loading**: 4 skeleton dòng trong bảng, thanh tóm tắt hiện "—".
- **Rỗng** (không tài khoản theo dõi trong nền tảng đã chọn): "Chưa có tài khoản đang theo dõi cho {nền tảng}".
- **Lỗi**: ErrorState trong panel với "Thử lại", bảng và thanh tóm tắt ẩn. Heatmap và cảnh báo không bị ảnh hưởng.
- **Một tài khoản chưa có watermark ok**: dòng hiện "—" ở ba cột số và nhãn "Chưa có dữ liệu" (không hiện 0).
- **Ngoài 60 phút nhưng chưa có lỗi**: vẫn hiện số bình thường; không tự động đổi sang lỗi.

## 4. Nhãn "Cập nhật"

Đổi "Cập nhật 17:20" thành "Tải lúc 17:20" để không bị hiểu là dữ liệu tươi. Trong `locales/vi/data-health.json`.

## 5. Responsive

- ≥ 1024px: đủ năm cột.
- 640–1023px: ẩn cột "Đồng bộ gần nhất"; giữ "Độ trễ" và "Trạng thái".
- < 640px: bảng cuộn ngang với cột Tài khoản được ghim (như `DataTable`); thanh tóm tắt xếp dọc.

## 6. Backend (phạm vi đã chốt)

Endpoint mới `GET /data-health/freshness?platform=`, đặt trong module `data-health`, quyền `data_health.view`:

```
items: [{
  platform, ad_account_id, ad_account_name,
  latest_ok_date, latest_ok_hour,     // slot ok mới nhất, null nếu chưa có
  last_synced_at                       // max(last_synced_at) của các slot ok, null nếu chưa có
}]
```

- Chỉ tài khoản `is_tracked`, chỉ `kind = 'delivery'`, `status = 'ok'`, gom theo `ad_account_id`. Tài khoản không có
  dòng ok vẫn trả về với hai trường null (LEFT JOIN từ `ad_accounts`), để bảng hiện "Chưa có dữ liệu".
- Phân trang theo cursor giống `gaps` (`limit`, `cursor`), sắp theo `ad_account_name`.
- Không đổi `AdAccount` hay `/ad-accounts`.

## Quyết định chưa chốt

1. Ngưỡng 1 giờ / 4 giờ là giả định. Cần đối chiếu với SLA tier trong spec MVP (mục Data Trust, "SLA của tier"). Hiện
   code không có hằng số SLA nào; tôi đặt tạm trong frontend và ghi rõ trong PR.
2. Dòng bảng có mở được tab Gap theo tài khoản không. Hiện panel cảnh báo chưa lọc theo `ad_account_id`. Tạm thời: không
   có hành động.
3. Tiêu chí "Đúng hạn" có dựa trên slot ok mới nhất thay vì `last_synced_at` không. Chọn `last_synced_at`: một giờ không
   có dữ liệu mới vẫn là pipeline đang chạy.

## Kiểm thử cần có

- Repository/API: tài khoản không có watermark trả null; tài khoản không tracked không xuất hiện; lọc platform; phân trang.
- Frontend: tính trạng thái theo ngưỡng (biên 60 phút và 240 phút); định dạng độ trễ; các trạng thái loading/rỗng/lỗi.
- Visual QA: desktop 1440px và mobile 390px, màn hình `/data-health`.
