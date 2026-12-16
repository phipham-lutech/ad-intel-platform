# Doanh thu thực nhận theo loại monetization (IAA / IAP / Sub / Hybrid)

Ngày nghiên cứu: 2026-12-15. Chỉ dùng nguồn gốc (Adjust, Apple, Google, AppLovin, Unity). Mọi nguồn được liệt kê ở
mục "Nguồn" cuối file theo mã `[A..]`, `[P..]`, `[G..]`, `[M..]`; trích dẫn trong bài ghi dạng `[mã §mục]`.
Điều gì không tìm được nguồn gốc thì ghi **UNVERIFIED** và gom lại ở mục "Chưa xác minh".

## Tóm tắt

### Kết luận chính

1. Adjust **không tự trừ phí store hay thuế** trong `revenue`, `revenue_total_dN`. `revenue` chỉ là tổng các revenue
   event mà app gửi qua SDK (`setRevenue`) hoặc S2S, nên nó gross hay net, có thuế hay không là **tuỳ app gửi gì**
   [A1 §revenue] [A4 §Record event revenue] [A13 §reporting mode].
2. Adjust có một tham số **`iap_revenue_mode`** (`GROSS_100` / `GROSS_85` / `GROSS_70` / `GROSS_60`) trên Report
   Service, là phép nhân phẳng để ước lượng phần thực nhận; ví dụ của chính Adjust: giá UK đã gồm VAT 20%, Apple lấy
   30% của giá trước VAT nên còn khoảng 60% [A2 §IAP revenue mode] [A3 §iap_revenue_mode]. Puller hiện **không** gửi
   tham số này. Phải gửi tường minh `GROSS_100`, nếu không có thể bị trừ hai lần (default: UNVERIFIED).
3. Không có tài liệu Adjust nào mô tả một setting gộp ad revenue vào `revenue`. Adjust định nghĩa riêng
   `all_revenue = revenue + ad_revenue + subscription revenue` [A1 §all_revenue, §all_revenue_total]. Còn
   `iap_revenue_mode` chỉ nhân với hệ số ≤ 100%, không thể đẩy `revenue` lên ~1.97x. Vì vậy hiện tượng
   `revenue_total_dN ≈ 1.97 × ad_revenue_total_dN` gần như chắc là **app (hoặc một tích hợp S2S) gửi ad revenue
   thành revenue event**. Tỷ lệ ~2 gợi ý mỗi impression bị ghi hai lần (ví dụ hai event token có revenue). Kết luận
   này là suy luận, cần chạy bước chẩn đoán ở §1.6 để xác nhận.
4. `ad_revenue` từ mediation là doanh thu ước tính (estimated hoặc exact), đơn vị USD (MAX, LevelPlay) hoặc micros
   (AdMob) [M1] [M3] [M5]. Không tài liệu nào nói thẳng là "đã trừ phần của network". AdMob gọi đó là earnings của
   publisher [M2]. Owner đã chốt dùng `ad_revenue` cho IAA, nên phần này không đổi công thức.
5. Phí store **thay đổi theo storefront và theo ngày** trong 2025–2026 (EU, Nhật, Brazil, Trung Quốc, Đài Loan,
   cấu trúc phí mới của Google từ 2026-06-30). Một hằng số 30%/15% cho mỗi app/OS không còn đúng [P7] [P9] [P10]
   [P11] [P12] [G1] [G2].
6. Thuế: cả Apple lẫn Google đều tính phí trên **giá đã trừ thuế**. Proceeds = giá khách trả − thuế − commission
   [P1 §Schedule 2 3.4(a)] [P14] [G4 §Change app prices]. Giá store hiển thị (và giá app thường gửi cho Adjust) **có
   gồm VAT** ở các nước định giá gồm thuế, và **không gồm** sales tax ở US (Apple: cả US và Canada)
   [P14] [P15] [G7 §getFormattedPrice]. Với Google, câu chữ "phí trên giá net" chỉ được viết rõ cho nước developer tự
   nộp VAT; ở nước Google tự nộp thì chỉ được ngụ ý (UNVERIFIED, §4.4).

### Công thức đề xuất

Ký hiệu cho mỗi dòng cohort `c` (ngày install, App, OS, campaign, creative) và mốc `N ∈ {0,1,3,7,14,30}`:

- `AD_N = ad_revenue_total_dN`
- `IAP_N = revenue_total_dN` sau khi đã **làm sạch** (bỏ ad-revenue echo và các event subscription bị trùng, xem
  tham số 4–5)
- `SUB_N = subscription_revenue_total_dN`

```
κ(fee, basis) = (1 − ρ) × (1 − fee) / (1 + t)   nếu basis = GROSS_INCL_TAX
              = (1 − ρ) × (1 − fee)             nếu basis = GROSS_EXCL_TAX
              = (1 − ρ)                         nếu basis = NET_PROCEEDS

IAA    : R_N = AD_N
IAP    : R_N = IAP_N × κ(fee_iap, basis_iap)
Sub    : R_N = SUB_N × κ(fee_sub, basis_sub)
Hybrid : R_N = AD_N + IAP_N × κ(fee_iap, basis_iap) + SUB_N × κ(fee_sub, basis_sub)
ROAS_N = R_N / cost
```

