# Hệ thống AdIntel vận hành như thế nào

> Tài liệu cho người mới vào dự án: dev, QA, người làm UA (mua traffic) và người vận hành. Đọc từ trên xuống thì hiểu
> được toàn bộ; cần chi tiết thì có liên kết tới spec và ADR ở cuối mỗi phần. Thuật ngữ theo
> [GLOSSARY.md](../GLOSSARY.md), giữ nguyên tiếng Anh.
>
> Các sơ đồ dùng Mermaid: xem được trực tiếp trên GitHub, VS Code (cài extension Markdown Preview Mermaid Support) và
> hầu hết trình xem Markdown.

## Mục lục

1. [Hệ thống làm gì, trong một phút](#1-hệ-thống-làm-gì-trong-một-phút)
2. [Bức tranh tổng thể](#2-bức-tranh-tổng-thể)
3. [Mười khái niệm cần nhớ](#3-mười-khái-niệm-cần-nhớ)
4. [Hành trình của một con số](#4-hành-trình-của-một-con-số)
5. [Bước 1: Thu thập dữ liệu (workers)](#5-bước-1-thu-thập-dữ-liệu-workers)
6. [Bước 2: Chuẩn hóa và ghi (data-core)](#6-bước-2-chuẩn-hóa-và-ghi-data-core)
7. [Tiền được tính thế nào](#7-tiền-được-tính-thế-nào)
8. [Bước 3: Chấm điểm và gắn nhãn](#8-bước-3-chấm-điểm-và-gắn-nhãn)
9. [Creative: nhận diện, thuộc tính, mẫu thắng](#9-creative-nhận-diện-thuộc-tính-mẫu-thắng)
10. [Bước 4: AI gợi ý, code kiểm chứng](#10-bước-4-ai-gợi-ý-code-kiểm-chứng)
11. [Người dùng nhìn thấy gì](#11-người-dùng-nhìn-thấy-gì)
12. [Cost Export cho service nội bộ](#12-cost-export-cho-service-nội-bộ)
13. [Đăng nhập và phân quyền](#13-đăng-nhập-và-phân-quyền)
14. [Một ngày của hệ thống](#14-một-ngày-của-hệ-thống)
15. [Khi có sự cố hoặc số liệu lạ](#15-khi-có-sự-cố-hoặc-số-liệu-lạ)
16. [Chạy hệ thống](#16-chạy-hệ-thống)
17. [Đọc tiếp](#17-đọc-tiếp)

---

## 1. Hệ thống làm gì, trong một phút

Công ty mua quảng cáo trên nhiều **Ad Platform** (Meta, Google Ads, TikTok) cho nhiều **App**. Tiền chi (Spend) nằm ở
Ad Platform, còn số người cài và doanh thu nằm ở **MMP** (Adjust). Trước đây không có chỗ nào gom hai bên lại để trả lời:

- Campaign nào đang lãi, Creative nào đang thắng?
- Vì sao thắng, và nên làm gì tiếp (đẩy thêm tiền, giữ, cắt)?

AdIntel làm bốn việc nối tiếp nhau, giống một dây chuyền:

```mermaid
flowchart LR
    A["1. Thu thập<br/>kéo số từ Ad Platform và Adjust"]
    B["2. Chuẩn hóa<br/>quy về USD, giờ UTC+7,<br/>chặn dữ liệu bất thường"]
    C["3. Chấm điểm<br/>Score, 5 Gate, Label"]
    D["4. Gợi ý<br/>AI diễn giải, code kiểm chứng"]
    A --> B --> C --> D
```

Hai nguyên tắc xuyên suốt, nhớ hai điều này là hiểu được 80% các quyết định thiết kế:

1. **Mỗi con số chỉ được tính ở một nơi.** Toàn bộ công thức nằm trong `data-core` (Rust). Backend TypeScript và
   Frontend không tự chia tử số cho mẫu số. ([ADR 0001](adr/0001-hybrid-typescript-rust-with-single-computation-core.md))
2. **AI chỉ gợi ý, không phán quyết.** AI chỉ đọc một gói dữ kiện đã tính sẵn, mọi nhận định phải trích bằng chứng,
   và code kiểm lại từng con số. AI không bao giờ tự đổi Label. ([ADR 0005](adr/0005-ai-is-advisory-and-verified.md))

AdIntel **chỉ đọc** từ Ad Platform. Hệ thống không bật/tắt Campaign hay tăng ngân sách giúp bạn.

---

## 2. Bức tranh tổng thể

Hệ thống gồm 3 phần chạy được (Frontend, `api`, `workers`), 1 lõi tính toán (`data-core`) và hạ tầng dùng chung.

```mermaid
flowchart TB
    subgraph NGOAI["Thế giới bên ngoài"]
        PLAT["Ad Platform<br/>Meta, Google Ads, TikTok"]
        MMP["Adjust - MMP"]
        FXS["Nguồn tỷ giá<br/>Vietcombank, open.er-api"]
        ADSM["Ads Management<br/>Enrichment Source"]
        LLM["AI provider<br/>Gemini, OpenAI, Claude"]
        CONS["Cost Consumer<br/>service nội bộ của công ty"]
    end

    subgraph NGUOIDUNG["Người dùng"]
        UA["Operator, admin, viewer<br/>dùng trình duyệt"]
    end

    subgraph HETHONG["AdIntel"]
        FE["Frontend<br/>React SPA"]
        NGINX["nginx<br/>reverse proxy, TLS"]
        API["api<br/>NestJS - đăng nhập, quyền,<br/>cấu hình, điều phối"]
        WK["workers<br/>NestJS + BullMQ<br/>các job kéo dữ liệu và AI"]
        DC["data-core<br/>Rust - mọi công thức,<br/>ghi fact, Evaluation, Cost Export"]
    end

    subgraph HATANG["Hạ tầng dùng chung"]
        PG[("Postgres 17<br/>nguồn sự thật")]
        RD[("Redis 7<br/>session, queue, stream")]
        R2[("Cloudflare R2<br/>Raw Payload")]
    end

    UA --> FE --> NGINX
    NGINX -->|"/api/v1"| API
    NGINX -->|"/api/export"| DC
    CONS -->|"API key + chữ ký"| NGINX

    API -->|"hỏi số liệu"| DC
    API --> PG
    API --> RD

    WK -->|"kéo"| PLAT
    WK -->|"kéo"| MMP
    WK -->|"kéo"| FXS
    WK -->|"kéo"| ADSM
    WK -->|"gọi"| LLM
    WK -->|"lưu bản gốc"| R2
    WK -->|"XADD ingest.raw"| RD
    RD -->|"đọc stream"| DC
    DC --> PG
    DC -->|"đọc bản gốc"| R2
    API -->|"gọi"| LLM
```

### Ai làm gì

| Thành phần    | Công nghệ                       | Việc chính                                                                                                                                         | Không làm                            |
| ------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **Frontend**  | React, Vite, TanStack, Tailwind | Hiển thị Overview, Campaigns, Creatives, Insights, Data Health, Settings                                                                           | Không tính chỉ số                    |
| **api**       | NestJS (Fastify)                | Đăng nhập, phân quyền, App Scope, cấu hình (credential, Formula Version, FX), nhận yêu cầu Recommendation, chuyển câu hỏi số liệu sang `data-core` | Không chia tử số cho mẫu số          |
| **workers**   | NestJS + BullMQ                 | Lịch và các job: kéo dữ liệu, tìm Gap, backfill, FX, gắn Attribute bằng AI, tạo Insight                                                            | Không chuẩn hóa, không ghi bảng fact |
| **data-core** | Rust (Axum, sqlx, tokio)        | Đọc `ingest.raw`, chuẩn hóa, chặn bất thường, ghi fact, rollup, Evaluation, Lift, Evidence Pack, Cost Export                                       | Không gọi Ad Platform                |
| **Postgres**  | Postgres 17                     | Lưu mọi dữ liệu (fact, evaluation, cấu hình, user)                                                                                                 |                                      |
| **Redis**     | Redis 7                         | Session, hàng đợi BullMQ, stream `ingest.raw` và `events`, khóa chống chạy trùng                                                                   |                                      |
| **R2**        | Cloudflare R2                   | Lưu phản hồi gốc (Raw Payload) nén zstd, giữ 60 ngày                                                                                               |                                      |

Vì sao có hai ngôn ngữ? TypeScript hợp với việc gọi API bên ngoài, giao diện, đăng nhập. Rust hợp với việc tính toán và
ghi hàng triệu dòng, và quan trọng hơn là **một nơi duy nhất chứa công thức**. Hai bên nói chuyện qua Redis Stream và
HTTP nội bộ, hợp đồng nằm ở `Backend/contracts/` (JSON Schema, sinh code cho cả TS và Rust, CI kiểm tra không lệch).

---

## 3. Mười khái niệm cần nhớ

Đọc kỹ phần này rồi các phần sau sẽ dễ. Danh sách đầy đủ ở [GLOSSARY.md](../GLOSSARY.md).

| Khái niệm                         | Hiểu đơn giản                                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Reporting Date / Hour**         | Mọi số liệu quy về ngày và giờ **UTC+7** (Asia/Ho_Chi_Minh), dù Ad Platform báo theo múi giờ nào                      |
| **Spend**                         | Tiền chi quảng cáo do Ad Platform báo, luôn quy về USD theo FX Rate của ngày                                          |
| **Attributed Install**            | Lượt cài mà **Adjust** quy công cho Campaign. Đây là số cài "chính thức"                                              |
| **Cohort** và **Cohort Age (Dx)** | Cohort là nhóm người cài trong cùng một ngày. Dx là số ngày sau khi cài: D0, D1, D3, D7, D14, D30                     |
| **ROAS Dx**                       | Doanh thu của Cohort tới ngày Dx chia Spend của ngày cài. ROAS D7 = 1.2 nghĩa là sau 7 ngày thu về 1.2 lần tiền bỏ ra |
| **Pending và Zero**               | Pending = Adjust chưa trả số. Zero = Adjust đã xác nhận bằng 0. **Không bao giờ coi là một**                          |
| **Peer Group**                    | Nhóm để so sánh công bằng: cùng App, OS, Ad Platform và Cohort Age                                                    |
| **Score** (0-100)                 | Điểm tổng, tính theo thứ hạng trong Peer Group                                                                        |
| **Gate**                          | 5 điều kiện bắt buộc để thành winner (đủ ngày, đủ Spend, đủ Install, đủ Data Trust, đủ ổn định)                       |
| **Label**                         | Nhãn cuối: `learning`, `candidate`, `winner`, `underperform`, `fatigued`                                              |

Một vài quy ước hay gặp khi đọc code:

- Tử số và mẫu số được lưu riêng, **không lưu tỷ lệ % lấy sẵn**. Khi gộp nhiều dòng thì cộng tử, cộng mẫu rồi mới chia.
- Mẫu số bằng 0 cho kết quả `NULL` (không phải 0). Bất kỳ đầu vào Pending cho kết quả Pending.
- Tiền tính bằng decimal, không dùng float. Lỗi API trả `{ code, params }`, Frontend dịch qua i18n.

---

## 4. Hành trình của một con số

Lấy ví dụ: Meta báo Campaign X chi 250,000 VND lúc 14:00 hôm nay. Con số đó đi qua những đâu để thành "Spend 9.80 USD,
CPI 1.2" trên màn hình?

```mermaid
sequenceDiagram
    autonumber
    participant S as Scheduler<br/>(workers)
    participant P as Puller Meta<br/>(workers)
    participant M as Meta API
    participant R2 as R2
    participant RS as Redis Stream<br/>ingest.raw
    participant DC as data-core
    participant PG as Postgres
    participant FE as Frontend
    participant API as api

    S->>P: Job delivery-today cho Ad Account A, T-0
    P->>M: Lấy insights theo giờ, cấp ad
    M-->>P: Phản hồi gốc, 250,000 VND
    P->>R2: Lưu bản gốc, nén zstd, kèm SHA-256
    P->>RS: Thông báo có lô mới, kèm khóa r2_key
    RS->>DC: Consumer group nhận message
    DC->>R2: Đọc bản gốc
    DC->>DC: Kiểm contract, quy VND sang USD, kiểm bất thường
    DC->>PG: COPY vào staging rồi upsert fact_delivery_hourly
    DC->>PG: Cập nhật Watermark và rollup
    FE->>API: Mở màn hình Campaigns
    API->>API: Kiểm đăng nhập, quyền, App Scope
    API->>DC: Hỏi số liệu, kèm danh sách app_id được phép
    DC->>PG: Đọc rollup và Evaluation, tính CPI, ROAS
    DC-->>API: Kết quả đã tính
    API-->>FE: Trả JSON
```

Điểm đáng chú ý:

- **Bước 3:** bản gốc luôn được lưu trước. Nhờ vậy có thể xử lý lại khi công thức hoặc ánh xạ thay đổi, và gặp lô trùng
  SHA-256 với lần trước thì bỏ qua, không ghi DB lại.
- **Bước 5 và 6:** `workers` chỉ đặt hàng, không đụng tới DB fact. `data-core` mới là bên ghi.
- **Bước 13:** `api` không tự tính CPI hay ROAS, chỉ chuyển câu hỏi sang `data-core`. Có test (`no-metric-division`) chặn
  việc này.

---

## 5. Bước 1: Thu thập dữ liệu (workers)

### 5.1 Lịch kéo dữ liệu

`workers` chạy nhiều **queue** BullMQ, mỗi queue một nhịp. Định nghĩa ở
[queue-registry.ts](../Backend/apps/workers/src/runtime/queue-registry.ts).

| Queue                  | Nhịp                       | Việc                                                                                               |
| ---------------------- | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `fx-daily`             | 00:05 hằng ngày            | Lấy tỷ giá, quy ra USD; chạy thêm một lượt nền khi worker khởi động                                |
| `delivery-today`       | 15 phút (:01 :16 :31 :46)  | Hôm nay (T-0), kèm Meta theo quốc gia                                                              |
| `delivery-today-check` | 15 phút (:03 :18 :33 :48)  | Sửa job `delivery-today` bị hỏng, trước khi bên ngoài đọc API lúc :05                              |
| `delivery-value-check` | 15 phút (:03 :18 :33 :48)  | So số hôm nay với tổng Ad Platform báo, lệch thì kéo lại; Google mỗi giờ                           |
| `delivery-hot`         | 1 giờ, phút :05            | Hôm qua mỗi tick; T-2 tới T-7 mỗi 4 giờ; theo quốc gia mỗi tick, kèm hôm nay của Google và TikTok  |
| `mmp-today`            | 15 phút (:03 :18 :33 :48)  | Cohort Adjust hôm nay, tổng rồi theo quốc gia; tick đầu giờ thêm T-7 tới T-1                       |
| `mmp-hot`              | 1 giờ, phút :08            | SKAN (iOS) và Cohort Adjust theo quốc gia, T-7 tới T-0                                             |
| `delivery-stabilize`   | 4 giờ (03:35, 07:35, …)    | Kéo lại T-8 tới T-14 để bắt các điều chỉnh muộn của Ad Platform                                    |
| `structure-sync`       | 1 giờ, phút :20            | Cấu trúc Campaign, Ad, Platform Media, thumbnail; Google mỗi 4 giờ                                 |
| `cohort-maturity`      | 02:00 hằng ngày            | Adjust cho các Cohort chưa Finalized (T-8 tới T-14)                                                |
| `gap-recovery`         | 30 phút (:10 :40)          | Tìm giờ thiếu dữ liệu, đẩy job chạy bù                                                             |
| `gap-today`            | 5 phút (:04 :09 :14 …)     | Soát riêng hôm nay và hôm qua, kéo lại ngay giờ thiếu hoặc dở dang                                 |
| `credential-check`     | 5 phút                     | Kiểm tra secret đã lưu còn giải mã được, đồng bộ cảnh báo credential lỗi                           |
| `credential-recovery`  | 10 phút (:02 :12 :22 …)    | Hỏi lại Ad Platform về credential đang lỗi, được chấp nhận thì bật lại                             |
| `account-discovery`    | 6 giờ (01:50, 07:50, …)    | Liệt kê lại Ad Account của từng credential và đọc lại trạng thái hoạt động                         |
| `reconciliation`       | 03:00 hằng ngày            | Đối soát số liệu với nguồn                                                                         |
| `reconcile-requests`   | 1 phút                     | Nút Data Health: "ngay" kéo T-0, T-1 rồi T-2…T-7; "hôm nay" chỉ T-0; giờ chọn trên heatmap còn sót |
| `enrichment-sync`      | 15 phút (:07 :22 :37 :52)  | Kéo Creative Attribute và video facts từ Ads Management (ưu tiên)                                  |
| `ai-attributes`        | 5 phút một nhịp            | AI gắn Attribute cho Creative thiếu, dừng khi hết ngân sách ngày                                   |
| `video-facts`          | 5 phút                     | Video Meta chưa có facts từ Ads Management: AI tự trích (proxy 480p)                               |
| `ai-insights`          | Sau Evaluation hằng ngày   | AI diễn giải Lift thành Insight                                                                    |
| `backfill`             | Khi kết nối Ad Account mới | Mặc định không kéo gì; chạy khi `SCHEDULER_BACKFILL_DAYS` > 14                                     |

Nhịp đi theo **tuổi của ngày**, không theo queue: T-0 mỗi 15 phút, T-1 mỗi giờ, T-2 tới T-7 mỗi 4 giờ (Cohort Adjust
T-1 tới T-7 mỗi giờ), T-8 tới T-14 mỗi 4 giờ ([ADR 0017](adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md)).
Nhịp của `delivery-today` đặt bằng `DELIVERY_TODAY_EVERY_MS`. Các queue chạy vào phút cố định (giờ UTC+7), lệch nhau
vài phút để không cùng bắt đầu một lúc; `syncSchedulers` dời scheduler cũ về đúng mốc khi worker khởi động. Ad Account
vừa được bật theo dõi được kéo ngay cấu trúc và số hôm nay, không chờ tick kế tiếp.

**Google Ads chạy nhịp tiết kiệm.** Google giới hạn số query mỗi ngày theo Google Cloud project, và mọi kết nối dùng
service account của cùng project chia nhau hạn mức đó. Vì vậy với Google: các ngày cũ của một tick (T-1 tới T-7, hoặc
T-8 tới T-14) được đọc trong một query nên T-2 tới T-7 cũng cập nhật mỗi giờ, cấu trúc đọc mỗi 4 giờ, đối soát giá trị
mỗi giờ. Một Ad Account tốn khoảng 225 query mỗi ngày thay vì 492; số hôm nay vẫn mỗi 15 phút. Biến
`GOOGLE_ADS_DAILY_OPERATIONS` cho biết hạn mức: đặt `2880` (Explorer) hoặc `15000` (Basic) thì khi đã dùng 80%, mọi việc
trừ số hôm nay sẽ dừng; đặt `unlimited` (Standard) thì cấu trúc trở lại mỗi giờ và đối soát trở lại mỗi 15 phút ([ADR
0017, mục 18](adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md)).

**Adjust kéo theo nhóm app.** Một job Adjust đọc cả một nhóm app trong một call Report Service (`app_token__in`). Cỡ
nhóm theo ngân sách app-ngày của từng loại, đo thực tế với Adjust: Cohort 80 app-ngày (50 app cho hôm nay, 11 app cho
T-7 tới T-1, 1 app cho 53 ngày của Cohort Maturity), SKAN 96 app-ngày, tối đa 50 app mỗi call; theo quốc gia 8
app-ngày, tức vẫn một app mỗi call, và khoảng ngày theo quốc gia được chia lát 7 ngày
([research](research/2026-12-23-adjust-multi-app-report.md)). Response được cắt lại thành một Raw Payload cho mỗi
app và mỗi ngày, nên data-core nhận đúng như trước. Adjust từ chối cả nhóm thì nhóm được chia đôi cho tới khi tìm ra app
bị từ chối, và chỉ app đó bị bỏ qua; credential chỉ bị đánh dấu lỗi khi mọi app đều bị từ chối. Vì Adjust lặng lẽ bỏ
khỏi call nhóm app mà API token không đọc được (vẫn trả 200, chỉ thiếu row), trước mỗi call handler bỏ ra khỏi nhóm các
app không có trong danh sách `filters_data` của API token (cache Redis 15 phút) và trả chúng về trong `notVisible`, không
publish payload rỗng cho chúng. App quay về không có row nào từ call nhóm được đối chiếu lại với danh sách không cũ quá
60 giây (đọc lại nếu cần) trước khi publish payload rỗng, nên app vừa bị thu quyền không bị ghi số 0.

**Bao nhiêu pull mỗi ngày?** Với DB local (60 Ad Account, 285 Adjust app), chạy planner thật qua 24 giờ mô phỏng ra
33,935 pull mỗi ngày: delivery 23,520 (`delivery-today` 6,240, `delivery-hot` 4,800, `delivery-stabilize` 11,040,
`structure-sync` 1,440) và Adjust 10,415 (`mmp-today` 1,128, `mmp-hot` 6,864, `cohort-maturity` 2,423). Trước ADR 0017
là 59,817, trong đó Adjust 36,777 ([research](research/2026-12-23-measured-daily-pull-counts.md)). Số đo này có trước
khi số theo quốc gia của hôm nay chuyển sang mỗi 15 phút; việc đó thêm khoảng 1,440 call Meta và 3,456 call Adjust mỗi
ngày. Tick đầu giờ của `mmp-today` kéo hôm nay riêng, trước T-7 tới T-1, thêm 72 call Adjust mỗi ngày.
`delivery-today-check` chỉ chạy lại job hỏng nên bình thường không thêm pull.

**Ad Account nào được xếp lịch?** Chỉ account thoả cả ba điều kiện: admin đã bật theo dõi (`is_tracked`), credential còn
`active`, và nền tảng không báo account đã ngừng hoạt động (`platform_status <> 'inactive'`).

- `platform_status` được đọc khi **tạo hoặc xoay key** và **mỗi 6 giờ** bởi `account-discovery`: Meta `account_status`
  (2, 100, 101, 202 là inactive), TikTok `status` (`STATUS_DISABLE`, `STATUS_CONFIRM_FAIL*`), Google
  `customer_client.status` (`CANCELED`, `SUSPENDED`, `CLOSED`). Account mà key không còn liệt kê được đánh dấu
  `NOT_LISTED`. Account hoạt động lại hoặc được liệt kê lại thì tự chạy lại ở lần kiểm tra kế tiếp; cờ `is_tracked` của
  admin không bị đổi.
- Lần kiểm tra định kỳ chỉ đổi trạng thái account thuộc chính credential đó. Nền tảng báo lỗi hoặc trả danh sách rỗng thì
  giữ nguyên trạng thái cũ và ghi log. Credential Google lưu trước 2026-12-22 chưa có MCC đã nhập
  (`manager_customer_id`), nên chỉ được cập nhật trạng thái account đã có, không thêm account mới và không đánh dấu
  `NOT_LISTED`; xoay key một lần là đủ. Lần kiểm tra này chưa đọc Spend, nên chưa mở cảnh báo `untracked_account`.
- "Theo dõi tất cả" bỏ qua account inactive.
- **Tắt kết nối** (Cài đặt → Kết nối) chuyển credential sang `disabled`: secret và Ad Account được giữ, lịch dừng cho tới
  khi bấm kết nối lại. Với Ads Management, credential đang tắt cũng chặn luôn kết nối `ADS_MANAGEMENT_*` trong env.
- **Xoá kết nối** xoá secret và gỡ credential khỏi các Ad Account; account, dữ liệu và cờ `is_tracked` được giữ, credential
  sau này liệt kê lại account đó thì account chạy tiếp. Ads Management không còn credential nào thì env được dùng lại.

**Thứ tự trong một tick:** T-0 có queue riêng (`delivery-today`, `mmp-today`), nên không ngày cũ hay backfill nào chặn
được số hôm nay. Các queue delivery dùng chung token của mỗi Ad Account, nên `delivery-hot`, `delivery-stabilize` và
`structure-sync` luôn chừa lại 40% cho `delivery-today`. Trong một queue, tick vẫn kéo ngày mới nhất của mọi account
trước rồi mới tới các ngày cũ hơn, và số liệu theo quốc gia (tổng hợp) kéo sau cùng. Mỗi job mang priority BullMQ (ngày
càng mới, số càng nhỏ) nên ngày mới nhất vẫn đi trước dù hàng đợi còn tồn từ tick trước. Số job chạy song song mỗi queue
là `WORKER_CONCURRENCY` (mặc định 16, tối đa 256).

**Số tươi đi trước, có phanh khi data-core chậm.** Số của ngày hôm nay (T-0) được kéo mỗi 15 phút cho mọi account và
mọi Adjust app; số cũ hơn thưa dần (hôm qua mỗi giờ, T-2 tới T-7 mỗi 4 giờ) vì chúng ít đổi. Trước khi gọi Ad
Platform, mỗi job hỏi độ dài hàng đợi `ingest.raw` của data-core. Hàng đợi càng dài thì càng nhiều loại job bị hoãn,
từ cũ đến mới:

| Loại job                                             | Hoãn khi hàng đợi dài hơn (biến môi trường) |
| ---------------------------------------------------- | ------------------------------------------- |
| Hôm nay, kể cả `mmp-today`                           | 1500 (`INGEST_BACKLOG_FRESH`)               |
| Hôm qua                                              | 600 (`INGEST_BACKLOG_YESTERDAY`)            |
| T-2 tới T-7, cấu trúc, số liệu theo quốc gia gần đây | 250 (`INGEST_BACKLOG_RECENT`)               |
| Backfill, stabilize, cohort Adjust                   | 100 (`INGEST_BACKLOG_BULK`)                 |

Job bị hoãn không gọi API và không tốn token của kết nối, cũng không tính vào số lần bị rate limit nên không bao giờ thất
bại vì chờ lâu. Đọc độ dài hàng đợi lỗi thì job vẫn chạy.

Mọi account đang hoạt động đều được kéo đủ nhịp, kể cả khi vài ngày chưa có Spend: đội khách hàng cần số liệu tươi nhất.

Ý tưởng "tier": số liệu **càng mới càng hay đổi** nên kéo dày; số liệu cũ ổn định hơn nên kéo thưa. Sau
14 ngày số liệu thành **Finalized** và không kéo nữa.

**Dự án chỉ kéo 14 ngày gần nhất** (T-0 tới T-14), cho cả Ad Platform và Adjust. Ad Account mới bắt đầu với 14 ngày,
không kéo lịch sử cũ hơn. Số đã lưu từ trước vẫn còn, nên lịch sử dài dần theo thời gian. Vì Cohort chỉ được đọc tới T-14, D30
không được đọc và ở trạng thái Pending.

```mermaid
flowchart LR
    subgraph T0["Số liệu mới, đổi nhiều"]
        HOT["Hot<br/>T-0 mỗi 15 phút<br/>T-1 mỗi giờ<br/>T-2 đến T-7 mỗi 4 giờ"]
    end
    subgraph T1["Số liệu đang ổn định"]
        STAB["Stabilization<br/>T-8 đến T-14<br/>mỗi 4 giờ"]
        COH["Cohort Maturity<br/>T-8 đến T-14<br/>mỗi ngày 02:00"]
    end
    subgraph T2["Số liệu đã chốt"]
        FIN["Finalized<br/>quá 14 ngày<br/>không kéo nữa"]
    end
    HOT --> STAB --> FIN
    HOT --> COH --> FIN
```

### 5.2 Một job kéo dữ liệu chạy ra sao

Mọi puller (Meta, Google, TikTok, Adjust) đi qua cùng một khung chạy (`pull-processor`), nên hành vi giống nhau:

```mermaid
flowchart TD
    START(["Job được lên lịch"]) --> LOCK{"Lấy khóa<br/>lock:pull:platform:account:date<br/>Redis SET NX"}
    LOCK -->|"đang có job khác chạy"| SKIP["Bỏ qua, không chạy trùng"]
    LOCK -->|"được khóa"| TOKEN{"Token bucket<br/>của Ad Account<br/>còn quota?"}
    TOKEN -->|"hết"| DELAY["Hoãn job, không retry dồn"]
    TOKEN -->|"còn"| CALL["Gọi API Ad Platform"]
    CALL --> OK{"Thành công?"}
    OK -->|"429 hoặc quota"| DELAY
    OK -->|"401 hoặc token thu hồi"| CRED["Đánh dấu credential lỗi,<br/>cảnh báo admin,<br/>dừng job của Ad Account đó"]
    OK -->|"5xx hoặc timeout"| RETRY{"Đã thử 5 lần?"}
    RETRY -->|"chưa"| BACKOFF["Chờ backoff mũ có jitter<br/>rồi thử lại"]
    BACKOFF --> CALL
    RETRY -->|"rồi"| DLQ["Đưa vào dead letter queue.<br/>Gap detector sẽ chạy bù sau"]
    OK -->|"có dữ liệu"| SAVE["Lưu Raw Payload lên R2"]
    SAVE --> PUB["Đẩy message vào ingest.raw"]
    PUB --> DONE(["Xong"])
```

Backfill được "kẹp" để không tranh quota với Hot: chỉ được dùng 20% token bucket và chạy một job một lúc.

**Quota của Google Ads tính chung theo Google Cloud project.** Mọi service account cùng project dùng chung một hạn mức,
nên khi Google báo project hết quota, worker chặn tất cả Ad Account đọc bằng service account của project đó, không chỉ
Ad Account vừa bị từ chối. Thời gian chờ theo đúng Google yêu cầu, tối đa 1 giờ rồi thử lại. Nếu Google chỉ giới hạn một
Ad Account thì chỉ Ad Account đó chờ, tối đa 10 phút. Log workers ghi loại quota bị vượt (`quota error`, `scope`,
`rate`).

**TikTok đọc hai báo cáo.** Với một số Campaign Smart+, báo cáo cấp Ad của TikTok thiếu một phần hoặc toàn bộ delivery
mà báo cáo cấp Campaign có. Vì vậy puller đọc cả hai và đặt phần chênh lệch (**Unallocated Spend**, kèm impression,
click, lượt xem video) lên một Ad giả `unallocated:<campaign id>` cho từng giờ có lệch. Tổng của Campaign và App nhờ đó
khớp với TikTok mà không phải đoán Ad nào đã chi; Ad giả không có video nên không rơi vào Creative nào. Khi TikTok gắn lại
phần đó cho Ad thật, lần kéo sau không còn dòng này và data-core đưa dòng đã lưu về 0 để không cộng hai lần. Ngược lại,
có Ad đã lưu mà TikTok thôi liệt kê ở cấp Ad, trong khi tổng Campaign vẫn gồm phần của Ad đó. data-core giữ dòng của Ad
này và trừ nó khỏi Unallocated Spend của cùng Campaign, cùng giờ (không xuống dưới 0).

Có lúc TikTok trả một số dòng Ad với `campaign_id` và `currency` đều là `"0"`, dù Spend vẫn đúng và báo cáo cấp Campaign
vẫn gồm phần đó. Puller bỏ các dòng này, nên Spend của chúng nằm ở Unallocated Spend của Campaign thật cho tới khi TikTok
trả lại đủ thông tin. Nếu báo cáo cấp Campaign không đủ Spend để bù ở một giờ nào đó, lần kéo báo lỗi để chạy lại thay vì
lưu thiếu. data-core từ chối Campaign `"0"`.

**Cấu trúc TikTok thử lại từng request.** Tài khoản lớn (khoảng 200.000 Ad) cần chừng 30 phút để đọc hết cấu trúc. Khi một
request gặp lỗi tạm (đứt mạng, quá giờ, TikTok báo lỗi hệ thống), puller thử lại đúng request đó sau 2, 10 rồi 30 giây.
Hết ba lần mới tính là job lỗi và đọc lại từ đầu. Mỗi lần lỗi ghi một dòng log mức warn kèm mã lỗi của TikTok.

### 5.3 Gap: phát hiện và tự chữa

Mỗi giờ lẽ ra phải có dữ liệu thì phải có một **Watermark** `ok`. Giờ nào thiếu là **Gap**.

```mermaid
flowchart LR
    GD["Gap detector<br/>mỗi 30 phút"] -->|"quét Watermark<br/>trong T-0 đến T-14"| Q{"Có giờ nào<br/>thiếu hoặc lỗi?"}
    Q -->|"không"| OK(["Yên tâm"])
    Q -->|"có"| ENQ["Đẩy job bù vào đúng queue<br/>của tier sở hữu ngày đó"]
    ENQ --> PULL["Puller kéo lại giờ đó"]
    PULL --> WM["Ghi Watermark ok"]
    ENQ -.->|"vẫn không được"| ALERT["Hiện ở Data Health<br/>để người vận hành xem"]
```

Hôm nay không được phép thiếu nên có thêm `gap-today`, 5 phút một lần, chỉ soát T-1 và T-0. Ngoài Gap, nó còn bắt giờ
**dở dang**: giờ được kéo lúc chưa hết nên Watermark đã `ok`, nhưng các lần kéo sau đều lỗi nên số liệu dừng giữa
chừng. Giờ đã hết quá 20 phút (hoặc nhịp `delivery-today` cộng 5 phút, lấy số lớn hơn) mà lần đọc cuối nằm trước lúc hết
giờ thì cả ngày đó được kéo lại. Job dùng chung dedupe id với `gap-recovery` nên hai bên không đẩy trùng.

**Đối soát giá trị hôm nay.** Watermark chỉ cho biết giờ đó đã được đọc, không cho biết số có đúng không. Queue
`delivery-value-check` chạy sau mỗi tick `delivery-today`: với từng Ad Account đang theo dõi, nó hỏi Ad Platform tổng
Spend, impressions và clicks theo giờ ở mức account, rồi so với tổng trong `fact_delivery_hourly`. Account Google chỉ
được hỏi mỗi giờ khi hạn mức ngày chưa là `unlimited`, trừ lúc đang lệch.

- Chỉ so các giờ đã hết và đã đọc xong; giờ đang chạy, giờ thiếu và giờ bị giữ không tính. Google Ads lưu tổng cả
  ngày nên số phải nằm giữa tổng các giờ đã hết lúc kéo và tổng hiện tại.
- Lệch quá 0.5% (tối thiểu 0.05 đơn vị tiền tệ hoặc 2 lượt) thì ghi vào `delivery_value_checks`, Cost Export theo ngày trả
  cảnh báo `DATA_MISMATCH`, và cả ngày được kéo lại với `force` để không bị bỏ qua vì payload trùng.
- 75 giây sau kiểm tra lại: khớp thì gỡ cảnh báo, chưa khớp thì ghi log. Sau 3 lần kéo lại không hết lệch thì mỗi giờ
  thử một lần. Ngày cũ còn lệch được kiểm tra lại mỗi giờ, trong 14 ngày.

**Trạng thái credential phản ánh kết quả thật.** Một credential rời `active` trong hai trường hợp: Ad Platform từ chối nó
khi kéo dữ liệu, hoặc worker không giải mã được secret đã lưu. Queue `credential-check` thử giải mã mọi credential mỗi 5
phút, không gọi Ad Platform: hỏng thì ghi `error` với mã `SECRET_UNREADABLE`, đọc lại được thì trả về `active`. Cùng nhịp
đó, mỗi credential `error` có một cảnh báo `credential_error` ở Data Health; thay secret xong, cảnh báo tự đóng sau tối
đa 5 phút. API và worker phải dùng cùng `CREDENTIAL_ENCRYPTION_KEY`; bật lại một credential mà API không giải mã được
secret sẽ bị từ chối.

**Hết key AI dùng được thì có cảnh báo.** Khi nhà cung cấp từ chối một key AI hoặc key không giải mã được, key đó chuyển
sang `error` và không được gọi nữa cho tới khi có người kiểm tra, bật lại hoặc thay key. Queue `credential-check` mở một
cảnh báo `ai_key_error` ở Data Health cho mỗi nhà cung cấp mà mọi key đang bật đều `error`, kèm lý do của key lỗi gần
nhất, và tự đóng sau tối đa 5 phút khi có key dùng lại được. Key đang nghỉ (`cooling`) tự quay lại và key đã tắt là do
người dùng chọn, nên cả hai không sinh cảnh báo. Lượt gọi timeout hoặc hết hạn mức trả về sau khi key đã `error` không
đổi trạng thái và lý do lỗi của key.

**Credential lỗi thì tự thử lại.** Một credential bị đánh dấu `error` làm mọi Ad Account của nó ngừng kéo, kể cả chạy bù.
Queue `credential-recovery` gọi lại Ad Platform cho từng credential `error` của Meta, Google Ads, TikTok và Adjust: được
chấp nhận thì về `active` và `gap-recovery` kéo bù giờ thiếu, chưa được thì giữ nguyên. Credential `disabled`, secret
không giải mã được (`SECRET_UNREADABLE`) và Adjust bị từ chối báo cáo (`ADJUST_FORBIDDEN`) không được thử, phải xử lý ở
Cài đặt → Kết nối. Với Google Ads, lỗi 401 của một Customer chỉ đánh dấu credential khi Google cũng từ chối chính key đó.
Trong lúc ngừng kéo, bảng và heatmap ở Data Health ghi rõ lý do là credential.

Account `inactive` không bị tính là trễ. Nếu còn Gap, bảng ghi "Ngừng kéo: account ngừng hoạt động" và không tính account
vào tỷ lệ "Đúng hạn"; Gap cũ hơn 48 giờ không có trên heatmap nên dưới heatmap có một dòng ghi số account này.

Trên heatmap, giờ đã hết mà Ad Account chưa sync lại hiện là "chờ đồng bộ". Ô viền đỏ "có số, cần
kiểm tra" là Anomaly Hold: giờ đó đã có số, không phải giờ thiếu dữ liệu. Heatmap chỉ xét cost theo giờ; danh sách
Campaign/Ad chờ đồng bộ được báo ở một dòng riêng bên dưới.

**Đồng bộ đúng giờ đã chọn.** Bấm vào các ô chưa ok trên heatmap (hoặc bấm số giờ cần chú ý để chọn cả hàng) rồi bấm
"Đồng bộ N giờ". API ghi mỗi Ad Account và ngày một hàng vào `hour_sync_requests`; trigger báo scheduler qua
`NOTIFY hour_sync_requested` nên job vào queue ngay, còn tick `reconcile-requests` mỗi phút nhặt lại nếu mất thông báo.

- Job không mang priority nên BullMQ lấy trước các job có priority, và chạy với `force` để giờ đang bị giữ được xét lại
  dù payload không đổi. Nếu ngày đó của Ad Account đang được kéo, job chờ tới lượt thay vì bị bỏ qua.
- Meta và TikTok trả số cả ngày trong một lần gọi, nên hai nền tảng này kéo lại cả ngày của Ad Account đó.
- Lệnh không vượt được giới hạn tần suất của Ad Platform. Ad Account đang ngừng kéo vì credential thì không chọn được.
- Cần quyền `data_health.run_backfill`, và chỉ nhận hôm nay cùng 7 ngày trước đó.

---

## 6. Bước 2: Chuẩn hóa và ghi (data-core)

**Tốc độ nạp.** data-core đọc theo lô (`INGEST_BATCH_SIZE`, mặc định 64) và xử lý song song các Ad Account khác nhau, tối đa
`INGEST_CONCURRENCY` (mặc định 16) message cùng lúc. Message của cùng một Ad Account luôn chạy theo thứ tự trong stream,
nên payload mới không bị payload cũ ghi đè. Writer vốn đã khóa theo Ad Account (`pg_advisory_xact_lock`), nên hai
message của cùng account không bao giờ ghi cùng lúc. Pool Postgres của consumer tự lớn theo `INGEST_CONCURRENCY`.

`data-core` đọc stream `ingest.raw` theo consumer group. Nếu `data-core` đang chậm hoặc dừng, message nằm yên trong
stream và được nhận lại khi chạy lại, `workers` không phải chờ.

```mermaid
flowchart TD
    IN["Message từ ingest.raw"] --> READ["Đọc Raw Payload từ R2"]
    READ --> VAL{"Kiểm contract:<br/>spend âm? thiếu currency?<br/>sai OS? thiếu field?"}
    VAL -->|"sai"| DEAD["Đẩy vào ingest.raw.dead<br/>cảnh báo"]
    VAL -->|"đúng"| NORM["Normalizer riêng từng nền tảng<br/>Meta, Google, TikTok, Adjust<br/>đưa về một dạng chung"]
    NORM --> FX["Quy về USD<br/>spend_usd = spend_original / fx_rate<br/>chưa có tỷ giá: dùng Provisional FX"]
    FX --> ANO{"Có bất thường?<br/>Spend vượt 300% trung bình 7 ngày<br/>hoặc click, install tụt hơn 80%"}
    ANO -->|"có"| HOLD["Anomaly Hold<br/>giữ lô, chưa ghi fact<br/>giờ đó tính là pending"]
    ANO -->|"không"| WRITE["COPY vào bảng staging<br/>rồi upsert vào fact,<br/>chỉ ghi khi dữ liệu thật sự đổi"]
    WRITE --> REV{"Spend của ngày cũ<br/>trong 30 ngày bị điều chỉnh?"}
    REV -->|"có"| REVLOG["Ghi spend_revisions<br/>phát sự kiện spend.revised"]
    REV -->|"không"| WM
    REVLOG --> WM["Cập nhật Watermark ok"]
    WM --> ROLL["Rollup: tổng hợp theo giờ,<br/>theo Campaign, theo Creative"]
```

**Anomaly Hold** là cầu chì: dữ liệu lạ được giữ lại chứ không đưa vào kết quả. Hold được nhả khi operator bấm nhả ở
Data Health, hoặc khi lần kéo kế tiếp ra số nhất quán thì tự nhả.

### Dữ liệu nằm ở đâu

Fact được **tách theo độ chi tiết** để không bao giờ cộng trùng ([ADR 0002](adr/0002-split-fact-tables-by-grain.md)):

```mermaid
flowchart LR
    subgraph FACT["Fact: số liệu nguyên tử, chỉ tử số và mẫu số"]
        F1["fact_delivery_hourly<br/>Spend, impression, click theo giờ<br/>từ Ad Platform"]
        F2["fact_cohort_daily<br/>Attributed Install và doanh thu<br/>theo ngày cài x Cohort Age<br/>từ Adjust"]
        F3["fact_active_ad_revenue<br/>Ad Revenue theo ngày phát sinh"]
    end
    subgraph ROLL["Rollup: tổng hợp sẵn để đọc nhanh"]
        R1["agg_app_hourly_spend<br/>nguồn của Cost Export"]
        R2["agg_campaign_daily"]
        R3["agg_creative_daily"]
    end
    subgraph EVAL["Kết quả suy ra"]
        E1["evaluations<br/>Score, Gate, Label"]
        E2["label_history"]
        E3["lift_results, insights"]
    end
    FACT --> ROLL --> EVAL
```

Mỗi lượt rollup tính **Reporting Date mới nhất trước**, rồi mới tới các ngày cũ. Sự kiện `spend.revised` và
`mapping.changed` được gộp theo lô, nên một đợt đổi mapping lớn không làm số hôm nay trên dashboard trễ theo.

Quy tắc vàng: **cái gì suy ra được thì không lưu chung với dữ liệu nguyên tử**. Nhờ vậy đổi công thức chỉ cần tính lại
phần suy ra, dữ liệu gốc không bị động tới.

---

## 7. Tiền được tính thế nào

### Spend và tỷ giá

- Ad Account báo bằng tiền của nó (VND, USD...). Hệ thống lưu cả `spend_original`, `original_currency`,
  `fx_rate_applied` và `spend_usd`.
- Tỷ giá lấy lúc 00:05 hằng ngày: Vietcombank (tỷ giá **bán**) là nguồn chính, open.er-api.com dự phòng, admin có thể
  ghi đè theo ngày.
- Chưa có tỷ giá của ngày thì dùng **Provisional FX** (tỷ giá hôm trước), đánh dấu rõ, và tự tính lại khi có tỷ giá chính
  thức. Sự kiện `fx.updated` kích hoạt việc tính lại.
- Worker khởi động không chờ tỷ giá: một lượt lấy tỷ giá chạy nền. Lấy lỗi thì ghi cảnh báo và tự thử lại sau.

### Counted Revenue: doanh thu "tiền thật giữ lại"

ROAS, LTV và Score đều dùng **Counted Revenue**, không phải doanh thu thô ([ADR 0012](adr/0012-counted-revenue-net-of-store-fee-tax-and-refunds.md)):

```mermaid
flowchart TD
    AD["Ad Revenue<br/>quảng cáo hiển thị trong app"] --> SUM
    IAP["IAP Revenue<br/>mua trong app"] --> CHK1{"App có IAP<br/>và đã xác minh là<br/>giao dịch mua thật?"}
    CHK1 -->|"có"| SH1["Nhân hệ số<br/>1 - refund, 1 - phí store,<br/>chia 1 + thuế"]
    CHK1 -->|"không"| Z1["Không tính"]
    SUB["Subscription Revenue<br/>thuê bao"] --> CHK2{"App có Sub?"}
    CHK2 -->|"có"| SH2["Nhân hệ số tương tự"]
    CHK2 -->|"không"| Z2["Không tính"]
    SH1 --> SUM["Counted Revenue"]
    SH2 --> SUM
    Z1 --> SUM
    Z2 --> SUM
```

- **Ad Revenue (IAA) giữ nguyên**, không bao giờ bị trừ phí store.
- Phí store mặc định 30% (Sub Android 15%), thay đổi được theo App và theo ngày hiệu lực trong Settings.
- Phí áp theo **ngày cài đặt** của Cohort (Cohort không có ngày giao dịch).
- Số nào đang được tính mà còn Pending thì cả dòng là Pending.

---

## 8. Bước 3: Chấm điểm và gắn nhãn

Evaluation chạy trong `data-core`, mỗi ngày sau khi batch Cohort Maturity (02:00) xong. Event `cohort.batch.completed`
loại `cohort_maturity` là cái kích hoạt. Mỗi Campaign và Creative có một Evaluation cho mỗi `(ngày, App, OS, Ad Platform)`.
Evaluation xong, `data-core` tính luôn Lift của ngày đó rồi phát event `evaluation.daily-completed`; `workers` nghe event
này để đẩy job `ai-insights`.

### 8.1 Từ số liệu đến Label

```mermaid
flowchart TD
    S0["Số liệu 14 ngày gần nhất<br/>Spend, CPI, IPM, ROAS D7, Data Trust"] --> PG{"Peer Group có<br/>ít nhất 5 thành viên?"}
    PG -->|"không"| NULLS["Score = NULL<br/>Label tối đa learning"]
    PG -->|"có"| PCT["Mỗi chỉ số được xếp hạng<br/>percentile 0-100 trong Peer Group"]
    PCT --> COMP["6 Component Score<br/>S_rev, S_acq, S_conv,<br/>S_ret, S_stab, S_trust"]
    COMP --> SCORE["Score = tổng có trọng số<br/>của 6 thành phần"]
    SCORE --> GATES["Kiểm 5 Gate"]
    GATES --> LABEL["Gán Label theo thứ tự ưu tiên"]
    LABEL --> OPP["Tính thêm Opportunity<br/>chỉ để gợi ý đẩy ngân sách,<br/>không ảnh hưởng Label"]
```

Vì sao dùng percentile trong Peer Group thay vì giá trị tuyệt đối? Để mọi chỉ số về cùng thang 0-100, không bị ngoại lai
kéo lệch, và không so sánh táo với cam (Android với iOS, Meta với TikTok) ([ADR 0004](adr/0004-percentile-scores-within-peer-group.md)).

| Thành phần | Chỉ số nguồn                                | Chiều tốt | Trọng số mặc định |
| ---------- | ------------------------------------------- | --------- | ----------------- |
| S_rev      | ROAS D7 trên Counted Revenue                | cao       | 0.35              |
| S_acq      | CPI                                         | thấp      | 0.20              |
| S_conv     | IPM                                         | cao       | 0.15              |
| S_ret      | Retention D7 (nếu có)                       | cao       | 0.10              |
| S_stab     | 100 trừ hệ số biến thiên của ROAS theo ngày | cao       | 0.10              |
| S_trust    | Data Trust                                  | cao       | 0.10              |

Trọng số thật nằm trong **Formula Version** của từng App và OS, không cố định (xem 8.4).

### 8.2 Năm Gate

Để thành `winner` phải qua **cả năm**. Ngưỡng nằm trong Formula Version; số dưới đây là mặc định theo spec.

| Gate         | Câu hỏi                     | Mặc định                                           |
| ------------ | --------------------------- | -------------------------------------------------- |
| G1 Days      | Chạy đủ lâu chưa?           | 7 ngày (Android), 10 ngày (iOS hoặc App thuê bao)  |
| G2 Spend     | Chi đủ nhiều chưa?          | 2,500 USD                                          |
| G3 Installs  | Đủ Attributed Install chưa? | 400                                                |
| G4 Trust     | Dữ liệu đủ tin cậy chưa?    | Coverage từ 90, Data Trust từ 82, không có Pending |
| G5 Stability | Có ổn định không?           | Good Time Ratio từ 68 (Good Day = Score từ 70)     |

Ngưỡng Spend và Install mặc định ở trên là của spec. Khi App chưa có Formula Version, hệ thống tự cấp một version có
ngưỡng theo quy mô thật của chính App, kẹp trong 50-2,500 USD và 25-400 install ([ADR 0013](adr/0013-default-formula-per-app-and-opportunity-score.md)).

### 8.3 Label chuyển trạng thái ra sao

```mermaid
stateDiagram-v2
    [*] --> learning
    learning --> candidate: qua G1 G2 G3 và Score tốt
    learning --> underperform: qua G1 G2 G3 nhưng Score thấp
    candidate --> winner: qua đủ 5 Gate
    candidate --> underperform: Score tụt dưới ngưỡng Good
    underperform --> candidate: Score lên lại
    winner --> fatigued: ROAS D7 hoặc IPM giảm tốc<br/>3 ngày liên tiếp, Spend không giảm
    fatigued --> winner: qua đủ 5 Gate<br/>và hết giảm tốc 3 ngày
    fatigued --> underperform: Score dưới ngưỡng Good
    winner --> learning: trượt G1 G2 hoặc G3
```

Thứ tự kiểm tra mỗi ngày (dừng ở điều kiện đúng đầu tiên):

1. Hôm qua là `winner` và đang giảm tốc 3 ngày liên tiếp: `fatigued`.
2. Hôm qua là `fatigued`: hồi phục thì `winner`, Score thấp thì `underperform`, còn lại giữ `fatigued`.
3. Trượt G1, G2 hoặc G3: `learning`.
4. Qua đủ 5 Gate: `winner`.
5. Score từ ngưỡng Good: `candidate`.
6. Còn lại: `underperform`.

Mỗi lần đổi Label đều ghi vào `label_history` kèm lý do (Gate nào trượt).

### 8.4 Data Trust: dữ liệu đáng tin đến đâu

```mermaid
flowchart LR
    C["Coverage<br/>bao nhiêu giờ có dữ liệu hợp lệ"] -->|"x 0.5"| DT
    F["Freshness<br/>lần sync cuối còn mới không"] -->|"x 0.3"| DT
    RS["Revision Stability<br/>Spend có hay bị điều chỉnh không"] -->|"x 0.2"| DT
    DT["Data Trust 0-100"] --> G4["Gate G4 và S_trust"]
```

Adjust trả chậm thì số liệu Pending, Gate G4 trượt, Label **không thể lên winner**. Đây là chủ ý: thà chậm còn hơn kết
luận trên dữ liệu thiếu.

### 8.5 Hai trường hợp đặc biệt

- **Creative platform-only:** Adjust không phải lúc nào cũng trả số cấp Creative. Khi đó Evaluation chỉ dựa trên số của
  Ad Platform (CTR, Hook Rate, CT CVR, Platform CPI), gắn cờ `platform_only`, và Label **tối đa `candidate`**.
- **Opportunity:** điểm thứ hai bên cạnh Score = 0.5 Score + 0.3 Headroom (còn dư địa so với Spend của Peer Group) +
  0.2 Momentum (ROAS vài ngày gần đây không giảm). Chỉ để gợi ý "đáng đẩy thêm tiền không", không tham gia Gate hay Label.

### 8.6 Formula Version: công thức có phiên bản

- Mỗi App và OS chấm theo một Formula Version đang `active`. Thứ tự áp dụng: version của chính App, rồi OS Default, rồi
  Default hệ thống tự cấp.
- Version đã active **không bao giờ bị sửa**. Muốn đổi thì admin tạo version mới (cần Step-up Auth), version cũ thành
  `retired`. Mỗi Evaluation ghi lại version đã dùng nên luôn truy ngược được.

---

## 9. Creative: nhận diện, thuộc tính, mẫu thắng

### 9.1 Một Creative, nhiều bản thể

Cùng một video có thể chạy trên Meta, TikTok, nhiều Ad, nhiều tên. Hệ thống gom chúng lại để so sánh đúng.

```mermaid
flowchart TD
    A1["Ad 1 - Meta"] --> PM1["Platform Media<br/>video ID, image hash"]
    A2["Ad 2 - Meta"] --> PM1
    A3["Ad 3 - TikTok"] --> PM2["Platform Media khác"]
    PM1 --> ID{"Gom thành một<br/>Creative Identity<br/>theo thứ tự ưu tiên"}
    PM2 --> ID
    ID --> M1["1. Ánh xạ từ Ads Management"]
    ID --> M2["2. Perceptual hash của thumbnail<br/>giống nhau"]
    ID --> M3["3. Operator gộp hoặc tách tay"]
    M1 --> CR["Creative<br/>một tác phẩm, nhiều nơi chạy"]
    M2 --> CR
    M3 --> CR
```

### 9.2 Creative Attribute: vì sao Creative này thắng

Mỗi Creative được gắn các đặc điểm như format, concept, hook type, Hook Timing, character, pace, CTA, ratio, audience,
proof. Thuộc tính có thể đến từ nhiều nguồn, **nguồn có ưu tiên cao hơn thì thắng**:

```mermaid
flowchart LR
    MAN["manual<br/>operator sửa tay"] ==>|"cao nhất"| EFF
    ENR["enrichment<br/>từ Ads Management"] --> EFF
    NAM["naming<br/>tách từ tên theo Naming Convention"] --> EFF
    AI["ai<br/>AI nhìn thumbnail và video"] -->|"thấp nhất"| EFF
    EFF["creative_attributes_effective<br/>giá trị cuối cùng được dùng"]
```

AI gắn Attribute theo độ tin cậy: **từ 0.9 tự áp dụng, 0.7 tới 0.9 vào hàng chờ duyệt, dưới 0.7 bỏ**. AI chỉ tốn tiền
cho Creative đủ quan trọng (Spend từ khoảng 200 USD hoặc đang là `candidate`), mỗi Creative Identity phân tích một lần,
và có ngân sách ngày để chặn chi phí.

### 9.3 Từ Attribute ra Insight

```mermaid
flowchart TD
    ATTR["Creative Attribute của các Creative"] --> WP["Winning Pattern<br/>với mỗi App: giá trị nào xuất hiện<br/>ở Top Creative nhiều hơn hẳn<br/>so với toàn bộ Creative"]
    ATTR --> LIFT["Lift<br/>tỷ lệ thắng của Creative có X<br/>chia tỷ lệ thắng của Creative không có X"]
    ATTR --> COST["Creative Cost<br/>với mỗi App: kiểu Creative nào có<br/>Platform CPI thấp hơn mức chung"]
    WP --> UI["Hiển thị ở chi tiết Creative"]
    COST --> UI2["Màn Insights<br/>nên làm thêm kiểu nào"]
    LIFT --> INS["AI diễn giải Lift nổi bật<br/>thành Insight proposed"]
    INS --> REV{"Operator duyệt"}
    REV -->|"đồng ý"| CONF["confirmed"]
    REV -->|"bỏ"| DROP["bỏ"]
    CONF -->|"Lift không còn đúng"| RET["retired"]
```

Ba cách nhìn này khác nhau, đừng nhầm ([ADR 0014](adr/0014-winning-pattern-ranks-creatives-instead-of-reusing-lift.md),
[ADR 0020](adr/0020-insights-compares-creative-kinds-by-platform-cpi.md)):

- **Lift** là kiểm định: cần Evaluation và ít nhất 20 Creative mỗi phía. Với phần lớn App thì hiếm khi đủ dữ liệu.
- **Winning Pattern** là mô tả: lấy một phần tư Creative đứng đầu theo Ranking Metric (ROAS, Spend, IPM, CTR hoặc Hook
  Rate) rồi so với toàn bộ. Giao diện luôn ghi số Creative mỗi phía và **không gọi là Lift**.

---

## 10. Bước 4: AI gợi ý, code kiểm chứng

- **Creative Cost** cũng là mô tả: so Platform CPI của từng giá trị Attribute với mức chung của App, trên một Ad
  Platform. Dùng được ngay khi chưa có Cohort cấp Creative, nhưng **không cho biết doanh thu**. Mỗi kiểu cần ít nhất 5
  Creative, mỗi Creative đã tiêu từ 20 USD.

AI không đọc được thumbnail thì Creative được thử lại tối đa 3 lần. Link thumbnail của Meta hết hạn sau vài ngày, nên khi
Ad Platform trả link mới thì Creative được thử lại dù đã hết lượt.
Khi operator bấm "yêu cầu Recommendation" cho một Campaign hoặc Creative:

```mermaid
sequenceDiagram
    autonumber
    participant OP as Operator
    participant API as api
    participant DC as data-core
    participant LLM as LlmGateway<br/>Gemini, OpenAI, Claude
    participant V as Verifier<br/>code TypeScript
    participant PG as Postgres

    OP->>API: Yêu cầu Recommendation cho một Evaluation
    API->>API: Kiểm quyền và ngân sách AI trong ngày
    API->>DC: Dựng Evidence Pack
    DC-->>API: Gói dữ kiện nhỏ E1 đến En<br/>kèm kết quả Gate, không có Label hiện tại
    API->>LLM: Prompt + Evidence Pack, bắt trả JSON theo schema
    LLM-->>API: verdict, claims, counter_evidence, actions<br/>mỗi ý đều trích evidence_ids
    API->>V: Kiểm chứng
    alt Hợp lệ
        V-->>API: Đạt
        API->>PG: Lưu recommendation và ai_run
        API-->>OP: Hiển thị gợi ý
    else Sai, thử lại một lần kèm lỗi
        V-->>API: Từ chối
        API->>LLM: Gọi lại, kèm lý do sai
        LLM-->>API: Câu trả lời mới
        API->>V: Kiểm chứng lần hai
        V-->>API: Vẫn sai
        API->>PG: Lưu verifier_result là rejected
        API-->>OP: Hiện "Không đủ căn cứ"
    end
```

### Verifier kiểm những gì

1. JSON đúng schema.
2. Mọi `evidence_ids` được trích đều tồn tại trong Evidence Pack.
3. Mọi con số xuất hiện trong lời giải thích khớp (sai số làm tròn) với con số trong dữ kiện được trích.
4. Phải có ít nhất một bằng chứng **ngược chiều** (counter_evidence), trừ khi trả `insufficient_evidence`.
5. `scale` bị cấm khi Label là `learning` hoặc `underperform`, hoặc đang trượt Gate (trừ G5).

### Vì sao thiết kế như vậy

| Rủi ro              | Cách chặn                                                                          |
| ------------------- | ---------------------------------------------------------------------------------- |
| AI bịa số           | Verifier đối chiếu từng con số với Evidence Pack                                   |
| AI nịnh người hỏi   | Prompt không có Label hiện tại hay ý kiến operator, không có giao diện chat để cãi |
| Tốn chi phí         | Ngân sách AI theo ngày cho từng purpose, hết thì dừng chứ không báo lỗi hệ thống   |
| Một provider hỏng   | Fallback sang provider khác, hết thì UI báo "AI tạm không khả dụng"                |
| Một key bị giới hạn | Kho nhiều key cho mỗi provider ([ADR 0016](adr/0016-ai-key-pool-per-provider.md))  |

Ba **purpose** của AI: `EVALUATION_EXPLAIN` (giải thích Evaluation), `INSIGHT_DRAFT` (diễn giải Lift), `CREATIVE_ATTRIBUTES`
(gắn Attribute). Provider, model, effort và ngân sách của từng purpose chọn ở Settings, đổi được không cần khởi động lại.

---

## 11. Người dùng nhìn thấy gì

Sáu mục trên thanh điều hướng:

| Màn hình        | Dùng để                                                                                                               | Số liệu từ              |
| --------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| **Overview**    | KPI tổng: Spend, Installs, CPI, ROAS D7, số Winner, Data Trust; chuỗi theo ngày; Label mới đổi                        | data-core qua api       |
| **Campaigns**   | Danh sách Campaign có lọc, sort, Label, Gate; mở drawer hoặc trang chi tiết (Score breakdown, Cohort curve, Velocity) | Evaluation + rollup     |
| **Creatives**   | Lưới Creative có thumbnail, lọc theo Attribute; chi tiết có Attribute (nguồn, confidence), Platform Media đã gộp      | Evaluation + attributes |
| **Insights**    | App này nên làm thêm Creative kiểu nào (theo Platform CPI); bảng Lift và duyệt Insight khi đã có dữ liệu              | data-core qua api       |
| **Data Health** | Gap, Anomaly Hold, Orphan Campaign, Untracked Ad Account, FX provisional, trạng thái Enrichment                       | watermark, alerts       |
| **Settings**    | Kết nối, App và mapping, Naming Convention, Formula Version, FX, Users, Roles, Security, Audit, mô hình AI            | api                     |

Ô "Đối soát lần cuối" trên Data Health chỉ tính các lần đối soát thành công (`reconciliation_runs.status = 'ok'`). Lần
đối soát bị lỗi cũng được ghi, với `status = 'failed'` và lỗi rút gọn (tối đa 500 ký tự, đã xoá token); khi lần lỗi mới
hơn lần thành công cuối, ô này hiện thêm dòng cảnh báo giờ lỗi, rê chuột vào để xem lỗi.

Mọi màn hình có đủ trạng thái loading, empty, error. Ngôn ngữ giao diện là tiếng Việt qua i18n, thuật ngữ và tên chỉ số
giữ tiếng Anh.

### Luồng làm việc hằng ngày của operator

```mermaid
flowchart TD
    A["Sáng: mở Overview<br/>lọc App, OS, Ad Platform, khoảng ngày"] --> B{"Có cảnh báo<br/>ở Data Health?"}
    B -->|"có"| C["Xử lý trước:<br/>nhả Anomaly Hold, gán Campaign<br/>chưa có App, thêm Ad Account"]
    B -->|"không"| D
    C --> D["Xem Campaign đổi Label<br/>và Opportunity cao"]
    D --> E["Mở chi tiết Campaign<br/>xem Gate nào trượt,<br/>Cohort curve, Velocity"]
    E --> F["Bấm yêu cầu Recommendation"]
    F --> G["Đọc gợi ý và bằng chứng ngược chiều<br/>rồi tự quyết định trên Ad Platform"]
    D --> H["Vào Insights duyệt<br/>Insight proposed"]
```

---

## 12. Cost Export cho service nội bộ

Một số service nội bộ của công ty (**Cost Consumer**) cần biết Spend theo Campaign. `data-core` cung cấp endpoint riêng,
không đi qua `api`:

```
GET /api/export/cost?store_id=com.x&platform=meta,tiktok&from=2026-12-01&to=2026-12-20
Header: X-Api-Key, X-Timestamp, X-Signature
```

```mermaid
flowchart TD
    REQ["Cost Consumer gọi"] --> IP{"IP nằm trong allowlist<br/>của consumer?"}
    IP -->|"không"| E1["403 IP_NOT_ALLOWED"]
    IP -->|"có"| KEY{"X-Api-Key đúng<br/>và chưa bị revoke?"}
    KEY -->|"không"| E2["401 UNAUTHENTICATED"]
    KEY -->|"có"| TS{"X-Timestamp lệch<br/>không quá 5 phút?"}
    TS -->|"không"| E3["401 TIMESTAMP_INVALID"]
    TS -->|"có"| SIG{"Chữ ký HMAC-SHA256 đúng?"}
    SIG -->|"không"| E4["401 SIGNATURE_INVALID"]
    SIG -->|"có"| ST{"store_id nằm trong<br/>danh sách được phép?"}
    ST -->|"không"| E5["403 STORE_ID_FORBIDDEN"]
    ST -->|"có"| OK["200: Spend theo Campaign,<br/>giữ tiền tệ gốc"]
    E1 --> LOG["Ghi lịch sử gọi, kể cả lần bị từ chối"]
    E2 --> LOG
    E3 --> LOG
    E4 --> LOG
    E5 --> LOG
    OK --> LOG
```

Điều cần nhớ:

- Trả **tiền gốc của từng Campaign**, không quy đổi, không cộng tổng. Consumer tự quy đổi và cộng.
- Mỗi consumer có key, signing secret, IP allowlist và danh sách `store_id` riêng, để thu hồi từng service độc lập.
- Campaign chưa gán App (Unmapped Campaign) **không** xuất hiện trong kết quả.
- Không cache, vì số hôm nay cập nhật mỗi 15 phút. Số liệu phản ánh ngay điều chỉnh Spend, tỷ giá chính thức và các
  Anomaly Hold đã nhả.

### Cost Export theo ngày

Cho service cần Spend theo ngày thay vì theo Campaign. Dùng chung key, chữ ký, IP allowlist và danh sách `store_id` với
endpoint trên; chuỗi ký chứa path nên phải ký bằng đúng path này.

```
GET /api/export/cost/daily?package_id=com.x&from=2026-12-01&to=2026-12-20
```

```json
{
  "status": "warning",
  "freshness": [{ "network": "meta-ads", "synced_at": "2026-12-20T02:16:40Z" }],
  "warnings": [
    {
      "code": "DATA_MISSING",
      "network": "meta-ads",
      "from": "2026-12-18",
      "to": "2026-12-19",
      "message": "Some hours have no cost data yet, so ad_spend may be too low or have no row."
    }
  ],
  "data": [
    {
      "package_id": "com.x",
      "os": "android",
      "package_name": "com.x",
      "bundle_id": null,
      "network": "meta-ads",
      "date": "2026-12-05",
      "ad_spend": "2.5",
      "currency": "USD"
    },
    {
      "package_id": "6450000001",
      "os": "ios",
      "package_name": null,
      "bundle_id": "com.x.y",
      "network": "meta-ads",
      "date": "2026-12-05",
      "ad_spend": "3",
      "currency": "USD"
    }
  ]
}
```

| Tham số      | Bắt buộc | Giá trị                                                                                           |
| ------------ | -------- | ------------------------------------------------------------------------------------------------- |
| `package_id` | có       | Package name (Android), bundle ID hoặc số App Store (iOS)                                         |
| `network`    | không    | `google-ads`, `meta-ads`, `tiktok-bussiness`; lặp lại hoặc ngăn bằng dấu phẩy; bỏ trống là tất cả |
| `os`         | không    | `android` hoặc `ios`; chỉ cần khi hai App dùng chung một `package_id`                             |
| `from`, `to` | không    | Reporting Date (UTC+7), tối đa 92 ngày; bỏ trống là 3 tháng gần nhất, trong giới hạn đó           |

- `status` là `ok` khi không có cảnh báo nào, `warning` khi có. Có cảnh báo vẫn trả `200` kèm đủ `data`; bên gọi tự quyết
  định dùng ngay hay gọi lại sau.
- `freshness` là độ tươi của từng network: lần đọc gần nhất (UTC) trong khoảng ngày đang hỏi. Nhiều Ad Account thì lấy
  account cũ nhất; `null` là có account chưa đọc được lần nào.
- `warnings` chỉ rõ vùng dữ liệu có vấn đề: network nào, từ ngày nào đến ngày nào (Reporting Date). Các ngày liền nhau
  gộp làm một.
- Chỉ xét Ad Account đang theo dõi, còn hoạt động và có Campaign của App. Dữ liệu được kéo theo Ad Account, nên account
  lỗi sẽ cảnh báo cho mọi App dùng chung account đó. Network không có account như vậy thì không có trong `freshness`.
- Mỗi dòng của `data` là một ngày, một network, một loại tiền gốc. Cùng ngày có cả USD và VND thì ra hai dòng. Ngày không có dữ
  liệu thì không có dòng.
- `tiktok-bussiness` viết đúng như hợp đồng của bên gọi, không phải lỗi gõ.
- `package_id` luôn là Store ID của App, `os` là `android` hoặc `ios`. Android có thêm `package_name`
  (bằng Store ID), iOS có thêm `bundle_id`; trường của hệ điều hành kia là `null`. Mỗi lần gọi chỉ hỏi một App, ví dụ
  trên gộp hai lần gọi.
- `bundle_id` là `null` khi chưa tra được. `workers` tra mỗi giờ cho App iOS còn thiếu: hỏi App Store trước, rồi tới
  Adjust. Đổi Store ID hoặc OS của App thì bundle ID bị xoá để tra lại.
- Danh sách `store_id` của consumer vẫn chứa số App Store cho App iOS, không chứa bundle ID.

| Cảnh báo        | Nghĩa                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `DATA_MISSING`  | Có giờ đã kết thúc quá 30 phút mà chưa có dữ liệu, kể cả ngày chưa từng tải: Spend có thể thiếu     |
| `DATA_STALE`    | Có giờ được đọc trước khi giờ đó kết thúc, hoặc hôm nay quá 30 phút chưa đọc lại: Spend có thể thấp |
| `DATA_MISMATCH` | Lần đối soát gần nhất thấy số lưu khác số Ad Platform báo; đang được kéo lại                        |
| `DATA_HELD`     | Có giờ bị giữ lại chờ kiểm tra, chưa tính vào Spend                                                 |
| `DATA_SUSPECT`  | Spend tăng bất thường (`SPEND_SPIKE`) và chưa ai xác nhận; số vẫn nằm trong `data`                  |
| `DATA_UNMAPPED` | Có Campaign phát sinh Spend mà chưa gán App, nên phần Spend đó không nằm trong `data`               |

`DATA_UNMAPPED` xét mọi Ad Account có Campaign của App, kể cả account không còn theo dõi, vì Spend đã lưu vẫn thiếu trong
`data`. Khi cả network chưa có Campaign nào gán App thì mọi App đều nhận cảnh báo. Ad Account chỉ chạy web hoặc bán hàng
(không có Campaign nào gán App) không tạo cảnh báo, nên Campaign mới trong account như vậy phải xem ở Data Health.

| Lỗi riêng                  | Khi nào                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `400 PACKAGE_ID_REQUIRED`  | Thiếu `package_id`                                                                     |
| `400 NETWORK_INVALID`      | `network` không nằm trong danh sách                                                    |
| `400 OS_INVALID`           | `os` không phải `android` hoặc `ios`                                                   |
| `403 PACKAGE_ID_FORBIDDEN` | Không có App nào như vậy trong phạm vi của consumer, kể cả khi bundle ID chưa tra được |
| `409 PACKAGE_ID_AMBIGUOUS` | App Android và App iOS cùng `package_id`: gọi lại kèm `os`                             |

App đã gỡ khỏi App Store và không có trên Adjust thì phải nhập tay; job không ghi đè giá trị đã có:

```sql
UPDATE apps SET bundle_id = 'com.x.y' WHERE os = 'ios' AND store_id = '6450000001';
```

---

## 13. Đăng nhập và phân quyền

```mermaid
flowchart TD
    LOGIN["Đăng nhập<br/>email + mật khẩu"] --> TFA{"Bắt buộc 2FA?<br/>Role có cờ require_2fa<br/>hoặc cờ toàn hệ thống"}
    TFA -->|"có, chưa bật"| SETUP["Chỉ vào được màn hình cài 2FA"]
    TFA -->|"có, đã bật"| TOTP["Nhập mã TOTP"]
    TFA -->|"không bắt buộc"| SESS
    TOTP --> SESS["Session cookie HttpOnly<br/>lưu ở Redis, 12 giờ không dùng thì hết hạn"]
    SESS --> REQ["Mỗi request"]
    REQ --> P{"Có Permission<br/>feature.action?"}
    P -->|"không"| D1["403"]
    P -->|"có"| AS{"Dữ liệu thuộc<br/>App Scope của user?"}
    AS -->|"không"| D2["Không thấy dữ liệu đó"]
    AS -->|"có"| SENS{"Hành động nhạy cảm?<br/>credential, Formula Version,<br/>User, Role, bảo mật"}
    SENS -->|"có"| STEP["Step-up Auth<br/>nhập lại mật khẩu hoặc TOTP,<br/>hiệu lực 10 phút"]
    SENS -->|"không"| OK["Thực hiện"]
    STEP --> OK
    OK --> AUDIT["Ghi audit log:<br/>ai, làm gì, khi nào, trước và sau"]
```

- **Quyền hiệu lực** = Permission của Role, cộng grant riêng, trừ revoke riêng. Role chỉ là bộ mặc định.
- Ba Role mặc định: `viewer` (xem), `operator` (thêm duyệt Insight, sửa Attribute, nhả Hold, yêu cầu Recommendation),
  `admin` (thêm kết nối, Formula Version, FX, User).
- **App Scope** được áp ở tầng truy vấn, không chỉ ẩn trên giao diện. Route nào thiếu `@RequirePermission` bị chặn, có
  test kiến trúc kiểm tra.

---

## 14. Một ngày của hệ thống

Giờ theo UTC+7. Các job nhịp 15 phút và 30 phút chạy xuyên suốt, nên không vẽ từng lần.

```mermaid
flowchart LR
    T0005["00:05<br/>fx-daily<br/>lấy tỷ giá"] --> T0200["02:00<br/>cohort-maturity<br/>Adjust cho Cohort chưa chốt"]
    T0200 --> EV["Sau khi xong<br/>event cohort.batch.completed<br/>data-core chạy Evaluation và Lift"]
    EV --> INS["event evaluation.daily-completed<br/>ai-insights<br/>tạo Insight proposed"]
    T0200 --> T0300["03:00<br/>reconciliation<br/>đối soát"]
    SUB["Liên tục<br/>delivery-today, mmp-today mỗi 15 phút<br/>delivery-hot, mmp-hot mỗi giờ<br/>gap-recovery mỗi 30 phút<br/>gap-today mỗi 5 phút<br/>ai-attributes mỗi 5 phút<br/>reconcile-requests mỗi phút<br/>structure-sync mỗi giờ (Google mỗi 4 giờ)<br/>delivery-stabilize mỗi 4 giờ"]
```

Vì thế nếu bạn mở danh sách Campaign lúc sáng sớm, **Label của hôm nay chưa có ngay**: danh sách chỉ đọc Evaluation có
ngày không muộn hơn cuối khoảng ngày (hôm qua).

---

## 15. Khi có sự cố hoặc số liệu lạ

### Bảng xử lý theo tình huống

| Tình huống                                                    | Hệ thống làm gì                                                    | Bạn nên xem                    |
| ------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------ |
| Ad Platform 429 hoặc hết quota                                | Hoãn job theo quota, không retry dồn                               | Log workers, token bucket      |
| Ad Platform 5xx hoặc timeout                                  | Retry tối đa 5 lần, backoff mũ, rồi vào DLQ; Gap detector chạy bù  | Data Health, mục Gap           |
| Token hết hạn hoặc bị thu hồi                                 | Đánh dấu credential lỗi, cảnh báo, dừng job, 10 phút thử lại       | Settings, Connections          |
| `CREDENTIAL_ENCRYPTION_KEY` sai, secret không giải mã được    | Credential thành `SECRET_UNREADABLE` trong 5 phút, đúng key tự hết | Settings, Connections          |
| Chưa có tỷ giá                                                | Dùng Provisional FX, tự tính lại khi có                            | Data Health, FX provisional    |
| `data-core` chậm hoặc dừng                                    | Message nằm lại trong stream, chạy lại là xử lý tiếp               | Redis stream `ingest.raw`      |
| Adjust trả chậm                                               | Giá trị Pending, G4 trượt, Label không lên winner                  | Cột Gate của Campaign          |
| Dữ liệu bất thường                                            | Anomaly Hold, giữ lô, chưa ghi                                     | Data Health, Anomaly Hold      |
| Ads Management sập                                            | Cảnh báo `enrichment_down`, mọi thứ khác vẫn chạy                  | Data Health                    |
| AI lỗi hoặc hết ngân sách                                     | Fallback provider, hết thì báo "AI tạm không khả dụng"             | Settings, ngân sách AI         |
| Campaign có Spend nhưng chưa biết thuộc App nào               | Lưu `app_id = NULL`, cảnh báo, không tính vào Cost Export          | Data Health, Unmapped Campaign |
| Campaign có Install trên Adjust nhưng không khớp Campaign nào | Cảnh báo Orphan Campaign                                           | Data Health                    |

Mọi job đều **idempotent**: chạy lại cùng một (nền tảng, tài khoản, ngày, giờ, loại) cho cùng kết quả, nên "chạy lại cho
chắc" luôn an toàn.

### "Số trên màn hình không khớp, tôi kiểm đâu trước?"

```mermaid
flowchart TD
    START(["Số liệu có vẻ sai"]) --> Q1{"Data Health<br/>có cảnh báo?"}
    Q1 -->|"có"| A1["Xử lý cảnh báo đó trước:<br/>Gap, Hold, Unmapped, FX provisional"]
    Q1 -->|"không"| Q2{"Số Pending?<br/>hay là Zero?"}
    Q2 -->|"Pending"| A2["Adjust chưa trả,<br/>đợi lần kéo kế tiếp"]
    Q2 -->|"Zero"| Q3{"So với hóa đơn Ad Platform<br/>theo ngày UTC+7"}
    Q3 -->|"lệch"| A3["Kiểm múi giờ Ad Account,<br/>spend_revisions trong 30 ngày,<br/>và tỷ giá đã áp"]
    Q3 -->|"khớp"| Q4{"ROAS hoặc LTV lạ?"}
    Q4 -->|"có"| A4["Nhớ rằng đó là Counted Revenue,<br/>đã trừ phí store, thuế, refund<br/>xem cài đặt App ở Settings"]
    Q4 -->|"không"| Q5{"Label lạ?"}
    Q5 -->|"có"| A5["Xem Formula Version đang dùng<br/>và Gate nào trượt<br/>ở label_history"]
    Q5 -->|"không"| A6["Mở Raw Payload trên R2<br/>để so với phản hồi gốc"]
```

---

## 16. Chạy hệ thống

Chi tiết đầy đủ ở [Backend/deploy/RUNBOOK.md](../Backend/deploy/RUNBOOK.md). Tóm tắt:

```mermaid
flowchart LR
    subgraph DEV["Dev hằng ngày: dev.sh"]
        D1["dev.sh infra<br/>Postgres, Redis, migrate,<br/>data-core trong Docker"] --> D2["dev.sh backend<br/>api :3102 và workers :3001<br/>chạy trên máy"] --> D3["dev.sh web<br/>Vite :5173"]
    end
    subgraph LOC["Thử đúng image production: local.sh"]
        L1["local.sh up<br/>toàn bộ stack trên Docker<br/>localhost:8083"]
    end
    subgraph PROD["Production trên VPS: deploy.sh"]
        P1["deploy.sh up<br/>web (nginx), api, workers,<br/>data-core, migrate, backup"]
    end
```

Những điều dễ vấp:

- **Không chạy `dev.sh` và `local.sh` cùng lúc**: hai bộ `workers` sẽ cùng lấy job từ một hàng đợi.
- Chỉ web tự nạp lại khi lưu file. Sửa backend thì Ctrl+C rồi chạy lại `dev.sh backend`.
- Migration nằm ở `Backend/db/migrations` (SQL thuần, dbmate). Sửa xong chạy `dev.sh migrate`.
- Sửa contract hoặc OpenAPI thì chạy `pnpm contracts:gen`, `pnpm openapi:gen` (Backend) và `pnpm api:gen` (Frontend).
  CI sẽ fail nếu file sinh bị lệch.
- Muốn thấy Evaluation ngay không cần chờ 02:00: `cargo run -p data-core -- evaluate --date=<ngày>` (chi tiết trong RUNBOOK).
- **Mọi thao tác trên production cần chủ dự án duyệt trước.**

---

## 17. Đọc tiếp

| Muốn biết                               | Đọc                                                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Thiết kế đầy đủ và mọi yêu cầu (FR-...) | [docs/specs/2026-12-13-adintel-mvp-design.md](specs/2026-12-13-adintel-mvp-design.md)                                   |
| Vì sao chọn như vậy                     | [docs/adr/](adr/)                                                                                                       |
| Thuật ngữ                               | [GLOSSARY.md](../GLOSSARY.md)                                                                                           |
| Chạy, deploy, backup, rollback          | [Backend/deploy/RUNBOOK.md](../Backend/deploy/RUNBOOK.md)                                                               |
| Danh sách Evaluation và Opportunity     | [docs/specs/2026-12-17-campaign-evaluation-list.md](specs/2026-12-17-campaign-evaluation-list.md)                       |
| Creative Attribute Intelligence         | [docs/specs/2026-12-17-creative-attribute-intelligence.md](specs/2026-12-17-creative-attribute-intelligence.md)         |
| Tích hợp video facts từ Ads Management  | [docs/specs/2026-12-19-ads-management-video-facts-contract.md](specs/2026-12-19-ads-management-video-facts-contract.md) |
| Kho key AI                              | [docs/specs/2026-12-19-ai-key-pool-spec.md](specs/2026-12-19-ai-key-pool-spec.md)                                       |
| Design brief giao diện                  | [docs/design/design-brief.md](design/design-brief.md)                                                                   |

> **Về độ chính xác:** tài liệu này tổng hợp từ spec MVP, các ADR, RUNBOOK, định nghĩa queue và cấu trúc code hiện tại.
> Các con số mặc định (ngưỡng Gate, trọng số, nhịp kéo) là mặc định của spec; giá trị thực tế có thể khác vì nằm trong
> Formula Version và cấu hình theo App. Khi tài liệu và code lệch nhau, code và ADR mới nhất là chuẩn.
