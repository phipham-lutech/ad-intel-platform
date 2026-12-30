# Campaign drawer và Creative: spec màn hình và contract

Ngày: 2026-12-16. Người dùng: team UA (Media Buyer, UA Lead). Dữ liệu thật: 2 Ad Account Meta đang theo dõi, 90 ngày
delivery, Cohort Adjust D0…D30 theo Campaign (Adjust chưa trả creative, `fact_cohort_daily.creative_id` đều NULL).

## Mục tiêu

1. Bấm một Campaign trong danh sách → drawer trượt từ phải, 2 tab: **Tổng quan** (tóm tắt + chart) và **Chi tiết**.
   Khách hàng đang đọc số theo kiểu bảng pivot tô màu (cost, ROAS Ads/Sub/All D0, Ad Rev D0, Sub Rev D0, Ad Rev Dn theo
   ngày/campaign/quốc gia). Không tái tạo bảng tô màu đó; trình bày lại để đọc nhanh hơn.
2. Trang Creative: bố cục lại, hiện **mọi thông tin đã cào về**, làm bằng chứng hệ thống đang làm gì (nguồn, lúc đồng
   bộ, liên kết pHash, thuộc tính AI).

Không có dữ liệu quốc gia (delivery và Adjust đều không kéo dimension country): không hiển thị phần quốc gia, ghi vào
mục Chưa giải quyết.

## Định nghĩa số liệu

- Mọi phép chia nằm ở `data-core` (ADR 0001); frontend và api chỉ hiển thị, không chia.
- **D0**: doanh thu Cohort ở tuổi d0 của các ngày install. **Dn**: với mỗi ngày install, tuổi lớn nhất trong
  {d0,d1,d3,d7,d14,d30} mà đã đạt (`install_date + age_days < today`, tức ngày UTC+7 kết thúc tuổi đó đã qua, cùng quy
  tắc `matured` của cohort curve) và có dữ liệu; tổng Dn cộng các giá trị đó. Ngày nào dùng tuổi nào thì trả kèm
  `dn_age`.
- Doanh thu tách 3 luồng `ad` / `iap` / `sub`, mỗi luồng là phần **được tính** theo ADR 0012 (IAA = ad_revenue; IAP và
  Sub đã trừ phí store, thuế, refund theo cài đặt App), nên `ad + iap + sub = counted`. Luồng mà App không tính thì
  trả `value: "0"` nếu dữ liệu đã có.
- ROAS luồng X = doanh thu được tính của X / Spend của các ngày install đó.
- Installs: `installs` là Attributed Install của Adjust; `platform_installs` là Meta báo (click-through +
  view-through), dùng làm dự phòng khi Adjust không có cấp Creative và luôn được gắn nhãn "Meta báo".
- Mọi số dùng kiểu `Metric { value: string | null, pending: boolean }`; pending hiển thị dấu gạch, có tooltip lý do.

## Contract API mới (public, qua NestJS → `contracts/openapi.yaml`)

```ts
// GET /campaigns/{id}/daily?from&to   (mặc định 30 ngày tới hôm nay UTC+7, giống /campaigns/{id})
// GET /creatives/{id}/daily?from&to   (cùng shape; cấp Creative thường không có Cohort → Metric pending)
DailyReport {
  from: date; to: date;
  freshness: { delivery_synced_at: date-time | null; cohort_synced_at: date-time | null };
  totals: DailyFigures;            // dn_age = null ở totals
  days: DailyRow[];                // mọi ngày có Delivery trong khoảng, cũ → mới
}
DailyRow = { date: date } & DailyFigures
DailyFigures {
  spend: string;                   // USD, "0.0000" nếu không chi
  impressions: Metric; link_clicks: Metric;
  cpm: Metric; ctr: Metric; cpc: Metric;            // ctr là tỷ lệ 0..1
  installs: Metric; platform_installs: Metric;
  cpi: Metric; ipm: Metric; platform_cpi: Metric;
  hook_rate: Metric;                                  // hook_views / impressions, 0..1
  revenue_d0: RevenueSplit; roas_d0: RevenueSplit;    // roas là tỷ lệ (1.0 = 100%)
  revenue_dn: RevenueSplit; roas_dn: RevenueSplit;
  dn_age: CohortAge | null;
}
RevenueSplit { ad: Metric; iap: Metric; sub: Metric; counted: Metric }
```

Mở rộng `CreativeDetail` (thêm field, không đổi field cũ):

