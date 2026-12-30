# Nhịp kéo theo tuổi của ngày, và Adjust kéo theo nhóm app

Trạng thái: Accepted (chủ dự án chọn phương án B và gộp app, 2026-12-23). Thay đổi nhịp ở spec §7.6 và §8.2; không
đổi khoảng ngày của các tier (T-0…T-7, T-8…T-30, T-8…D_max) và không đổi contract `ingest.raw`. Từ 2026-12-24 mọi tier
dừng ở T-14 (mục 14); T-30 và D_max 60 ở các mục trước đó là số cũ.

## Bối cảnh

Trước quyết định này, nhịp kéo gắn với queue chứ không gắn với độ tươi của ngày:

- `delivery-hot` tick mỗi 15 phút cho T-1…T-7. T-0 đã tách sang `delivery-today`, nên 3 trong 4 tick mỗi giờ của
  `delivery-hot` không có việc gì (T-1 chỉ kéo mỗi giờ, T-2…T-7 mỗi 4 giờ). Khi tách T-0, không tick nào còn kèm
  `delivery_country` cho hôm nay: số theo quốc gia của T-0 bị mất (regression từ `5cbe27d`).
- `mmp-hot` tick mỗi 15 phút và đọc lại cả T-7…T-0 cho **từng** Adjust app, một app mỗi call: cohort 285 × 96, SKAN
  12 × 96, by-country 285 × 24, tức 35,352 call mỗi ngày với DB local (285 app). D1/D3/D7 của tuần trước chỉ lớn
  dần theo ngày, đọc lại mỗi 15 phút chỉ làm đầy hàng đợi `ingest.raw` của data-core và tốn quota Adjust.
- Ad Account vừa được theo dõi chỉ được kéo structure ngay, số delivery phải chờ tick kế tiếp (tối đa 15 phút).
- Queue `reconciliation` (03:00) và `reconcile-requests` (mỗi phút) có handler nhưng không có worker: nút đối soát ở
  Data Health chỉ ghi yêu cầu vào DB, lượt đối soát 03:00 chưa bao giờ chạy.

Adjust Report Service nhận filter `app_token__in` với nhiều token, và khi có dimension `app_token` thì mỗi row cho
biết nó thuộc app nào, nên có thể đọc một nhóm app trong một call thay vì mỗi app một call. Spike đã xác nhận điều này
([docs/research/2026-12-23-adjust-multi-app-report.md](../research/2026-12-23-adjust-multi-app-report.md)).

## Quyết định

1. **Nhịp theo tuổi của ngày**, chung cho delivery và Adjust: T-0 mỗi 15 phút, T-1 mỗi giờ, T-2…T-7 mỗi 4 giờ (Adjust
   T-1…T-7 mỗi giờ, xem mục 3), T-8…T-30 mỗi 4 giờ, Cohort T-8…D_max lúc 02:00.

2. **Delivery.**
   - `delivery-today`: mỗi 15 phút (`DELIVERY_TODAY_EVERY_MS`), chỉ T-0. Tick đầu tiên của mỗi giờ kèm Meta by-country
     của T-0. Scheduler đọc cùng biến `DELIVERY_TODAY_EVERY_MS` để biết tick nào là tick đầu giờ.
   - `delivery-hot`: tick mỗi giờ. T-1 mỗi tick, T-2…T-7 ở một tick trong mỗi 4 giờ, by-country mỗi tick.
   - `delivery-stabilize` giữ 4 giờ cho T-8…T-30, `structure-sync` giữ mỗi giờ.
   - Ad Account vừa được theo dõi được đẩy ngay structure và delivery T-0 (kèm by-country nếu là Meta), dùng đúng
     `dedupeId` của tick `delivery-today` nên tick chạy trùng lúc không sinh pull thứ hai.

3. **Adjust, phương án B.**
   - Queue mới `mmp-today`, mỗi 15 phút, cohort: tick đầu tiên của mỗi giờ đọc T-7…T-0 trong **cùng một call**, các
     tick còn lại chỉ T-0. Việc khớp Adjust token (`syncApps`, token chờ khớp) chuyển từ `mmp-hot` sang `mmp-today`, nên
     token mới vẫn được phát hiện trong vòng 15 phút. Job của `mmp-today` đi lane `fresh` của backlog gate.
   - `mmp-hot`: mỗi giờ, chỉ còn SKAN (app iOS) và cohort by-country, cùng khoảng T-7…T-0.
   - `cohort-maturity` giữ 02:00 với T-8…D_max.