Phương án thay thế, chính xác hơn và nên ưu tiên khi có dữ liệu store: **hiệu chỉnh κ bằng số liệu thật**. Lấy
`κ_obs = Σ proceeds (App Store Connect / Play earnings) ÷ Σ Adjust revenue` (non-cohort, cùng app/OS/tháng), rồi
dùng `κ_obs` thay cho κ lý thuyết. Ưu điểm: gộp sẵn phí, thuế, refund, FX và chênh lệch tracking. Nhược điểm: cần
quyền Finance trên store và dữ liệu trễ khoảng một tháng.

### Tham số cấu hình cho mỗi App × OS (có hiệu lực theo khoảng ngày)

| # | Tham số | Giá trị / ý nghĩa | Default đề xuất |
|---|---------|-------------------|-----------------|
| 1 | `monetization` | IAA / IAP / SUB / HYBRID | do owner khai |
| 2 | `basis_iap` | số app gửi qua `setRevenue`: GROSS_INCL_TAX / GROSS_EXCL_TAX / NET_PROCEEDS | GROSS_INCL_TAX (¹) |
| 3 | `basis_sub` | như trên, cho Adjust Subscriptions | GROSS_INCL_TAX (UNVERIFIED) |
| 4 | `iap_ad_echo` | `revenue` có chứa ad revenue: NONE / EXCLUDE_SLUGS | NONE; app ~1.97x: EXCLUDE_SLUGS |
| 5 | `sub_in_revenue` | sub có được gửi thêm dạng revenue event không | false; nếu true, bỏ slug khỏi IAP |
| 6 | `fee_iap[]` | các `(from, to, rate)`; đổi khi vào/ra SBP, vượt USD 1M, đổi phí storefront | xem §3, §4 |
| 7 | `fee_sub[]` | phí sub năm đầu, theo khoảng ngày | Apple 30% (SBP 15%); Google 15% |
| 8 | `t` | thuế hiệu dụng bình quân (VAT/GST) theo mix quốc gia | hiệu chỉnh; 0 cho app thuần US |
| 9 | `ρ` | tỷ lệ refund/chargeback ước tính | 0, hoặc lấy "Proceeds Refund Rate" của Apple [P17] |
| 10 | `fee_scope` | ngưỡng USD 1M tính theo **tài khoản/nhóm developer**, không theo app | cấp publisher |
| 11 | `κ_obs` | κ hiệu chỉnh từ báo cáo store, có kỳ và nguồn | ưu tiên dùng khi có |
| 12 | query Adjust | `iap_revenue_mode=GROSS_100`, `currency=USD`, `attribution_source` cố định | gửi tường minh |

(¹) Đa số app gửi giá lấy từ StoreKit / Play Billing, tức giá khách trả (xem §3.3, §4.4).

Quy ước áp dụng `fee` theo thời gian: phí thực tế đổi theo **ngày giao dịch**, nhưng cohort Adjust không cho biết
ngày giao dịch. Đề xuất: áp `fee` theo **ngày install** của cohort, chấp nhận sai số trong cửa sổ ≤ N ngày quanh
ngày chuyển mức. Phương án kỹ hơn: tách phần tăng thêm `IAP_N − IAP_(N−1)` và gán vào ngày install + N.

Hệ quả hữu ích: với N ≤ 30 (và nói chung N < 365), mức "sub sau một năm trả phí" (Apple 15%) **gần như không bao
giờ áp dụng** cho user mới, vì Apple đếm số ngày trả phí theo subscriber và theo subscription group [P3 §85% net
revenue after one year]. Ngoại lệ: user cũ cài lại đã tích luỹ đủ năm.

## 1. Định nghĩa metric của Adjust

### 1.1 Các metric revenue

Nguồn: glossary metric của Adjust [A1], mục theo API ID.

| API ID | Ý nghĩa (diễn giải) |
|--------|---------------------|
| `revenue` | in-app revenue, tính từ revenue event do Adjust SDK gửi hoặc ghi nhận qua S2S |
| `revenue{cal}_{period}` | in-app revenue của user install trong khoảng ngày đã chọn, phát sinh trong cohort period |
| `revenue_total{cal}_{period}` | in-app revenue **cộng dồn** của cohort đó đến hết cohort period |
| `ad_revenue` | doanh thu từ việc hiển thị quảng cáo trong app |
| `ad_revenue_total{cal}_{period}` | ad revenue cộng dồn của cohort trong cohort period |
| `all_revenue` | công thức `(revenue + ad_revenue) + subscrevnt_revenue` |
| `all_revenue_total_{period}` | công thức `ad_revenue_total + revenue_total + subscription_revenue_total` |
| `subscrevnt_revenue` | tổng revenue các subscription event, gồm cả **refund** và refund reversed (²) |
| `subscription_roas_{period}` | `subscription_revenue_total_{period} / cost` |
| `roas_iap_{period}` | `revenue_total_{period} / cost`; `roas_ad` dùng `ad_revenue_total` |

(²) Công thức đầy đủ: activation + discounted offer + reactivation + refund + renewal + renewal from billing retry
\+ unknown + refund reversed [A1 §subscrevnt_revenue].

- Các biến thể `_dN` của puller là `{cohort_period}` = `dN` trong các ID trên [A1 §Cohorted performance].
- `cohort_maturity`: `immature` trả giá trị cộng dồn hiện tại kể cả cohort chưa đủ N ngày; `mature` trả 0 cho cohort
  chưa đủ ngày [A3 §cohort_maturity]. Puller không gửi tham số này; default chưa xác minh.
- Trong glossary không có metric nào tên "net revenue" hay "revenue after store fee". Thứ gần nhất là
  `gross_profit = all_revenue − cost`, nghĩa là trừ chi phí quảng cáo chứ không trừ phí store [A1 §gross_profit].

