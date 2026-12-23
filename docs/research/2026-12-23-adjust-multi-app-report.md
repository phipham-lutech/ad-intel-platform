# Adjust Report Service với nhiều app token trong một call

Ngày đo: 2026-12-23, khoảng 09:30–10:45 UTC+7. Đây là Task 0 của
[plan nhịp kéo và gộp app Adjust](../plans/2026-12-23-queue-cadence-and-adjust-batching.md). Kết quả quyết định
`MAX_APPS_PER_CALL`, `MAX_APP_DAYS` và `COUNTRY_SLICE_DAYS` trong `Backend/apps/workers/src/pullers/adjust/plan.ts`
([ADR 0017](../adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md)).

## Tóm tắt

1. **Có `app_token` trên mọi row.** Với `dimensions=day,app_token,os_name,campaign_id_network`, mọi row của call gộp
   (20, 50 và 285 app) đều có `app_token`, và không có token nào nằm ngoài `app_token__in`. Cắt response theo app là
   an toàn.
2. **Cảnh báo: Adjust lặng lẽ bỏ token không đọc được.** Một token không hợp lệ gọi riêng thì bị trả **400**
   (`Invalid app tokens`). Cùng token đó nằm trong nhóm 20 app thì Adjust trả **200**, bỏ token đó đi, trả đủ số của 19
   app còn lại và không có cảnh báo nào. Đường lui "nhóm bị từ chối thì gọi lại từng app" của pull handler **không
   bao giờ chạy** trong trường hợp này, và app bị bỏ sẽ nhận Raw Payload rỗng cho mọi ngày. Xem
   [Câu 2](#câu-2-token-không-đọc-được-trong-nhóm).
3. **Thời gian phản hồi đi theo số row, không theo số app.** Khoảng 0.2–0.3 ms mỗi row cộng vài giây cố định. Nhưng
   Adjust có độ trễ phía server không đoán trước được: cùng call 50 app × 1 ngày lần đầu mất 62 giây, lần sau 10 giây.
4. **Ngân sách app-ngày cũ (160) quá lớn với các app đông campaign.** 20 app nặng nhất × 8 ngày mất 25 giây, 3 app ×
   53 ngày mất 28 giây. By-country còn chậm hơn nhiều: 3 app × 14 ngày mất 64 giây (312 MB), 7 app × 8 ngày chạy quá
   90 giây. Một app nặng nhất × 14 ngày by-country đã mất 28 giây.
5. **Khuyến nghị:** `MAX_APPS_PER_CALL = 50` (giữ), `MAX_APP_DAYS = { cohort: 80, skan: 96, cohort_country: 8 }`,
   `COUNTRY_SLICE_DAYS = 7`. Đã áp dụng vào code.
6. **Tần suất cập nhật cohort:** tài liệu Adjust không nêu con số nào. Đo được số T-1 vẫn đổi giữa hai call cách nhau
   10 giây, tức gần real-time.

## Phương pháp

- Script Node 26 (`fetch` thuần) đặt trong `$TMPDIR`, không commit. Token API dev lấy từ DB local (bảng
  `credentials`, `platform_code = 'adjust'`, `status = 'active'`), giải mã AES-256-GCM bằng
  `CREDENTIAL_ENCRYPTION_KEY` giống `PgAdjustCredentialStore`. Token chỉ nằm trong bộ nhớ của tiến trình, không in ra,
  không ghi file; mọi body lỗi được lọc token trước khi ghi lại.
- App token lấy từ `adjust_app_map` (285 token: 273 Android, 12 iOS). Trong file này app được gọi theo nhãn `A000`…
  `A284` là thứ tự sort theo token, đúng thứ tự `groupApps` dùng.
- Tham số đúng như `reportParams` / `skanParams` của `platform-clients`: `utc_offset=+07:00`,
  `iap_revenue_mode=GROSS_100`, metric `installs, clicks, impressions, ad_revenue` và
  `ad_revenue_total_dN, revenue_total_dN, subscription_revenue_total_dN` với N = 0, 1, 3, 7 (`mmp_hot`) hoặc 0, 1, 3, 7,
  14, 30 (`cohort_maturity`); by-country thêm dimension `country_code`.
- Chỉ GET `reports-service/report` và một lần `reports-service/filters_data` (endpoint `listApps` của client dùng).
  Tổng cộng **26 call**, tuần tự, nghỉ 3 giây giữa hai call, không gặp 429.
- Để đo trường hợp xấu nhất, phần lớn call dùng các app **nặng nhất** (xếp theo installs T-7..T-1 bằng một call nhẹ
  `dimensions=app_token&metrics=installs` trên cả 285 app). Thời gian tính tới khi đọc hết body.
- Một call (số 26) đo một nhóm thật theo thứ tự token để đối chiếu với mô phỏng. Đợt 4 call cuối bị người dùng dừng
  giữa chừng; chỉ call đầu tiên của đợt đó đã chạy xong, 3 call còn lại (A201 × 53 ngày, nhóm maturity 3 app xấu nhất
  theo token, A201 by-country × 8 ngày) **không chạy**.

## Kết quả thô

`ms` là thời gian tới khi đọc hết body; `app có row` là số app trong `app_token__in` có ít nhất một row.

| # | Call | Status | ms | Row | Body (MB) | App có row |
|---|---|---|---|---|---|---|
| 1 | `filters_data` (danh sách app API token thấy) | 200 | 5,415 | — | 2.69 | 285/285 app map đều thấy |
| 2 | Installs theo app, 285 app × T-7..T-1 (chọn app nặng) | 200 | 1,072 | 269 | 0.01 | 269/285 |
| 3 | Cohort 20 app nặng × T-1 | 200 | 6,342 | 12,823 | 7.02 | 20/20 |
| 4 | Cohort 1 token giả × T-1 | **400** | 1,448 | — | 0.00 | — |
| 5 | Cohort 19 app nặng + 1 token giả × T-1 | **200** | 7,359 | 12,750 | 6.97 | 19/20 |
| 6 | Cohort 50 app nặng × T-0 | 200 | **62,216** | 14,031 | 7.68 | 50/50 |
| 7 | Cohort 20 app nặng × T-7..T-0 | 200 | 25,110 | 97,980 | 53.62 | 20/20 |
| 8 | Cohort 3 app nặng × 53 ngày (T-60..T-8, maturity) | 200 | 27,656 | 86,144 | 63.77 | 3/3 |
| 9 | Country 1 app nặng nhất × 14 ngày (maturity) | 200 | 28,116 | 104,083 | 78.28 | 1/1 |
| 10 | Country 3 app nặng × 14 ngày (maturity) | 200 | 64,485 | 414,137 | 312.29 | 3/3 |
| 11 | Country 7 app nặng × T-7..T-0 | timeout 90 s | 90,009 | — | — | — |
| 12 | Cohort 50 app nặng × T-1 | 200 | 12,510 | 20,953 | 11.45 | 50/50 |
| 13 | Cohort 20 app nặng × T-0 | 200 | 6,509 | 8,488 | 4.65 | 20/20 |
| 14 | Cohort 50 app nặng × T-0 (lặp lại #6) | 200 | 10,476 | 14,091 | 7.71 | 50/50 |
| 15 | Cohort 10 app nặng × T-7..T-0 | 200 | 16,553 | 72,509 | 39.67 | 10/10 |
| 16 | Cohort 1 app nặng nhất (A035) × 53 ngày (maturity) | 200 | 6,803 | 22,437 | 16.59 | 1/1 |
| 17 | Cohort 285 app × T-1 (toàn bộ) | 200 | 13,768 | 25,658 | 14.00 | 254/285 |
| 18 | Installs theo `app_token,currency_code` × T-1 | 200 | 998 | 246 | 0.02 | 246/285 |
| 19 | Country 1 app nặng nhất × T-7..T-0 | 200 | 6,558 | 57,639 | 32.41 | 1/1 |
| 20 | Country 1 app nặng nhất × 7 ngày (maturity) | 200 | 7,703 | 48,741 | 36.65 | 1/1 |
| 21 | Country 1 app hạng 20 × 14 ngày (maturity) | 200 | 1,707 | 6,601 | 4.97 | 1/1 |
| 22 | SKAN 12 app iOS × T-7..T-0 | 200 | 13,222 | 317 | 0.05 | 2/12 |
| 23 | `app_token,currency` × T-1, 3 metric tiền | 200 | **32,673** | 252 | 0.03 | 252/285 |
| 24 | Cohort 50 app nặng × T-1 (so sánh tiền tệ) | 200 | 8,692 | 20,954 | 11.45 | 50/50 |
| 25 | Như #24, thêm `currency=USD` | 200 | 9,247 | 20,953 | 11.45 | 50/50 |
| 26 | Cohort 20 app liền nhau theo token (nhóm thật nặng nhất) × T-7..T-0 | 200 | 9,780 | 40,535 | 22.16 | 19/20 |

Số row mỗi app mỗi ngày (T-1, call #17): tổng 25,658 row cho 285 app; app nhiều row nhất 1,713 (A201), top 10 từ 739
tới 1,713; 31 app không có row nào. Row nhiều hay ít đi theo số campaign của app, không theo installs: app nhiều
installs nhất (A035) chỉ có 483 row.

## Câu 1: `app_token` trên từng row

Có. Ở mọi call cohort và SKAN gộp (#3, #5, #7, #12, #15, #17, #22, #26), số row thiếu `app_token` là 0 và số token
ngoài `app_token__in` là 0. Key của row: `day, app_token, os_name, campaign_id_network` rồi tới các metric. Call #17
gửi cả 285 token (URL khoảng 3.7 KB) vẫn chạy bình thường.

Body của call gộp có thêm `data_warnings`, `currencies`, `immature_cohorts`, `debug` cạnh `rows` và `totals`.

## Câu 2: token không đọc được trong nhóm

Cả 285 token trong `adjust_app_map` đều nằm trong danh sách `filters_data` của API token dev (call #1), nên **không có
token thật nào mà API token không đọc được**. Phép thử dùng một token **tổng hợp** 12 ký tự ngẫu nhiên.

| Tình huống | Kết quả |
|---|---|
| Token giả gọi riêng (#4) | 400, `{"error_code":"request_error","error_desc":"Invalid app tokens. No apps matching the given app filters combination loc=app_tokens", ...}` |
| 19 app thật + token giả (#5) | 200, 12,750 row của đúng 19 app. `data_warnings` chỉ có `multiple_currencies`, không nhắc gì tới token bị bỏ |

12,750 = 12,823 (call #3) − 73 (số row của app bị thay ra), tức 19 app còn lại nhận đúng số của mình.

Chưa thử được token thật của một tài khoản Adjust khác. Nhiều khả năng Adjust xử lý giống token không tồn tại (filter
không khớp app nào), nhưng điều này **chưa xác minh**.

### Hệ quả cho pull handler

`fetchGroup` trong `pull-handler.ts` chỉ gọi lại từng app khi cả call gộp ném `ADJUST_REQUEST_REJECTED` hoặc
`ADJUST_TOKEN_REJECTED`. Adjust lại trả 200, nên:

- Đường lui gọi lại từng app không chạy, `rejected` luôn rỗng. Cách chia đôi nhóm khi lỗi (đã bàn cho Task 6) cũng
  không chạy, vì không có lỗi nào.
- `sliceReport` tạo payload rỗng cho mọi ngày của app vắng mặt ("empty days included"), nên ngày đó được ghi là đã kéo
  và không có số. App mất quyền đọc trông giống hệt một app không có install.
- Gọi riêng thì Adjust trả 400, handler đổi thành `ADJUST_REQUEST_REJECTED` và job thất bại không retry. Kết quả của
  cùng một app phụ thuộc vào việc nó đi một mình hay đi theo nhóm.

Cần sửa code, **chưa làm trong task này**:

1. Trước khi chia nhóm, lấy giao của các app được theo dõi với danh sách app mà API token thấy (`listApps`, chính là
   `filters_data` mà `syncApps` đã gọi ở tick `mmp-today`; cache theo tick là đủ). App không có trong danh sách thì
   không vào nhóm nào, được trả về như `rejected` và không bao giờ nhận payload rỗng.
2. Trong handler, một token có trong `accountIds` nhưng không có row nào trong cả khoảng ngày thì đối chiếu lại với
   danh sách đó trước khi publish payload rỗng. Token đã biến mất khỏi danh sách thì tính là bị từ chối.
3. Đổi 400 `Invalid app tokens` khi gọi một app thành lý do riêng (app không đọc được), để tách nó khỏi lỗi tham số
   thật của request.

## Câu 3: thời gian phản hồi và số row

Các phép đo yêu cầu (đều trên app nặng nhất, là trường hợp xấu):

| Trường hợp | Profile | ms | Row | MB |
|---|---|---|---|---|
| Cohort 50 app × 1 ngày (T-0) | mmp_hot | 62,216 lần đầu; 10,476 lần lặp | 14,031 | 7.7 |
| Cohort 50 app × 1 ngày (T-1) | mmp_hot | 12,510 / 8,692 / 9,247 | 20,953 | 11.4 |
| Cohort 20 app × 8 ngày | mmp_hot | 25,110 | 97,980 | 53.6 |
| Cohort 3 app × 53 ngày | cohort_maturity | 27,656 | 86,144 | 63.8 |
| Country 1 app × 14 ngày | cohort_maturity | 28,116 | 104,083 | 78.3 |
| Country 3 app × 14 ngày | cohort_maturity | 64,485 | 414,137 | 312.3 |
| Country 7 app × 8 ngày | mmp_hot | quá 90,000 | — | — |

Đo thêm để chọn ngân sách: cohort 10 app × 8 ngày 16.6 s; cohort 1 app × 53 ngày 6.8 s; country 1 app × 8 ngày
6.6 s; country 1 app × 7 ngày 7.7 s; SKAN 12 app × 8 ngày 13.2 s.

Nhận xét:

- Phần lớn thời gian đi theo số row và cỡ body, khoảng 0.2–0.3 ms mỗi row. Cohort `cohort_maturity` có 18 metric tiền
  thay vì 12, nên mỗi row nặng hơn.
- Phía Adjust có độ trễ không liên quan cỡ response: #6 mất 62 s rồi #14 cùng tham số mất 10 s; #23 chỉ 30 KB mà mất
  33 s; SKAN 47 KB mất 13 s. Không ngân sách nào bảo đảm tuyệt đối dưới 20 s. Retry của BullMQ phải lo các lần chậm bất
  thường.
- Nhóm thật đi theo thứ tự token nên trộn app nặng và nhẹ. Mô phỏng bằng số row mỗi app của call #17 cho nhóm 20 app ×
  8 ngày nặng nhất khoảng 38–43 nghìn row; call #26 đo nhóm đó được 40,535 row, 9.8 s. Mô phỏng khớp, nhưng nhóm sẽ
  đổi khi thêm hay bớt app, nên ngân sách được chọn theo trường hợp các app nặng dồn vào một nhóm.
- Body lớn cũng là chi phí: worker giữ cả body trong bộ nhớ và lưu Raw Payload. 20 app × 8 ngày là 54 MB, country 3
  app × 14 ngày là 312 MB.

## Câu 4: tần suất cập nhật số cohort của Report Service

Tài liệu công khai của Adjust **không nêu** Report Service cập nhật số cohort bao lâu một lần:

- [Report Service API](https://dev.adjust.com/en/api/rs-api/): chỉ nói rate limit tính theo IP nguồn, không nói độ
  tươi của dữ liệu.
- [Reports endpoint](https://dev.adjust.com/en/api/rs-api/reports/): tham số `cohort_maturity`, `immature` "displays
  current values of cumulative metrics for all cohorts, including immature cohorts", `mature` trả 0 cho cohort chưa
  đủ tuổi. Filter `currency` là "Currency used for conversion of money related metrics". Không có chu kỳ cập nhật.
- [Rate limits](https://dev.adjust.com/en/api/rs-api/rate-limits/): 50 request/giây và burst 100 cho mỗi IP nguồn;
  vượt thì 429. Không nói gì về độ tươi.
- [How cohorts work](https://help.adjust.com/en/article/how-cohorts-work): cohort immature "shows the accumulated data
  so far for the cohort period". Không có chu kỳ cập nhật.

Quan sát thực tế: client không gửi `cohort_maturity`, và Adjust trả số immature (T-1 đã có `ad_revenue_total_d0`, kèm
`immature_cohorts` liệt kê từng metric và các ngày chưa đủ tuổi). Hai call #24 và #25 cách nhau khoảng 10 giây cho
installs lệch 1–3 và `ad_revenue` lệch tới 0.085 USD ở cùng ngày T-1, tức số vẫn đổi theo phút. Nhịp T-0 15 phút và
T-1..T-7 mỗi giờ không bị giới hạn bởi độ tươi của Adjust.

## Phát hiện phụ: cảnh báo nhiều đơn vị tiền tệ

Call gộp nhiều app trả `data_warnings` `multiple_currencies` và `currencies: ["USD","VND"]`. Đã kiểm tra:

- Thêm `currency=USD` (#25) cho cùng 50 app (#24): cảnh báo biến mất, và tổng installs / `ad_revenue` /
  `revenue_total_d0` / `ad_revenue_total_d0` của từng app chỉ lệch ở mức số đang chạy (xem Câu 4), không có app nào lệch
  theo tỷ giá VND.
- Dimension `currency` trên cả 285 app (#23) chỉ ra `US Dollar`.

Vậy số tiền trả về hiện đều là USD, gộp app không làm lệch tiền. Nên gửi `currency=USD` tường minh như bảng tham số ở
[research doanh thu thực nhận](2026-12-15-net-revenue-by-monetization.md) đã ghi (client hiện chưa gửi), để bỏ cảnh báo
và không phụ thuộc cấu hình tiền tệ của từng app. Chưa sửa trong task này.

## Khuyến nghị

Ngưỡng: call chậm nhất trên các app nặng nhất ở quanh 20 giây, một phần ba timeout 60 giây của client.

| Hằng số | Trước | Sau | Lý do (số đo) |
|---|---|---|---|
| `MAX_APPS_PER_CALL` | 50 | 50 | 50 app × 1 ngày: 8.7–12.5 s (một lần 62 s, lặp lại 10.5 s); 285 app × 1 ngày 13.8 s |
| `MAX_APP_DAYS.cohort` | 160 | 80 | T-0: 50 app (8.7–12.5 s). T-7..T-0: 20 → 10 app (25.1 s → 16.6 s). 53 ngày: 3 → 1 app (27.7 s → 6.8 s) |
| `MAX_APP_DAYS.skan` | 160 | 96 | 12 app iOS × 8 ngày trong một call, 13.2 s; giữ đúng cỡ đã đo |
| `MAX_APP_DAYS.cohort_country` | 14 | 8 | Vẫn 1 app mỗi call cho 8 ngày (6.6 s) và lát 7 ngày (7.7 s). Gộp 3 app × 14 ngày mất 64 s, 7 × 8 quá 90 s |
| `COUNTRY_SLICE_DAYS` | 14 | 7 | App nặng nhất: 14 ngày 28.1 s, 7 ngày 7.7 s |

Ghi chú:

- Lát by-country cuối của khoảng ngày ngắn hơn 7 ngày (ví dụ 4 ngày của T-60..T-57) có chỗ cho 2 app mỗi call theo
  ngân sách 8 app-ngày. Như vậy vẫn nằm trong cỡ đã đo.
- App có nhiều row nhất (A201, 1,713 row mỗi ngày ở T-1) chưa được đo riêng vì đợt call đó bị dừng. Ước theo số row,
  1 app × 53 ngày khoảng 80 nghìn row, tức khoảng 20–25 giây; by-country × 7 ngày có thể vượt 20 giây. Đây cũng là hành
  vi trước khi gộp (mỗi app một call), và vẫn dưới timeout 60 giây. Nếu cần chặt hơn thì phải chia ngày cho cohort
  maturity, không thể giảm thêm bằng ngân sách app-ngày.
- Lượng dữ liệu kéo về không đổi theo ngân sách, chỉ số call đổi. Số pull mỗi ngày với DB local (285 app, D_max 60):

| Queue | Ngân sách cũ (160/160/14, lát 14) | Ngân sách đo (80/96/8, lát 7) |
|---|---|---|
| `mmp-today` cohort | 792 (72 × 6 + 24 × 15) | 1,128 (72 × 6 + 24 × 29) |
| `mmp-hot` (SKAN + country) | 6,864 (24 + 6,840) | 6,864 (24 + 6,840) |
| `cohort-maturity` (cohort + country) | 1,235 (95 + 1,140) | 2,423 (285 + 7 × 285 + 143) |
| Tổng Adjust | 8,891 | 10,415 |

Tổng toàn hệ thống (delivery 23,520 + Adjust) là khoảng 33,900 pull mỗi ngày so với khoảng 59,800 trước ADR 0017
(−43%, thay vì −46% của ngân sách tạm).

## Nguồn

- Adjust, Report Service API: https://dev.adjust.com/en/api/rs-api/
- Adjust, Reports endpoint: https://dev.adjust.com/en/api/rs-api/reports/
- Adjust, Rate limits: https://dev.adjust.com/en/api/rs-api/rate-limits/
- Adjust Help Center, How cohorts work: https://help.adjust.com/en/article/how-cohorts-work