4. **Adjust kéo theo nhóm app.** Một Adjust pull job mang một nhóm app (`accountIds`) và gọi Report Service một lần với
   `app_token__in`. Cỡ nhóm theo ngân sách app-ngày của từng kind, đo ở spike: cohort 80 app-ngày (50 app cho T-0, 10
   app cho T-7…T-0, 1 app cho 53 ngày của Cohort Maturity), SKAN 96 app-ngày (12 app iOS × 8 ngày), by-country 8
   app-ngày, tức một app mỗi call như trước, với lát by-country 7 ngày thay vì 14. Tối đa 50 app mỗi call. App được
   sort theo token để cùng một tập app luôn ra cùng nhóm. Nhóm một app giữ token làm `accountId`; nhóm nhiều app dùng
   `apps-<16 hex sha256 của các token>`.

5. **Contract `ingest.raw` không đổi.** Response của call gộp được cắt lại thành một Raw Payload cho mỗi app và mỗi
   Reporting Date, ingest với `account_id` là token của app đó. Pull processor chỉ cho job ingest cho các account nó đã
   khai báo trong `accountIds`. Row của app không nằm trong nhóm làm job thất bại.

6. **Nhóm bị từ chối thì chia đôi.** Nếu Adjust từ chối cả call (`ADJUST_REQUEST_REJECTED`, `ADJUST_TOKEN_REJECTED`
   hoặc `ADJUST_FORBIDDEN`) vì không đọc được một app trong nhóm, nhóm được chia đôi (nửa đầu lớn hơn khi số app lẻ)
   và gọi lại từng nửa. Nửa nào thành công thì xong, nửa nào vẫn bị từ chối thì chia đôi tiếp. Nhóm còn từ 2 app trở
   xuống (`MIN_SPLIT_APPS = 2`) thì gọi riêng từng app. Các nửa chạy lần lượt, không song song, mỗi call lấy một token
   rate limit. Chỉ lỗi từ chối mới làm chia nhóm: 429, 5xx, timeout và lỗi mạng vẫn throw như cũ, vì chia nhóm chỉ
   nhân số call lên khi Adjust đang giới hạn hoặc gặp sự cố. App bị từ chối khi gọi riêng bị bỏ qua và trả về trong
   `rejected`, các app còn lại vẫn được ingest. Số call của job nằm trong `calls`. Credential Adjust chỉ bị đánh dấu
   từ chối khi **mọi** app được gọi đều bị từ chối, và ít nhất một app vì lý do có thể là của credential.

   **401 khác 403.** Client đổi 401 thành `ADJUST_TOKEN_REJECTED` (Adjust không nhận API token) và 403 thành
   `ADJUST_FORBIDDEN` (token được nhận nhưng không được phép làm yêu cầu này). 401 luôn là lỗi của credential. Một call
   **một app** bị 403 sau khi chính API token đó vừa đọc được danh sách `filters_data` trong cùng job thì là app bị từ
   chối, như `ADJUST_APP_REFUSED`: app vào `rejected` và bộ nhớ app bị từ chối, credential không bị đánh dấu, kể cả khi
   đó là app duy nhất của job. Không có danh sách (handler không có `visibleApps`) thì 403 vẫn có thể là của credential,
   như 401. Trong nhóm, cách chia đôi không đổi: nhóm toàn app bị 403 được chia tới từng app rồi bỏ từng app, còn nếu
   app cuối cùng bị 401 thì mọi app đều bị từ chối và có một lỗi của credential, handler throw và đánh dấu credential
   với đúng mã của lỗi đó. Đọc danh sách bị 401 hay 403 thì credential bị đánh dấu với mã tương ứng, vì `filters_data`
   không gắn với app nào. Không tốn call nào thêm: danh sách là cái handler đã đọc trước call.

   Số call của nhóm 8 app: 1 app lỗi tốn 1 + 2 + 2 + 2 = 7 call (gọi từng app như trước tốn 1 + 8 = 9), 2 app lỗi ở
   hai nửa tốn 1 + 2 + 4 + 4 = 11, cả 8 app lỗi tốn 1 + 2 + 4 + 8 = 15. Với nhóm 50 app, 1 app lỗi tốn khoảng 13 call
   thay vì 51.

   **Nhớ app bị từ chối.** App bị từ chối riêng trong khi app khác của nhóm vẫn đọc được được ghi vào Redis
   (`adjust:refused-app:<credentialKey>:<appToken>`, không phụ thuộc profile) với TTL 6 giờ (`REFUSED_APP_TTL_SECONDS`).
   `credentialKey` là 16 ký tự hex đầu của sha256 API token, nên thay credential thì bộ nhớ cũ không còn áp dụng. Trước mỗi
   call nhóm, app còn trong bộ nhớ bị bỏ ra khỏi nhóm, không gọi, không ingest, và trả về trong `skippedRefused`. Hết
   TTL thì app quay lại nhóm và được thử lại. Job mà mọi app đều đang bị nhớ là từ chối kết thúc không gọi Adjust và
   không đánh dấu credential. Khi mọi app bị từ chối trong call thật thì không ghi nhớ gì, vì lỗi có thể nằm ở
   credential và app không nên bị giữ ngoài nhóm sau khi credential được thay.

   **Lọc app mà API token không thấy.** Spike đo được rằng Adjust không từ chối call nhóm chứa một app token mà API token
   không đọc được: call vẫn trả 200, row của app đó chỉ đơn giản là không có, không có cảnh báo nào. Đường chia đôi ở
   trên không bao giờ chạy, và handler publish payload rỗng cho app đó ở mọi ngày, trông như app không có install. Vì
   vậy, sau bước lọc bằng bộ nhớ app bị từ chối và trước call nhóm, handler bỏ ra khỏi nhóm mọi app không có trong danh
   sách app của API token (`listApps`, tức `filters_data`), và trả chúng về trong `notVisible`: không gọi, không
   ingest, không publish payload rỗng, không đánh dấu credential. Danh sách được cache trong Redis
   (`adjust:visible-apps:<credentialKey>`, JSON gồm danh sách token và thời điểm đọc `listedAt`) với TTL 15 phút
   (`VISIBLE_APPS_TTL_SECONDS`), đúng một chu kỳ `mmp-today`. Job mà không app nào còn thấy được kết thúc với
   `calls: 0`. Đọc danh sách bị 401/403 thì credential bị đánh dấu như một call báo cáo; lỗi khác (mạng, 5xx) thì job
   throw để BullMQ retry, không publish dữ liệu chưa rõ app có đọc được hay không. `batch-complete` chỉ đếm `appTokens`,
   nên app trong `notVisible` tính là thiếu. Gọi riêng một app như vậy thì Adjust trả 400 `Invalid app tokens`; client
   đổi lỗi này thành `ADJUST_APP_REFUSED` (không phải `ADJUST_REQUEST_REJECTED`), handler đưa app vào `rejected` và bộ
   nhớ app bị từ chối, kể cả khi đó là app duy nhất của job, và không coi đó là request sai hay lỗi của credential.

   **Xác nhận app không có row sau call nhóm.** Danh sách cache có thể đã cũ tới 15 phút, nên app vừa bị thu quyền
   vẫn vào nhóm và quay về không có row nào, giống hệt app không có dữ liệu. Vì vậy, sau một call thành công hỏi
   **từ 2 app trở lên**, các app không có row nào trong cả khoảng ngày được đối chiếu với một danh sách không cũ quá
   60 giây (`VISIBLE_APPS_MIN_AGE_SECONDS`) trước khi publish payload rỗng: danh sách cache còn trẻ hơn mức đó thì dùng
   luôn, cũ hơn thì đọc lại `filters_data` và ghi đè cache. App không còn trong danh sách mới vào `notVisible`: không
   publish slice nào, không đánh dấu credential, không ghi vào bộ nhớ app bị từ chối. App vẫn còn thì được publish như
   cũ, vì ngày rỗng thật là hợp lệ. Đọc lại thất bại thì job throw để retry (401/403 thì đánh dấu credential như trên),
   không publish số 0 có thể sai. Không có lượt đọc thêm khi mọi app đều có row, và không có khi call chỉ hỏi một app
   (kể cả app được gọi riêng sau khi chia đôi), vì call một app không bỏ app lặng lẽ mà trả 400. Lượt đọc lại dùng
   chung single-flight trong process với lượt đọc thường, và nhờ `listedAt` nằm trong Redis, các worker khác dùng lại
   danh sách vừa đọc. Một đợt job của một tick vì vậy tốn thêm nhiều nhất một lượt đọc (2.7 MB, khoảng 5 giây) cho mỗi
   credential trong mỗi 60 giây, và không tốn gì nếu danh sách vừa được đọc ở đầu tick. Hai process đọc cùng lúc thì
   mỗi process có thể đọc một lần; prod chạy một container workers nên không có khoá Redis cho việc này.