### 1.2 Adjust có tự trừ phí store/thuế không?

- **Mặc định: không.** `revenue` là revenue event do app gửi [A1 §revenue]. SDK nhận `revenue` (double) và
  `currency` (ISO 4217) qua `setRevenue` [A4 §Record event revenue]. Adjust chỉ quy đổi tiền tệ khi báo cáo
  (tham số `currency` [A3]).
- **Tuỳ chọn có sẵn:** "IAP revenue mode". Mode này áp một phép tính lên doanh thu IAP gross để ra biên lợi nhuận
  gần đúng, và mức trừ lan sang mọi metric dùng IAP revenue [A2 §IAP revenue mode]. Trên API, tham số là
  `iap_revenue_mode` với các mức 100/85/70/60 [A3 §iap_revenue_mode]. Mô tả trên API ghi nhầm là "gross ad revenue";
  tên tham số và bài Datascape cho thấy nó áp cho IAP. Đây là hệ số phẳng: không phân biệt storefront, SBP hay thuế
  từng nước.
- Ví dụ của chính Adjust [A2 §IAP revenue mode]: giao dịch 100 USD ở UK, giá đã gồm VAT 20% nên giá trước VAT là
  83.33; Apple lấy 30% của giá trước VAT nên còn 58.33, tức khoảng 60%. Ví dụ này xác nhận giả định của Adjust: số
  app gửi lên là giá gồm VAT.
- Nội dung `revenue` phụ thuộc hoàn toàn vào bên gửi. Ví dụ: tích hợp Superwall → Adjust (S2S) cho chọn gửi
  "Revenue" (giá đầy đủ) hoặc "Proceeds" (đã trừ phí store) [A13 §reporting mode]. Vì vậy cần tham số `basis_iap`.

### 1.3 Subscription revenue

- Adjust Subscriptions lấy dữ liệu từ thông báo server của store: App Store Server Notifications + App Store Server
  API trên iOS, Real-time developer notifications trên Google Play. SDK phải từ v4.22.0 [A8 §Set up your app,
  §Set up the Adjust SDK].
- SDK gửi kèm `price` và `currency`. Android: `price` tính bằng micro-units theo tài liệu Google; iOS: `price` là
  NSDecimalNumber, currency lấy theo `priceLocale` [A9 §1. Instantiate] [A10].
- Có 17 loại event. **Refund chỉ có trên iOS**; Android không có refund event, có `revoked` [A7 §Subscription events].
- Adjust **không** ghi subscription revenue là gross hay net, có thuế hay không (**UNVERIFIED**). Suy luận: nếu lấy
  từ giá giao dịch của store thì đó là giá khách trả (gồm VAT ở nước định giá gồm thuế).
- Subscription revenue nằm ở metric riêng và được cộng **riêng** vào `all_revenue` [A1 §all_revenue]. Nếu app vừa
  bật Subscriptions vừa gửi giao dịch sub thành revenue event thì `all_revenue` đếm sub hai lần. Đây là lý do cần
  tham số `sub_in_revenue`.

### 1.4 Purchase verification

- Purchase verification chỉ phân loại revenue event thành passed / failed / not verified / unknown. Nó **không đổi
  số tiền** [A11 §How it works].
- Khi bật, Datascape chỉ đưa revenue đã verify thành công vào báo cáo [A12 §Purchase verification reporting]. Report
  API có xử lý giống vậy không thì **UNVERIFIED**.

### 1.5 Có setting nào gộp ad revenue vào `revenue` không?

- Không tìm thấy trong tài liệu Adjust. Ad revenue từ SDK (`trackAdRevenue`, source như `applovin_max_sdk`,
  `admob_sdk`, `ironsource_sdk`…) có object và metric riêng [A5 §Instantiate an AdjustAdRevenue object]. Ad revenue
  chỉ xuất hiện cùng in-app revenue trong nhóm metric "All revenue" [A6 §Available metrics].
- Một rủi ro trùng lặp khác nằm ở **chính `ad_revenue`**: chọn nhiều ad revenue source của cùng một partner (ví dụ
  bản SDK và bản API) thì Datascape trả về dữ liệu trùng [A2 §Ad revenue sources]. Kết nối API lấy dữ liệu ở cấp
  account nên có thể trùng với dữ liệu gửi qua SDK [A6 §Filter ad revenue data by source]. Report API có tham số
  `ad_revenue_sources` [A3]; puller hiện không gửi.

### 1.6 Chẩn đoán tỷ lệ ~1.97x (Android)

Giả thuyết xếp theo khả năng:

1. App gọi `AdjustEvent.setRevenue` với giá trị ad impression, song song với `trackAdRevenue`, có thể qua hai event
   token. Khi đó tiền vào `revenue` (vì `revenue` = revenue events [A1]) và lặp lại cùng tỷ lệ mỗi ngày.
2. Một tích hợp S2S của bên thứ ba gửi ad revenue thành event.
3. Có setting của Adjust gộp ad revenue vào revenue: không có bằng chứng (xem §1.5).

Các bước xác nhận (chỉ đọc):

- Gọi Events endpoint để lấy slug của app [A14 §Return events].
- Kéo `{event_slug}_revenue` và `{event_slug}_events` theo ngày, so với `ad_revenue` và `ad_impressions` [A1].
- Event nào có revenue ≈ `ad_revenue`, hoặc số event ≈ số impression, là echo.
- Sau đó khai `iap_ad_echo = EXCLUDE_SLUGS`. Với app thuần IAA, có thể bỏ hẳn `revenue_total_dN`.