```ts
first_delivery_date: date | null; last_delivery_date: date | null; last_synced_at: date-time | null;
delivery: DailyFigures;                 // tổng theo khoảng from/to của request
campaigns: { id; name; platform; app_name: string | null; os: Os; status; spend: string; impressions: Metric }[];
ads: { id; external_id; name; status; campaign_id; campaign_name; spend: string }[];   // tối đa 200, Spend giảm dần
ai_analysis: { model: string; analyzed_at: date-time; summary: string | null; raw: object } | null;
```

`GET /creatives/{id}` nhận thêm `from`, `to` như `/campaigns/{id}`.

Mở rộng `CreativeRow` (danh sách): `impressions`, `ctr`, `cpm`, `platform_installs`, `platform_cpi`
(đều `Metric`), `campaign_count: number`, `first_delivery_date`, `last_delivery_date`.

Sửa dữ liệu Creative:

- `hook_rate` đang ra pending ở mọi Creative: tìm nguyên nhân (nghi `hook_views` NULL ở một phần dòng làm cả tổng
  pending) và sửa để Creative video có số; Creative ảnh trả `value: null, pending: false`.
- `ipm` MMP pending vì Adjust không có cấp Creative: giữ nguyên ngữ nghĩa, bổ sung `platform_*` ở trên.

## Màn hình 1: Campaign drawer

Mở bằng click hàng trong `CampaignTable` (và Enter khi focus hàng). URL giữ `?campaign=<id>` để link chia sẻ được và
nút Back đóng drawer. Khoảng ngày lấy từ global filter. Độ rộng `min(1120px, 100vw − 48px)`; dưới 768px chiếm toàn màn
hình. Header: tên Campaign (2 dòng tối đa), chip nền tảng, App, OS, trạng thái, Label, External ID có nút copy; bên
phải: link "Mở trang đầy đủ" (`/campaigns/$id`) và nút đóng. Dưới header: dòng độ tươi "Spend cập nhật 10:15 ·
Adjust cập nhật 09:00".

### Tab Tổng quan

1. **Dải KPI chính** (5 ô, một hàng, số lớn tabular): Spend · Doanh thu D0 · ROAS D0 · Doanh thu Dn · ROAS Dn. Ô
   doanh thu và ROAS có dòng phụ tách `Ads / IAP / Sub` bằng số nhỏ.
2. **Dải KPI phụ** (hàng gọn, chữ nhỏ): Installs, CPI, IPM, CTR, CPM, Installs Meta báo.
3. **Chart theo ngày**: cột Spend (trục trái, USD) + đường ROAS D0 và ROAS Dn (trục phải, %). Tooltip hiện đủ Spend,
   doanh thu D0/Dn theo luồng, ROAS. Dùng `SeriesChart` sẵn có, không thêm thư viện chart (ADR 0010).
4. **Cơ cấu doanh thu**: 2 thanh ngang xếp chồng (D0, Dn), mỗi thanh chia Ads/IAP/Sub theo số tiền, chú thích số tiền
   và tỷ trọng. Tỷ trọng tính từ số tiền đã có, hiển thị không làm tròn sai tổng (đây là tỷ lệ trình bày, không phải
   metric).
5. **Đánh giá**: Label, Score, Data Trust, Gate đạt n/m, Recommendation gần nhất; chưa có Evaluation thì một dòng
   giải thích lý do (Gate nào chưa đạt).

### Tab Chi tiết

1. **Bảng theo ngày** (mới nhất trước), hàng tổng ghim trên cùng, cột ngày ghim trái, cuộn ngang trên màn nhỏ. Nhóm
   cột: Delivery (Spend, Impr, CPM, Clicks, CTR) · Install (Installs, CPI, IPM) · D0 (Ads, IAP, Sub, ROAS) · Dn
   (Doanh thu, ROAS, tuổi). Pending là dấu gạch có tooltip. Không tô nền heatmap; chỉ ROAS dưới 100% dùng màu chữ
   negative, ≥ 100% positive.
2. Cohort curve (tái dùng `CohortPanel`), Gate + Score (`GatesPanel`, `ScorePanel`), Velocity, Creatives trong
   Campaign (`CreativesPanel`, mỗi dòng link tới Creative), Recommendation.

### Trạng thái

Loading: skeleton đúng bố cục từng tab. Lỗi: `ErrorState` có thử lại, theo từng khối (daily lỗi không làm hỏng header).
Không có Delivery trong khoảng: `EmptyState` gợi ý đổi khoảng ngày. 404: thông báo Campaign không thuộc App Scope.

## Màn hình 2: Creatives

### Danh sách `/creatives`

- Dải tổng hợp trên cùng (chữ, không card to): số Creative, tổng Spend, số có thuộc tính AI, số Platform Media đã gộp
  bằng pHash, lần đồng bộ gần nhất.