7. **`reconciliation` và `reconcile-requests` có worker** trong scheduler host, cùng `gap-recovery` và
   `account-discovery`.

8. **Hôm nay có lượt soát riêng (bổ sung 2026-12-23).** Queue `gap-today` chạy mỗi 5 phút trên T-1 và T-0: đẩy job cho
   giờ thiếu, và kéo lại cả ngày khi một giờ `ok` được đọc lần cuối trước lúc nó hết. Khi mọi thứ đủ thì nó chỉ tốn một
   lượt đọc Watermark, không thêm pull. Yêu cầu từ Data Health kéo T-0 trước rồi tới T-1…T-7; lượt đêm vẫn chỉ T-1…T-7.

9. **Soát ngay trước khi bên ngoài đọc API (bổ sung 2026-12-24).** Bên gọi đọc số lúc :05 :20 :35 :50. Queue
   `delivery-today-check` chạy lúc :03 :18 :33 :48, hai phút sau mỗi tick `delivery-today` và cùng nhịp
   `DELIVERY_TODAY_EVERY_MS`. Nó chỉ sửa Ad Account mà tick vừa rồi chưa làm mới được: job đang chờ retry thì chạy ngay,
   job hỏng hẳn hoặc chưa từng có thì đẩy lại với dedupe id của tick nên không chồng job. Job đang chạy hoặc đang chờ
   rate limit thì để yên. Job bị nền tảng từ chối (quyền, request sai) cũng không chạy lại, vì gọi nữa vẫn lỗi. Một
   phút sau có lượt xem lại, ghi log cảnh báo tên account còn trễ và lý do. `gap-today` không thay được việc này vì nó
   chờ ít nhất 20 phút sau khi một giờ kết thúc.