## 2. `ad_revenue` từ mediation có phải tiền publisher thực nhận?

- **AdMob:** `AdValue` tính bằng micros, mỗi giá trị kèm precision. `ESTIMATED` là ước tính từ dữ liệu tổng hợp,
  `PRECISE` là giá thực trả cho ad đó, `PUBLISHER_PROVIDED` là ví dụ CPM thủ công trong mediation group
  [M1 §Overview, §precision types]. "Estimated earnings" trong báo cáo được định nghĩa là earnings của publisher
  tích luỹ trong kỳ, có thể thay đổi [M2 §Estimated earnings]. Tài liệu không nói thẳng là "net of Google share"
  (**UNVERIFIED** dạng câu chữ). Ngữ nghĩa "your earnings" chỉ phần publisher được trả.
- **AppLovin MAX:** `getRevenue()` trả USD và có thể là −1 khi lỗi. `getRevenuePrecision()` có các giá trị
  `exact` (đấu giá real-time), `estimated` (Auto-CPM / FB bidding), `publisher_defined`, `undefined`
  [M3 §Impression-Level User Revenue API]. Reporting API ghi `estimated_revenue` là doanh thu ước tính bằng USD
  [M6]. Không tài liệu nào nói net hay gross so với phần của network (**UNVERIFIED**).
- **Unity LevelPlay:** `revenue` là doanh thu sinh ra cho impression, tính bằng USD, ước tính hoặc chính xác tuỳ
  `precision` (BID / RATE / CPM) [M5 §Field descriptions]. Tài liệu không nói net hay gross (**UNVERIFIED**).
- Kết luận cho công thức: giữ `ad_revenue` như owner đã chốt. Lưu ý đây là **ước tính tại thời điểm impression**,
  có thể lệch với số network thanh toán cuối tháng (AdMob nói rõ estimated earnings có thể thay đổi [M2]).

## 3. Apple App Store: commission (cập nhật đến 2026-12-15)

### 3.1 Mức chuẩn và các chương trình

- **Chuẩn:** 30% trên giá khách trả. Riêng sub tự gia hạn mà khách đã tích luỹ hơn một năm trả phí trong cùng
  subscription group: 15% cho các lần gia hạn sau. Giá dùng để tính commission là **giá đã trừ mọi khoản thuế**
  [P1 §Schedule 2 3.4(a)].
- **Sub:** năm đầu developer nhận 70% (trừ thuế), sau một năm nhận 85% [P3 §85% net revenue after one year].
  - Ngày dùng thử miễn phí và ngày gia hạn kéo dài không được tính vào số ngày trả phí.
  - Gián đoạn ≤ 60 ngày thì vẫn cộng tiếp; khách quay lại sau 60 ngày thì đếm lại từ đầu.
  - Đếm riêng theo từng subscription group.
- **Small Business Program (SBP)** [P2 §The basics, §Proceeds eligibility, Q&A] [P1 §Schedule 2 3.4(b)]:
  - Mức phí: 15%.
  - Điều kiện: proceeds ≤ USD 1M trong năm dương lịch trước **và** trong năm hiện tại. Proceeds là doanh số sau
    commission và một số khoản thuế/điều chỉnh, cộng chung cho mọi Associated Developer Account (sở hữu > 50% hoặc
    có quyền quyết định).
  - Đăng ký: Account Holder đăng ký và chấp nhận Paid Apps agreement mới nhất.
  - Thời điểm hiệu lực: proceeds được điều chỉnh từ 15 ngày sau cuối tháng tài chính được duyệt.
  - Vượt USD 1M trong năm: áp mức chuẩn cho phần còn lại của năm [P1 §3.4(b)].
  - Năm sau proceeds ≤ USD 1M thì có thể được duyệt lại vào năm kế tiếp.
  - Thành viên SBP nhận 85% cho sub ngay từ đầu [P3].
- **Video Partner Program:** developer nhận 85% doanh số từ khách đăng ký qua In-App Purchase. Cần ký addendum riêng
  và tích hợp các công nghệ Apple [P4].
- **News Partner Program:** commission 15% cho sub đủ điều kiện ngay từ ngày đầu [P5].
- **Mini Apps Partner Program** (từ 2025-11-13): commission 15% cho In-App Purchase đủ điều kiện. Yêu cầu dùng
  Declared Age Range API và Advanced Commerce API [P6].

### 3.2 Ngoại lệ theo storefront (quan trọng cho 2026)

| Storefront | Hiệu lực | Chuẩn (IAP) | SBP / chương trình / sub sau năm 1 | Nguồn |
|------------|----------|-------------|------------------------------------|-------|
| Trung Quốc đại lục | 2026-03-15 | 25% | 12% | [P9] |
| Đài Loan | 2026-10-31 | 26% | không nêu trong thông báo (UNVERIFIED) | [P10] |
| EU (App Store) | 2026-10-01 | 26% | 15% | [P7 §Business terms] [P8] |
| Nhật (App Store) | DPLA Att. 12 (12/2025); ngày áp UNVERIFIED | 21% + 5% phí thanh toán | 10% + 5% | [P11] |
| Brazil (App Store) | DPLA 2026-06-18; ngày áp UNVERIFIED | 21% + 5% phí thanh toán | 10% + 5% | [P12] |