- Bảng là chế độ mặc định (giữ chế độ lưới nếu đang có): thumbnail 40px, tên, loại, nền tảng, số Campaign, ngày chạy
  đầu–cuối, Spend, Impr, CTR, CPM, Hook rate, Installs (Meta báo), CPI (Meta báo), Label/Score, chip thuộc tính chính.
  Sắp xếp theo các cột số hiện có ở API; tìm kiếm giữ nguyên.

### Chi tiết `/creatives/$id`

- Header: tên, loại, nền tảng, Label, ngày chạy đầu–cuối, lần đồng bộ gần nhất.
- Cột trái (cố định khi cuộn trên desktop): preview lớn, "Xem preview quảng cáo", danh sách Platform Media gọn (ID,
  nguồn gộp, confidence).
- Cột phải: dải KPI (Spend, Impr, CTR, CPM, Hook rate, Installs Meta báo, CPI Meta báo, IPM; ROAS chỉ khi có Cohort),
  chart theo ngày (Spend + Hook rate/CTR), bảng "Chạy trong Campaign", bảng Ads, Thuộc tính (nguồn + confidence) kèm
  phân tích AI, Evaluation, khối **Nguồn dữ liệu** (Meta ad id, liên kết pHash, model AI và thời điểm, lần đồng bộ).

## Hệ thống thiết kế

Dùng token và component sẵn có (`Panel`, `KpiStrip`, `DataTable`, `Tabs`, `Drawer`, `SeriesChart`, `format.ts`). Không
gradient, không lưới card trang trí; mật độ cao, căn phải số, `num` cho chữ số tabular. Chuỗi UI tiếng Việt qua i18n,
thuật ngữ kỹ thuật (Spend, ROAS, CPI, IPM, CTR, CPM, Hook rate, Creative, Campaign) giữ tiếng Anh.

## Theo quốc gia (bổ sung 2026-12-16)

Meta không ghép được breakdown giờ với `country`, nên country là pull theo ngày riêng, ghi vào bảng riêng
`fact_delivery_country_daily` (Meta; từ 2026-12-25 thêm Google và TikTok ở cấp Campaign) và `fact_cohort_country_daily` (Adjust, dimension `country_code`). Bảng giờ và
Cohort hiện có không đổi grain. Quốc gia không xác định dùng mã `ZZ`.

```ts
// GET /campaigns/{id}/countries?from&to
CountryReport {
  from: date; to: date;
  freshness: { delivery_synced_at: date-time | null; cohort_synced_at: date-time | null };
  delivery_coverage: {
    active_days: number;                  // số ngày có Delivery hoặc Cohort của Campaign
    missing_days: date[];                 // ngày chưa kéo được theo quốc gia
    blocked_by: "untracked" | "credential" | "inactive" | null;   // lý do các ngày thiếu sẽ không tự về
  };
  totals: CountryFigures;                 // tổng theo bảng country, có thể lệch nhẹ so với DailyReport
  rows: ({ country_code: string } & CountryFigures)[];   // Spend giảm dần
}
CountryFigures = Pick<DailyFigures, "spend" | "impressions" | "link_clicks" | "cpm" | "ctr" | "installs"
  | "platform_installs" | "cpi" | "revenue_d0" | "roas_d0" | "revenue_dn" | "roas_dn">
```

Drawer, tab Tổng quan: khối "Theo quốc gia" gọn (top 5 theo Spend: cờ/mã, Spend, tỷ trọng Spend dạng thanh mảnh,
ROAS D0, ROAS Dn, Installs); tab Chi tiết: bảng đủ mọi quốc gia, cùng nhóm cột như bảng theo ngày. Tên quốc gia hiển
thị bằng `Intl.DisplayNames` tiếng Việt, `ZZ` là "Không xác định".

Thiếu ngày (bổ sung 2026-12-29): một ngày chưa kéo không làm cả khoảng thành Pending. Spend, CPM, CTR, CPI và ROAS tính
trên các ngày đã có (CPI và ROAS chỉ lấy Installs và doanh thu của chính những ngày đó); Installs và doanh thu tính đủ
mọi ngày. Chỉ Pending khi không có ngày nào được kéo. Phía trên bảng có ghi chú số ngày đã có, các ngày thiếu và lý do
nếu Ad Account tắt theo dõi, credential không hoạt động hoặc nền tảng báo Ad Account ngừng hoạt động. Tỷ trọng Spend
chia trên các quốc gia đã có Spend.

## Chưa giải quyết

- Doanh thu cấp Creative: chờ xác minh Adjust `creative_id_network` (SPK-002).
- Ngày của pull country Meta là ngày lịch của Ad Account; chỉ trùng Reporting Date khi Ad Account ở UTC+7.