10. **By-country của hôm nay đi cùng nhịp 15 phút (bổ sung 2026-12-24).** Thay cho nhịp mỗi giờ ở mục 2 và 3:
    - Mọi tick `delivery-today` kèm Meta by-country của T-0, xếp sau mọi pull delivery của tick.
    - Mọi tick `mmp-today` kèm cohort by-country của **riêng T-0**, 8 app mỗi call (vẫn là 8 app-ngày ở mục 4), xếp sau
      cohort tổng và đi lane `recent` của backlog gate. `mmp-hot` vẫn đọc by-country T-7…T-0 mỗi giờ. Hai queue cùng
      ghi T-0 không làm số lùi lại, vì data-core bỏ payload có `fetched_at` cũ hơn Watermark.
    - Đo ngày 2026-12-24 trên 285 app, 8 call song song: T-0 lúc 09:21 hết 36 call trong 38 giây (trung vị 2.7 giây, lâu
      nhất 37.6 giây); trọn ngày T-1 hết 45 giây (trung vị 3.6 giây, lâu nhất 45.1 giây). Không call nào lỗi, nhưng call
      lâu nhất đã gần timeout 60 giây; quá timeout thì job retry.
    - Tính theo DB local, thêm 1,440 call Meta và 3,456 call Adjust mỗi ngày.
    - **Google và TikTok (bổ sung 2026-12-25).** Hai nền tảng này có pull by-country ở cấp Campaign, cùng nhịp với Meta cho
      T-1…T-14 và backfill. Riêng T-0 đi `delivery-hot` mỗi giờ, sau mọi pull delivery của tick, chứ không vào
      `delivery-today`: danh sách job của `delivery-today` không đổi, và phần token để dành ở mục 11 vẫn thuộc về nó. Đổi
      lại, Spend theo quốc gia của hôm nay chậm hơn tổng tối đa khoảng 1 giờ. Google đọc `user_location_view` (nơi người
      dùng ở), TikTok đọc báo cáo `AUCTION_CAMPAIGN` thêm dimension `country_code`. Đo ngày 2026-12-25 trên 6 account
      Google và 2 account TikTok: tổng các nước khớp tổng Campaign, Google lệch nhiều nhất 325 micros và 6 impression.
      Không nơi nào đọc by-country theo Ad, nên dòng được ghi vào Ad `unallocated:<campaign id>`.

11. **Token để dành cho `delivery-today` (bổ sung 2026-12-24).** Bốn queue delivery và structure dùng chung một token
    bucket cho mỗi Ad Account, mà priority của BullMQ chỉ có tác dụng trong một queue. `delivery-hot`,
    `delivery-stabilize` và `structure-sync` vì vậy phải chừa lại 40% bucket (`TODAY_BUCKET_RESERVE_RATIO`): 2 trong 5
    token của TikTok, 4 trong 10 của Meta và Google. `delivery-today` được dùng cả bucket, `backfill` vẫn chừa 80%. Tốc
    độ nạp token không đổi, nên tổng số call không tăng; các ngày cũ chờ lâu hơn khi trùng lúc với hôm nay.