- **EU, DMA:**
  - Từ 2026-10-01 mọi developer ở EU chuyển sang một bộ điều khoản duy nhất [P7 §What's new] [P8].
  - Core Technology Fee (tính theo install) được thay bằng **Core Technology Commission 5%**. CTC chỉ áp cho app phân
    phối ngoài App Store, tính trên giá trừ thuế giao dịch.
  - Initial Acquisition Fee và Store Services Fee bị bỏ.
  - Trên App Store: IAP 26% / 15%. Thanh toán thay thế trong app 20% / 10%. "Store services commission" cho
    out-of-app offer có link: 15% / 10%, chỉ tính doanh số trong 7 ngày sau khi bấm link [P7 §Business terms].
  - Commission áp trên giá khách trả; thuế tính theo DPLA [P7].
  - Trước đó, thông báo 2025-06-26 đã có các tầng initial acquisition fee / store services fee và kế hoạch chuyển
    CTF sang CTC [P18]. Các tầng này đã hết hiệu lực từ 2026-10-01 [P7].
- **US, anti-steering:**
  - Từ 2025-05-01, App Review Guidelines cho phép app trên storefront US có nút, link và lời kêu gọi mua ngoài IAP
    [P13 §3.1.1(a), §3.1.3; news 2025-05-01].
  - Apple có được thu commission trên giao dịch qua link-out ở US hay không vẫn đang tranh tụng. Trang chính thức
    của Apple chưa công bố mức nào (**UNVERIFIED**, chỉ có nguồn thứ cấp).
  - Giao dịch qua web không đi qua StoreKit nên thường không vào `revenue` của Adjust, trừ khi app tự gửi.

### 3.3 Thuế và proceeds

- Giá khách trả **đã gồm** các loại thuế Apple thu và nộp theo Schedule 2. Riêng **US và Canada**, sales tax được
  cộng thêm vào hoá đơn [P14 §price].
- Proceeds = giá khách trả − thuế áp dụng − commission của Apple [P14] [P17 §Partner Share].
- Apple trừ commission và thuế đã thu rồi chuyển phần còn lại cho developer [P1 §Schedule 2 3.5]. Việc ai thu và nộp
  thuế ở từng nước theo Exhibit B [P1 §3.2].
- Ví dụ: Apple giải thích giá storefront US hiển thị chưa gồm thuế, nên việc California áp sales tax từ 2027-01-01
  không làm đổi proceeds của developer [P15]. Cùng thông báo đó, Apple sửa proceeds khi Botswana và Rwanda áp VAT.
  Điều này cho thấy ở nước giá gồm thuế, thuế tăng thì proceeds giảm [P15].
- StoreKit: `Product.price` là "giá" sản phẩm bằng tiền tệ địa phương, `displayPrice` là chuỗi hiển thị
  [P16]. Trang StoreKit không nói về thuế. Suy luận từ định nghĩa "customer price" [P14]: số này **gồm VAT** ngoài
  US/CA và **chưa gồm** sales tax ở US/CA (**UNVERIFIED** dạng câu chữ trên trang StoreKit).

## 4. Google Play: service fee (cập nhật đến 2026-12-15)

### 4.1 Cấu trúc mới, áp theo vùng và theo "new install"

- Lịch rollout [G2 §Timeline] [G1]:
  - EEA, UK, US: 2026-06-30.
  - AU, JP: 2026-09-30.
  - KR, TR, ZA: 2026-12-31.
  - Các vùng còn lại: 2027-09-30.
  - Chương trình mới (Apps Experience, Games Level Up bản mới) mở cho AU, EEA, JP, UK, US từ 2026-09-30.
- **New install:** user có lần cài đặt đầu tiên (hoặc lần cập nhật đầu tiên từ Play) **vào hoặc sau** ngày rollout
  của vùng đó [G1] [G2 §FAQ].
- Billing fee 5% cộng thêm khi giao dịch dùng Google Play Billing (và khi mua app trả phí lần đầu). Không áp cho
  alternative billing hay external web link [G1] [G10].

| Loại giao dịch (vùng đã rollout) | New install | Existing install |
|----------------------------------|-------------|------------------|
| Sub tự gia hạn | 10% + 5% | 10% + 5% |
| USD 1M earnings đầu năm (UNVERIFIED, xem dưới) | 10% + 5% | 10% + 5% |
| Khác, mức chuẩn | 20% + 5% | 25% + 5% (link web 20%) |
| Khác, có tham gia chương trình | 15% + 5% | 20% + 5% (link web 15%) |

Nguồn bảng: [G1 §For transactions with users in Australia, the EEA, Japan, UK, or US] [G2 §Service fee for
transactions on New/Existing Installs].

Kiểm tra chéo 2026-12-15: đọc lại [G1] lần hai thì bảng mới **không** thấy dòng "USD 1M earnings đầu năm", chỉ phân biệt
new / existing install. Hai lần đọc mâu thuẫn (bảng trên trang bị làm phẳng khi đọc), nên dòng đó là **UNVERIFIED**
cho tới khi có người mở trang trên trình duyệt xác nhận. Các dòng sub, mức chuẩn, chương trình và billing fee 5% thì
khớp giữa hai lần đọc.

Hệ quả cho cohort UA: user mới cài sau ngày rollout là new install. Nếu dùng Play Billing, phí hiệu dụng cho IAP của
new install là 20% + 5% = 25% (không phải 30%), sub là 10% + 5% = 15%. Có hay không mức thấp hơn cho USD 1M đầu năm
thì chưa xác minh (xem trên).

### 4.2 Các vùng chưa rollout (mô hình cũ)

- Tầng 15%: 15% cho USD 1M earnings đầu năm, 30% cho phần vượt. Sub tự gia hạn 15% bất kể doanh thu. Có thể ≤ 15%
  với chương trình như Play Media Experience [G1 §For all remaining markets].
- Tầng 15% phải **đăng ký**: cần payments profile, Account Group, khai đủ ADA và chấp nhận điều khoản. Hiệu lực từ
  ngày hoàn tất đăng ký [G3 §Enrollment].
- Tính theo năm dương lịch, cộng chung earnings của mọi ADA. Vượt USD 1M thì áp 30% cho **phần còn lại của năm**.
  Quy đổi sang USD theo tỷ giá cập nhật trong ngày [G3 §15% service fee, FAQ].
- Alternative billing ở Hàn Quốc và Ấn Độ: phí bằng phí Play Billing trừ 4% [G1].
- Ở cấu trúc mới, mức "USD 1M đầu năm" có còn đòi đăng ký tầng 15% không thì **UNVERIFIED**.

### 4.3 US sau Epic v. Google

- Có các chương trình alternative billing và external content links cho user US.
- Developer phải báo cáo giao dịch và trả service fee từ **2026-10-01** theo bản cập nhật 2026-07-22. Với external
  links, hạn báo cáo lượt tải và trả phí lùi đến 2027-02-01 [G8] [G9].
- Mức phí lấy theo bảng new/existing install ở trên [G8] [G9].

### 4.4 Thuế và giá

- Ở các nước định giá gồm thuế (EEA, UK, Nhật, Hàn Quốc, Úc…; danh sách không có US và Canada), giá hiển thị cho
  người mua phải bằng số tiền thanh toán, tức là đã gồm VAT [G4 §Tax rates and VAT].
- Ở US, Google tự xác định, thu và nộp sales tax cho các bang được liệt kê [G4 §United States].
- Service fee "tính và thu dựa trên giá bán" và không bao gồm thuế giao dịch [G5 §3.4].
- Ở nước developer tự nộp VAT, Google chuyển toàn bộ tiền thuế cho developer và tính phí trên **giá net**. Ví dụ
  của Google: giá 100 JPY, VAT 20% → giá trước VAT 83, developer nhận 58 sau 70/30 [G4 §Change app prices].
- Báo cáo earnings có cột "Tax-exclusive Item Price" và các dòng thuế riêng [G6].
- Với nước Google tự nộp thuế, "phí tính trên giá chưa thuế" được ngụ ý nhưng không có câu khẳng định trực tiếp
  (**UNVERIFIED** dạng câu chữ).
- `ProductDetails`: `getFormattedPrice` ghi rõ ở nước định giá chưa thuế thì giá **không gồm** thuế.
  `getPriceAmountMicros` là giá đã làm tròn theo tiền tệ địa phương [G7]. Suy ra: ở nước định giá gồm thuế, giá app
  gửi lên Adjust đã gồm VAT.

## 5. Refund và chargeback

- **Adjust, revenue event (IAP):** không có tài liệu mô tả cơ chế trừ refund hay gửi revenue âm (**UNVERIFIED**:
  không tìm thấy). Coi `revenue_total_dN` là số trước refund.
- **Adjust Subscriptions:**
  - iOS có event `refund`. Công thức `subscrevnt_revenue` cộng cả `refund_revenue` và `refund_reversed_revenue`
    [A1 §subscrevnt_revenue] [A7], nên refund trên iOS được phản ánh. Dấu âm của khoản này **UNVERIFIED**.
  - Android không có refund event [A7], nên sub Android trong Adjust có thể là số trước refund.
- **Apple:**
  - Apple có thể hoàn tiền cho khách trong 90 ngày, và developer hoàn lại cho Apple khoản tương ứng
    [P1 §Schedule 2 6.3].
  - Báo cáo tài chính ghi refund bằng Quantity âm; Extended Partner Share = Quantity × Partner Share (proceeds mỗi
    đơn vị) [P17 §Financial report fields] [P17b].
  - Suy ra developer mất **proceeds** của đơn đó, nghĩa là phần commission cũng không còn tính. Câu chữ "amount equal
    to the price" trong hợp đồng khác với cách báo cáo, nên chi tiết này **UNVERIFIED**.
  - App Store Connect Analytics có sẵn "Refunded Proceeds" và "Proceeds Refund Rate" [P17c], dùng được để đặt `ρ`.
- **Google:**
  - Google hoàn tiền theo chính sách và khấu trừ vào khoản trả developer. Tiền hoàn cho khách có thể không gồm thuế
    đã thu [G5 §3.8].
  - Báo cáo có các dòng "Google fee refund" và "Tax refund", tức phí được hoàn cùng giao dịch [G6].
  - Chargeback được ghi bằng giá mua trừ service fee, cộng thêm phí chargeback của tổ chức tài chính [G6].
- Hệ quả: với refund, phần mất của developer xấp xỉ **net** của giao dịch, nên nhân `(1 − ρ)` lên phần net là đúng
  thứ tự. Chargeback trên Google tốn thêm phí ngân hàng (nhỏ, bỏ qua được).

## 6. Công thức và trade-off

Công thức và bảng tham số ở phần Tóm tắt. Các lựa chọn thiết kế:

1. **κ lý thuyết hay κ hiệu chỉnh.**
   - Lý thuyết: minh bạch, cập nhật ngay, nhưng phải duy trì bảng phí theo storefront/ngày và cần mix quốc gia để
     tính `t`. Dữ liệu Adjust hiện không có dimension country.
   - Hiệu chỉnh (`κ_obs`): đúng định nghĩa "tiền thực nhận", nhưng trễ khoảng một tháng và trộn cả sai lệch tracking.
   - Đề xuất: dùng κ lý thuyết làm mặc định, thay bằng `κ_obs` hằng tháng khi có báo cáo store.
2. **Thêm dimension `country` vào query Adjust.** Cho phép áp đúng phí theo storefront (EU 26%, CN 25%…) và VAT
   từng nước. Đổi lại, số dòng nhân thêm theo số quốc gia. Có thể chỉ bật cho app IAP/Sub/Hybrid, hoặc chỉ ở cấp
   campaign.
3. **Không dùng `iap_revenue_mode` khác 100.** Nó chỉ có 4 mức phẳng, không biết SBP, storefront hay ngày chuyển
   mức. Pipeline tự tính κ thì truy vết được.
4. **Ngưỡng USD 1M tính theo tài khoản developer** (Apple: Associated Developer Accounts; Google: Account Group), áp
   theo năm dương lịch [P1] [G3]. Vì vậy `fee_iap[]` nên khai ở cấp publisher với ngày vượt ngưỡng. Mặc định theo
   phương án an toàn (không SBP / không tầng 15%) cho đến khi owner xác nhận đã đăng ký.
5. **Bảng default khi chưa có dữ liệu** (đây là giả định của báo cáo, không phải sự kiện từ nguồn):
   - iOS ngoài SBP: `fee_iap` 0.30 (EU/JP/BR/TW 0.26, CN 0.25 theo ngày hiệu lực); `fee_sub` 0.30 năm đầu.
   - iOS có SBP: 0.15 (CN 0.12).
   - Android, vùng đã rollout, new install: IAP 0.25, sub 0.15 (mức 0.15 cho USD 1M đầu năm: UNVERIFIED).
   - Android, vùng chưa rollout: 0.15 / 0.30 / sub 0.15.
   - `t`: 0 cho app gần như thuần US/CA. Các app khác cần hiệu chỉnh từ báo cáo store; không có default từ nguồn gốc.

## Chưa xác minh

1. Adjust có setting nào (cấp account/app) gộp ad revenue vào `revenue` không. Không thấy trong tài liệu, nhưng
   không chứng minh được là không có. Cần hỏi Adjust support hoặc chạy chẩn đoán §1.6.
2. Default của `iap_revenue_mode` trên Report Service khi không gửi tham số, và mode này có áp cho
   `subscription_revenue_total` không.
3. Adjust subscription revenue là gross hay net, có gồm thuế không, lấy giá từ SDK hay từ store notification.
   Dấu của `refund_revenue`. Cách Android phản ánh refund/revoke.
4. Adjust có cơ chế refund cho revenue event IAP không (revenue âm qua S2S?).
5. Report Service có loại revenue chưa verify (khi bật Purchase verification) giống Datascape không.
6. `ad_revenue` từ AdMob, MAX, LevelPlay có phải phần đã trừ share của network không: không có câu chữ trực tiếp.
7. Apple: ngày áp mức 21%+5% ở Nhật và Brazil. Mức SBP/chương trình ở Đài Loan. Mức EU 26% có tự động áp cho
   developer chưa ký Attachment 14 không.
8. Apple: commission trên giao dịch link-out ở US. Đang tranh tụng, chỉ có nguồn thứ cấp (đề xuất của Apple
   2026-08-13, phán quyết Ninth Circuit).
9. Apple: khi refund, developer hoàn lại "giá" (theo câu chữ hợp đồng) hay proceeds (theo báo cáo tài chính).
10. StoreKit `Product.price` gồm VAT: suy ra từ định nghĩa "customer price", trang StoreKit không nói.
11. Google: phí tính trên giá chưa thuế ở nước Google tự nộp thuế (ngụ ý, không có câu trực tiếp). Mức "USD 1M đầu
    năm" ở cấu trúc mới có cần đăng ký không. Chi tiết yêu cầu của chương trình Apps Experience. Billing fee ở các
    vùng chưa rollout.
12. Metric per-event cohort `{event_slug}_{period}_revenue_cohort` là cộng dồn hay theo kỳ (cần nếu lọc IAP theo
    slug).
13. Nguyên nhân thực của tỷ lệ ~1.97x trên app Android: cần dữ liệu thật (§1.6).

## Nguồn

Adjust

- [A1] Adjust metrics glossary: https://help.adjust.com/en/article/datascape-metrics-glossary (mục theo API ID)
- [A2] Set up your view in Datascape: https://help.adjust.com/en/article/set-up-your-view-in-datascape
  (§IAP revenue mode, §Ad revenue sources)
- [A3] Report Service, reports endpoint: https://dev.adjust.com/en/api/rs-api/reports/
  (§iap_revenue_mode, §ad_revenue_sources, §cohort_maturity, §attribution_source, §currency)
- [A4] Android SDK, events: https://dev.adjust.com/en/sdk/android/features/events (§Record event revenue)
- [A5] Android SDK, ad revenue: https://dev.adjust.com/en/sdk/android/features/ad-revenue
- [A6] Ad revenue reporting: https://help.adjust.com/en/article/ad-revenue-reporting
- [A7] Manage subscription data: https://help.adjust.com/en/article/manage-subscription-data (§Subscription events)
- [A8] Set up subscriptions: https://help.adjust.com/en/article/subscription-recording-setup
- [A9] Android SDK, subscriptions: https://dev.adjust.com/en/sdk/android/features/subscriptions
- [A10] iOS SDK, subscriptions: https://dev.adjust.com/en/sdk/ios/features/subscriptions
- [A11] Purchase verification: https://help.adjust.com/en/article/purchase-verification (§How it works)
- [A12] Purchase verification reporting: https://help.adjust.com/en/article/purchase-verification-reporting
- [A13] Superwall integration: https://dev.adjust.com/en/sdk/ios/integrations/superwall/
- [A14] Events endpoint: https://dev.adjust.com/en/api/rs-api/events/

Mediation

- [M1] AdMob impression-level ad revenue: https://developers.google.com/admob/android/impression-level-ad-revenue
- [M2] AdMob reports glossary: https://support.google.com/admob/table/9462111 (§Estimated earnings)
- [M3] AppLovin MAX advanced settings: https://support.applovin.com/en/max/android/overview/advanced-settings/
  (§Impression-Level User Revenue API)
- [M4] AppLovin user-level ad revenue API: https://support.applovin.com/en/max/reporting-apis/user-level-ad-revenue-api/
- [M5] Unity LevelPlay ILR SDK API:
  https://docs.unity.com/en-us/grow/levelplay/platform/fundamentals/impression-level-revenue-sdk-api
- [M6] AppLovin MAX revenue reporting API: https://support.applovin.com/en/max/reporting-apis/revenue-reporting-api

Apple

- [P1] Apple Developer Program License Agreement, Schedule 2 (§3.2, §3.4(a), §3.4(b), §3.5, §6.3):
  https://developer.apple.com/support/terms/apple-developer-program-license-agreement/
- [P2] App Store Small Business Program: https://developer.apple.com/app-store/small-business-program/
- [P3] Auto-renewable subscriptions: https://developer.apple.com/app-store/subscriptions/
- [P4] Video Partner Program: https://developer.apple.com/programs/video-partner/
- [P5] News Partner Program: https://developer.apple.com/programs/news-partner/
- [P6] Mini Apps Partner Program (2025-11-13): https://developer.apple.com/news/?id=xcz1s7cz
- [P7] Changes for apps in the EU: https://developer.apple.com/support/dma-and-apps-in-the-eu/
  (§What's new, §Business terms for apps in the EU)
- [P8] News 2026-08-18, EU: https://developer.apple.com/news/?id=gmws0jgp
- [P9] News 2026-03-13, China storefront: https://developer.apple.com/news/?id=dadukodv
- [P10] News 2026-10-29, Taiwan storefront: https://developer.apple.com/news/?id=w9mxlhek
- [P11] App distribution in Japan: https://developer.apple.com/support/app-distribution-in-japan/ (§New business
  terms); news 2025-12-17: https://developer.apple.com/news/?id=074b3wzz
- [P12] App distribution in Brazil: https://developer.apple.com/support/app-distribution-in-brazil/ (§New business
  terms); news 2026-06-18: https://developer.apple.com/news/?id=dhwadr2x