12. **Tick đầu giờ của `mmp-today` kéo riêng hôm nay trước (bổ sung 2026-12-24).** Thay cho "cùng một call" ở mục 3 và
    cỡ nhóm T-7…T-0 của cohort ở mục 4. Thứ tự mỗi tick: cohort tổng của T-0 (50 app mỗi call), by-country của T-0, rồi
    ở tick đầu giờ là cohort tổng của T-7…T-1 (11 app mỗi call).
    - Lý do: call gộp T-7…T-0 chậm hơn call chỉ có T-0. Đo ngày 2026-12-24, tick 10:03 xong cohort lúc 10:04:54 và
      by-country lúc 10:05:03, trễ hơn lúc bên ngoài đọc API (:05). Tick 09:48, chỉ có T-0, xong cả hai lúc 09:48:52.
    - Với 285 app, mỗi giờ là 6 + 26 call thay cho 29, tức thêm 3 call mỗi giờ (72 mỗi ngày).
    - Job của T-7…T-1 có job id riêng, vì cùng một tập app có thể ra cùng nhóm ở cả hai lượt đọc, và đi lane `recent`
      của backlog gate. Chỉ cohort tổng của T-0 còn đi lane `fresh`.

13. **Yêu cầu từ Data Health kéo hai ngày mới nhất trước (bổ sung 2026-12-24).** Thay cho thứ tự ở mục 8.
    - "Đồng bộ ngay" (`scope = window`): T-0 và T-1 kèm by-country trước, rồi T-2…T-7 của mọi Ad Account, ngày mới
      trước. Các ngày cũ mang priority theo tuổi như `delivery-hot`, vì BullMQ lấy job không có priority trước job có.
    - "Đồng bộ hôm nay" (`scope = today`): chỉ T-0, dùng khi số hôm nay có vấn đề. Nó không ghi `reconciliation_runs`,
      để không che một lượt đối soát đêm bị lỗi; kết quả nằm ở `reconcile_requests`.
    - Cả hai chỉ kéo delivery từ Ad Platform, không kéo Adjust.
    - Giờ chọn trên heatmap (bổ sung 2026-12-29) đi đường riêng, `hour_sync_requests`: `reconcile_requests` chỉ giữ một
      lệnh đang mở nên một lượt đối soát đang chờ sẽ chặn nó. Mỗi Ad Account và ngày là một job không priority, có
      `force`, được xếp ngay nhờ `NOTIFY` thay vì chờ tick mỗi phút.

14. **Chỉ kéo 14 ngày gần nhất (chủ dự án yêu cầu, 2026-12-24).** Thay cho T-30, D_max 60 và backfill 60 ngày.
    - Delivery: Stabilization là T-8…T-14, gap detector quét T-0…T-14. Backfill mặc định tắt: Ad Account mới bắt đầu với
      14 ngày. Đặt `SCHEDULER_BACKFILL_DAYS` trong `Backend/.env` lớn hơn 14 thì bật lại.
    - Adjust: D_max là 14, cohort và by-country lúc 02:00 đọc T-8…T-14, không còn by-country backfill.
    - Adjust trả tuổi chưa tới của Cohort bằng doanh thu cộng dồn tới lúc đọc. Lần đọc cuối ở T-14 vì thế không xin D30:
      D30 là Pending, không phải một số thấp. D14 đọc lúc 02:00 của T-14 nên thiếu phần lớn doanh thu của ngày thứ 14.
    - Điều chỉnh của Ad Platform hay Adjust tới sau 14 ngày không được bắt nữa.
    - Số đã lưu không bị xóa. Evaluation, Gate và Data Trust vẫn đọc số đã lưu với các cửa sổ cũ.

15. **Đối soát giá trị hôm nay với Ad Platform (chủ dự án yêu cầu, 2026-12-24).** Mục 8 và 9 chỉ biết dữ liệu đã được
    đọc hay chưa, không biết số có đúng không. Queue `delivery-value-check` chạy lúc :03 :18 :33 :48, cùng nhịp
    `DELIVERY_TODAY_EVERY_MS`, so tổng Spend, impressions, clicks của các giờ đã hết với tổng mức account của Ad Platform.
    - Lệch thì ghi `delivery_value_checks`, đẩy job kéo lại cả ngày với `force` (bỏ qua so sánh digest của payload), và
      kiểm tra lại sau 75 giây. Quá 3 lần không hết thì mỗi giờ thử một lần.
    - Cost Export theo ngày trả cảnh báo `DATA_MISMATCH` cho tới khi khớp. Số vẫn được trả, như các cảnh báo khác.
    - Giá phải trả: mỗi Ad Account thêm một call mỗi 15 phút với Meta và Google Ads, một hoặc hai với TikTok. Call dùng
      chung token bucket với các lượt kéo và chừa phần để dành ở mục 11. Google Ads giảm còn mỗi giờ, xem mục 18.
    - Không tự sửa được: row mà Ad Platform đã bỏ (data-core không xóa fact) và Campaign Google Ads không có Ad. Hai
      trường hợp này giữ cảnh báo.

16. **Đọc structure lần đầu trong ngày trước, bỏ qua sớm giờ không đổi (chủ dự án duyệt, 2026-12-24).**
    - Trong `structure-sync`, Ad Account chưa có Watermark structure `ok` của hôm nay có priority 1, các account chỉ làm
      mới theo giờ có priority 3. Job đã nằm trong queue giữ priority cũ cho tới khi chạy.
    - data-core so từng giờ của batch với fact trước khi chạy luật Anomaly Hold. Giờ trùng hoàn toàn, đã được luật xem
      là sạch sau khi giờ đó kết thúc và trong 24 giờ gần nhất, chỉ được cập nhật Watermark. Giờ đang suspect hoặc còn
      Anomaly Hold mở vẫn luôn được xét lại. `suspect_checked_at` vì vậy là lần cuối luật thật sự xem giờ đó.

17. **Rollup ưu tiên hôm nay và xử lý event theo lô (chủ dự án duyệt, 2026-12-24).**
    - Mỗi lượt rollup tính Reporting Date mới nhất trước, trong transaction riêng, rồi mới tới tính lại FX, các ngày cũ
      và Creative đổi liên kết. Phần sau lỗi hoặc chậm không giữ số hôm nay lại; Watermark của rollup chỉ tiến khi mọi
      ngày đã xong, nên lượt kế tiếp tính lại phần còn thiếu.
    - Lượt nào chạy lâu hơn chu kỳ (`ROLLUP_REFRESH_SECONDS`, 60 giây) thì ngày mới nhất vẫn được tính lại song song
      mỗi chu kỳ.
    - Mỗi lượt chỉ xử lý các Creative đổi liên kết đã nằm trong hàng đợi lúc nó bắt đầu. Trước đây lượt rollup chờ hàng
      đợi rỗng, mà enrich media đẩy thêm liên tục, nên lượt đó không kết thúc và số hôm nay đứng yên.
    - Tối đa 200 event (`ROLLUP_BATCH_SIZE`) đọc cùng lúc được gộp, mỗi loại `spend.revised` và `mapping.changed` một
      transaction. Campaign đang bị transaction khác khóa được tách ra xử lý riêng. Postgres từ chối cả lô thì lô đó
      chạy lại từng event, để một event hỏng không chặn các event khác.
    - Lý do: xử lý từng event chỉ đạt khoảng 15 event mỗi phút, trong khi một lần đồng bộ mapping phát hàng nghìn event.
      Các transaction đó dùng chung một advisory lock với lượt rollup hôm nay nên làm số hôm nay trễ theo.