- [P13] App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/ (§3.1.1(a), §3.1.3); news
  2025-05-01: https://developer.apple.com/news/?id=9txfddzf
- [P14] Glossary, price: https://developer.apple.com/help/glossary/price
- [P15] News 2026-11-17, tax and price updates: https://developer.apple.com/news/?id=4o5ie73a
- [P16] StoreKit `Product.price` / `displayPrice`: https://developer.apple.com/documentation/storekit/product/price
- [P17] Financial report fields:
  https://developer.apple.com/help/app-store-connect/reference/reporting/financial-report-fields/
- [P17b] Summary Sales Report:
  https://developer.apple.com/help/app-store-connect/reference/reporting/summary-sales-report/
- [P17c] App Store Connect Analytics, Sales:
  https://developer.apple.com/help/app-store-connect-analytics/monetization/sales/
- [P18] News 2025-06-26, EU: https://developer.apple.com/news/?id=awedznci

Google

- [G1] Service fees: https://support.google.com/googleplay/android-developer/answer/112622
- [G2] Understanding Google Play's lower service fees:
  https://support.google.com/googleplay/android-developer/answer/16954621
- [G3] Changes to Google Play's service fee in 2021:
  https://support.google.com/googleplay/android-developer/answer/10632485
- [G4] Tax rates and VAT: https://support.google.com/googleplay/android-developer/answer/138000
  (§tax-inclusive pricing, §United States, §Change app prices)
- [G5] Developer Distribution Agreement (§3.4, §3.5, §3.8; bản tải về hiển thị tiếng Việt, hiệu lực 2025-09-15):
  https://play.google/developer-distribution-agreement.html
- [G6] Download and export monthly reports: https://support.google.com/googleplay/android-developer/answer/6135870
- [G7] `ProductDetails.OneTimePurchaseOfferDetails`:
  https://developer.android.com/reference/com/android/billingclient/api/ProductDetails.OneTimePurchaseOfferDetails
- [G8] Alternative billing for US users: https://support.google.com/googleplay/android-developer/answer/16497028
- [G9] External content links program, US: https://support.google.com/googleplay/android-developer/answer/16470497
- [G10] Android Developers Blog, 2026-06: https://android-developers.googleblog.com/2026/06/play-expanded-billing.html