18. **Google Ads: tiết kiệm quota ngày, dành cho số hôm nay (chủ dự án duyệt, 2026-12-30).** Google tính quota ngày
    theo Google Cloud project của service account, cửa sổ trượt 24 giờ: Explorer 2.880 operation, Basic 15.000, Standard
    không giới hạn. Một query là một operation, bất kể số ngày, số dòng hay số trang. Nhiều kết nối dùng service account
    của cùng một project thì dùng chung quota, nên một kết nối tiêu hết là các kết nối kia cũng phải chờ.
    - **Gộp ngày cũ.** Mỗi tick `delivery-hot` là một job cho cả T-1…T-7, mỗi tick `delivery-stabilize` là một job cho cả
      T-8…T-14, cho delivery và cho by-country (`dateFrom` trong job). Mỗi ngày vẫn là một Raw Payload riêng. T-2…T-7 vì
      vậy cập nhật mỗi giờ thay vì mỗi 4 giờ. Lượt đối soát 03:00 và nút Data Health cũng kéo cả khoảng trong một job.
    - **Structure mỗi 4 giờ** thay vì mỗi giờ. Account chưa có structure `ok` của hôm nay vẫn được đọc ở tick kế tiếp.
      Tên, trạng thái và Ad mới có thể chậm tới 4 giờ.
    - **Đối soát giá trị mỗi giờ** thay vì mỗi 15 phút (mục 15). Account đang lệch và chưa quá 3 lần kéo lại vẫn được
      kiểm tra mỗi tick. Số lệch được phát hiện chậm hơn tối đa khoảng 1 giờ.
    - **Phần dành cho hôm nay.** Limiter đếm operation của từng project trong 24 giờ. Khi đã dùng 80% hạn mức, ngày cũ,
      structure, backfill và đối soát dừng; delivery và by-country của hôm nay đi tiếp. Khi Google từ chối vì hết quota
      ngày, các việc nền đó nghỉ 3 giờ, còn hôm nay thử lại theo thời gian Google yêu cầu, tối đa 1 giờ.
    - **Không đổi:** hôm nay vẫn mỗi 15 phút, by-country của hôm nay mỗi giờ. Meta, TikTok và Adjust giữ nguyên nhịp.

    | Việc của một Ad Account Google mỗi ngày | Trước   | Tiết kiệm | `unlimited` |
    | --------------------------------------- | ------- | --------- | ----------- |
    | Hôm nay (delivery 96, by-country 24)    | 120     | 120       | 120         |
    | Ngày cũ T-1…T-14                        | 204     | 60        | 60          |
    | Structure (3 query mỗi lượt)            | 72      | 21        | 72          |
    | Đối soát giá trị                        | 96      | 24        | 96          |
    | **Tổng operation**                      | **492** | **225**   | **348**     |

    Số lượt kéo lấy từ planner chạy qua 24 giờ mô phỏng (`scheduler.spec.ts`), chưa tính gap recovery, kéo lại do lệch
    và retry.

    **Công tắc `GOOGLE_ADS_DAILY_OPERATIONS`** (env của `workers`, đổi xong phải tạo lại container `workers`):

    | Giá trị            | Nhịp structure và đối soát | Phần dành cho hôm nay                        |
    | ------------------ | -------------------------- | -------------------------------------------- |
    | trống (mặc định)   | tiết kiệm                  | chỉ sau khi Google từ chối vì hết quota ngày |
    | `2880`, `15000`, … | tiết kiệm                  | từ 80% hạn mức, và sau khi Google từ chối    |
    | `unlimited`        | đầy đủ như trước           | chỉ sau khi Google từ chối vì hết quota ngày |

    **Khi project lên Standard:** đặt `GOOGLE_ADS_DAILY_OPERATIONS=unlimited` rồi tạo lại container `workers`, không cần
    sửa code. Structure trở lại mỗi giờ, đối soát trở lại mỗi 15 phút, không còn mốc 80%. Việc gộp ngày cũ được giữ,
    vì nó vừa ít query hơn vừa cập nhật T-2…T-7 thường xuyên hơn cách cũ.

## Hệ quả

Số pull mỗi ngày, đo bằng cách chạy planner thật qua 24 giờ mô phỏng trên DB local (60 Ad Account, 285 Adjust app gồm
273 Android và 12 iOS), không call nền tảng nào
([docs/research/2026-12-23-measured-daily-pull-counts.md](../research/2026-12-23-measured-daily-pull-counts.md)):

| Nhóm                                           | Pull/ngày trước | Pull/ngày sau       | Ghi chú                                               |
| ---------------------------------------------- | --------------- | ------------------- | ----------------------------------------------------- |
| Delivery (today + hot + stabilize + structure) | 23,040          | 23,520              | +480 là by-country T-0 được trả lại                   |
| Adjust `mmp-today` cohort                      | —               | 1,128               | 72 tick × 6 nhóm (T-0) + 24 tick × 29 nhóm (T-7..T-0) |
| Adjust `mmp-hot` (cohort + SKAN + country)     | 35,352          | 6,864               | SKAN 24, country 6,840 (country một app mỗi call)     |
| Adjust `cohort-maturity`                       | 1,425           | 2,423               | cohort 285 + country 2,138 (lát 7 ngày)               |
| **Tổng**                                       | **59,817**      | **33,935 (−43.3%)** | Adjust 36,777 → 10,415 call (−71.7%)                  |

Cột "trước" là development lúc viết plan (`e2df1de`), khi T-0 đã có queue riêng nhưng mất by-country. Trước khi tách
T-0 (`8d4e282`), delivery là 23,520 và tổng 60,297. Lượng dữ liệu Adjust tính bằng app-ngày giảm 53.2% ở T-0..T-7 và
48.1% khi tính cả Cohort Maturity.

- **Ngân sách app-ngày đã đo** (Task 0 của plan,
  [docs/research/2026-12-23-adjust-multi-app-report.md](../research/2026-12-23-adjust-multi-app-report.md)). Thời
  gian phản hồi đi theo số row: trên các app nặng nhất, 20 app × 8 ngày mất 25 giây và 3 app × 53 ngày mất 28 giây, nên
  ngân sách tạm 160 được hạ xuống 80 (10 app × 8 ngày 16.6 giây, 1 app × 53 ngày 6.8 giây). By-country không gộp được:
  3 app × 14 ngày mất 64 giây, 7 app × 8 ngày quá 90 giây, và 1 app × 14 ngày đã mất 28 giây, nên lát hạ xuống 7 ngày
  (7.7 giây). Adjust vẫn có lúc chậm bất thường (cùng một call 62 giây rồi 10 giây), retry lo phần đó.
- **Adjust lặng lẽ bỏ token không đọc được trong nhóm.** Một token không hợp lệ gọi riêng thì bị 400, nằm trong nhóm
  thì Adjust trả 200 với số của các app còn lại và không cảnh báo. Nhóm được lọc theo danh sách app mà API token thấy
  (`filters_data`) trước khi gọi, và app quay về không có row từ call nhóm được xác nhận lại với danh sách không cũ quá
  60 giây trước khi publish payload rỗng (mục 6). App bị thu quyền trong vòng 60 giây trước call vẫn có thể nhận payload
  rỗng một lần. App thật sự không có dữ liệu (app chết) làm mỗi đợt job tốn thêm tối đa một lượt đọc `filters_data`
  mỗi phút cho mỗi credential, và chỉ khi danh sách cache đã cũ hơn 60 giây.
- T-1…T-7 của Adjust và T-2…T-7 của delivery chậm hơn tối đa 1 giờ / 4 giờ so với trước. Mất tick đầu giờ (worker
  restart đúng :00) thì T-1…T-7 trễ thêm 1 giờ; `gap-recovery` (delivery) và `cohort-maturity` (Adjust) vẫn bù.
- Freshness của Data Trust không đổi: Evaluation chạy với `eval_date` là hôm nay và `as_of` là lúc batch Cohort
  Maturity xong, nên lần sync mới nhất trong cửa sổ T-7…T-0 vẫn đến từ T-0, kéo mỗi 15 phút như trước. Lần kéo lấy
  về payload không đổi chỉ cập nhật `checked_at`, và Freshness (Data Trust lẫn freshness của báo cáo analytics) đọc
  `greatest(last_synced_at, checked_at)`, nên tài khoản không có số mới vẫn tươi.
- Job Adjust xếp hàng trước khi deploy không có `accountIds`: handler mặc định `[accountId]`. Repeat 15 phút cũ của
  `mmp-hot` bị `upsertJobScheduler` cùng id ghi đè thành 1 giờ khi worker khởi động.
- **Google Ads thiếu quota (mục 18).** Nếu riêng số hôm nay (120 operation mỗi account) đã vượt 80% hạn mức thì hôm qua,
  structure và đối soát có thể phải chờ rất lâu; cách xử lý là nâng access level của project. Các call không đi qua
  limiter (kiểm tra lại credential, kết nối account, `account-discovery`) không được đếm; 20% dành riêng che phần này.
  Bộ đếm nằm trong Redis và bắt đầu từ 0 khi deploy lần đầu, nên chỉ đúng sau 24 giờ.
- Lượt reconcile đầu tiên có thể đẩy nhiều job, nhưng bị giới hạn bởi cửa sổ T-0…T-30 và dedupe id.
- Job Adjust **một app** bị 403 không còn dừng mọi app khác của credential: khi API token vừa đọc được `filters_data`,
  403 là app bị từ chối và app được nhớ 6 giờ (mục 6). Chỉ 401, hoặc 403 khi không đọc được danh sách, mới đánh dấu
  credential. Một token mất quyền đọc báo cáo nhưng vẫn đọc được `filters_data` vì thế không bị đánh dấu: từng app bị
  bỏ và nhớ, `batch-complete` thấy thiếu app, và không có job nào ingest dữ liệu sai.

## Phương án đã cân nhắc

- **Giữ `mmp-hot` 15 phút, chỉ gộp app.** Giảm số call nhưng vẫn đọc lại T-1…T-7 mỗi 15 phút, lượng dữ liệu Adjust và
  tải data-core gần như không đổi.
- **`mmp-today` chỉ T-0, `mmp-hot` mỗi giờ đọc thêm cohort T-1…T-7 trong call riêng.** Giống cách tách delivery, nhưng
  thêm một call cohort mỗi giờ cho mỗi nhóm, trong khi phương án B đọc T-1…T-7 trong cùng call T-0 của tick đầu giờ
  (mục 12 về sau tách call này, vẫn trong `mmp-today`).
- **Gộp by-country.** Spike đo 3 app × 14 ngày mất 64 giây và 7 app × 8 ngày quá 90 giây, nên by-country giữ một app
  mỗi call.

## Liên quan

- Plan:
  [docs/plans/2026-12-23-queue-cadence-and-adjust-batching.md](../plans/2026-12-23-queue-cadence-and-adjust-batching.md).
- Spec: [docs/specs/2026-12-13-adintel-mvp-design.md](../specs/2026-12-13-adintel-mvp-design.md), mục 7.5b, 7.6, 8.2.
- Luồng tổng quan: [docs/how-it-works.md](../how-it-works.md), mục 5.1 và 14.
