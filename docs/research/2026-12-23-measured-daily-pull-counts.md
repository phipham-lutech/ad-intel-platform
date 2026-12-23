# Số pull mỗi ngày, đếm bằng chính planner trên DB local

Ngày đo: 2026-12-23. Bảng "Con số mục tiêu" của
[plan nhịp kéo và gộp app Adjust](../plans/2026-12-23-queue-cadence-and-adjust-batching.md) và phần Hệ quả của
[ADR 0017](../adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md) là số tính tay. File này thay chúng bằng số
đếm được khi chạy code planner thật qua 24 giờ mô phỏng, trước và sau thay đổi, với cùng đầu vào lấy từ DB local.
Không có call nào tới Meta, Google, TikTok hay Adjust.

## Tóm tắt

1. **Tổng: 60,297 → 33,935 pull mỗi ngày (−26,362, −43.7%).** So với mốc mà plan dùng (development ngay trước khi làm
   plan, `e2df1de`), trước là 59,817, giảm −43.3%. Plan ước lượng ~59,800 → ~33,900: khớp tới từng job.
2. **Delivery không đổi tổng: 23,520 → 23,520.** Theo từng nền tảng cũng không đổi (Google 6,360, Meta 10,800, TikTok
   6,360); chỉ việc chia giữa các queue đổi. Con số "23,040 trước" trong plan là mốc `e2df1de`, lúc T-0 đã tách sang
   `delivery-today` nhưng mất by-country T-0 (480 job). Ở `8d4e282`, T-0 còn nằm trong `delivery-hot` và vẫn có
   by-country mỗi giờ.
3. **Adjust: 36,777 → 10,415 call mỗi ngày (−71.7%).** Plan ghi ~36,800 → 10,415: khớp. Lượng dữ liệu tính bằng
   app-ngày giảm từ 313,026 xuống 162,474 (−48.1%). Con số −53% của plan chỉ tính T-0..T-7 (`mmp-hot` cũ so với
   `mmp-today` + `mmp-hot` mới: 282,816 → 132,264, −53.2%), không tính Cohort Maturity vốn không đổi app-ngày.
4. **Không thấy planner nào sai ở nhịp chuẩn.** Code sau thay đổi: không job trùng (account, ngày, kind) trong một tick,
   không hai queue cùng kéo một (account, ngày, kind), mọi tuổi ngày T-0..T-30 (delivery) và T-0..T-60 (Adjust) đều được
   kéo, by-country T-0 có mặt đủ 24 giờ, không nhóm Adjust nào vượt `MAX_APP_DAYS` hay `MAX_APPS_PER_CALL`.
5. **Một điểm lệch nhỏ khi tick chạy trễ** (đã sửa sau lần đo, xem [Tick trễ](#tick-trễ-mở-cửa-sổ-hai-lần)): comment của
   `opensWindow` nói BullMQ sẽ bỏ slot kế tiếp khi tick trễ qua hết cửa sổ, nhưng BullMQ chỉ bỏ slot đó khi tick trễ bắt
   đầu **sau** slot đó. Tick trễ rơi vào khoảng giữa thì cửa sổ được mở hai lần: by-country T-0 hai lần trong một giờ
   (`delivery-today` trễ 14–15 phút) hoặc T-2..T-7 hai lần trong 4 giờ (`delivery-hot` trễ 55–60 phút, tối đa +480 job).

## Đầu vào

Đọc từ Postgres local (`DATABASE_URL` trong `Backend/.env`) trong một session `default_transaction_read_only=on`, bằng
chính các store của workers: `PgSchedulerStore.trackedAccounts()` và `PgAdjustAppDirectory.trackedApps()`.

| Đầu vào | Số lượng |
|---|---|
| Ad Account được xếp lịch (`is_tracked`, credential `active`, nền tảng `is_active`, `platform_status <> 'inactive'`) | 60: Google 20, Meta 20, TikTok 20 |
| Ad Account có trong DB | 724 (664 không theo dõi, trong đó 21 account Google `inactive`) |
| Adjust app mà planner gộp (`adjust_app_map` join `apps`) | 285: Android 273, iOS 12 |
| App có token, token khác nhau | 285, 285 |
| Credential Adjust `active` | 1 |

Hai câu query không đổi giữa `8d4e282` và code hiện tại, nên cả ba lần chạy dùng cùng một file đầu vào.

## Phương pháp

- Script Node 26 đặt trong `$TMPDIR`, không commit. Nó nạp thẳng file `.ts` của một cây `Backend/` (transpile bằng
  `typescript` khi `require`, package `@adintel/*` trỏ về `src/` như `moduleNameMapper` của jest).
- Ba cây code, cùng `node_modules` (lockfile giống hệt nhau):
  - **Sau**: development `ef87d1d`.
  - **Trước**: `8d4e282`, development trước nhánh `feat/queue-cadence-adjust-batching` và trước cả `5cbe27d` (tách
    `delivery-today`).
  - **Mốc của plan**: `e2df1de`, commit plan; có `delivery-today` nhưng chưa có thay đổi nào của plan.
- Ngày mô phỏng: 2026-12-23 00:00 tới 24:00 Asia/Ho_Chi_Minh. Mỗi queue có đồng hồ trong `QUEUE_DEFINITIONS` của cây đó
  tick đúng một lần ở mỗi slot: `every` theo `everyMs` và `offsetMs` (căn theo UTC như BullMQ), `cron` theo giờ
  UTC+7. Code trước chưa có offset; chạy với pha 0, 7 và 13 phút đều ra cùng số.
- Tick đi qua đúng đường production: `scheduler.tick(queue)(job)` → `runTier` cho `delivery-today`, `delivery-hot`,
  `delivery-stabilize`, `structure-sync`; `createMmpTodayTick`, `createMmpHotTick`, `createCohortMaturityTick` cho
  Adjust. Job tick mang id `repeat:<queue>-schedule:<slot>` như BullMQ đặt, nên `scheduledAtOf` đọc được slot. Đồng hồ
  giả của planner đặt bằng slot. Chạy lại với tick trễ 30 giây và 10 phút cũng ra đúng các số dưới đây.
- Enqueuer giả chỉ ghi lại job. Dedupe như BullMQ:
  - Job của scheduler dùng `deduplication.id`, chỉ chặn khi job cũ còn chờ hoặc đang chạy, nên chỉ đếm id khác nhau
    **trong một tick**. Giả định mỗi tick chạy xong trước tick kế tiếp của cùng queue; khi queue bị dồn, số thật thấp
    hơn vì job còn chờ chặn job lặp lại.
  - Job Adjust dùng `jobId`, BullMQ giữ job đã xong (`removeOnComplete` 24 giờ, tối đa 1,000 job), nên id đã gặp
    trong ngày bị bỏ. Chỉ `mmp-hot` cũ chịu ảnh hưởng: tick 15 phút lập lại by-country 4 lần mỗi giờ với cùng id theo
    giờ (55,872 job lập, 35,352 vào queue). Queue đó nhận 1,473 job mỗi giờ, quá 1,000; job by-country được thêm
    cuối tick đầu giờ nên thường vẫn còn tới tick :45, nhưng job nào đã bị xoá thì bị kéo lại, nên số trước là mức thấp
    nhất.
- Một job là một call Report Service, tức không app nào bị từ chối; chia đôi nhóm chỉ thêm call khi Adjust từ chối.
- Không tính: `gap-recovery` (theo lỗi), `backfill` (theo yêu cầu), `reconciliation` (một lượt mỗi ngày), pull ngay khi
  Ad Account được bật theo dõi và lượt Cohort Maturity chạy sớm khi khớp token mới. D_max mặc định 60, bằng
  `COUNTRY_BACKFILL_DAYS`, nên tick 02:00 không có backfill by-country. `DELIVERY_TODAY_EVERY_MS` mặc định 15 phút.
- Kiểm tra kèm theo: job trùng (account hoặc app, ngày, kind) trong một tick; một (account, ngày, kind) bị hai queue
  kéo; số lần và khoảng cách lớn nhất giữa hai lần kéo của từng tuổi ngày; by-country T-0 có trong từng giờ; nhóm Adjust
  vượt `MAX_APP_DAYS` hoặc `MAX_APPS_PER_CALL`.

## Kết quả theo queue

| Queue | Tick/ngày trước → sau | Trước (`8d4e282`) | Mốc plan (`e2df1de`) | Sau (`ef87d1d`) | Δ so với trước |
|---|---|---|---|---|---|
| `delivery-today` | — → 96 | — | 5,760 | 6,240 | +6,240 |
| `delivery-hot` | 96 → 24 | 11,040 | 4,800 | 4,800 | −6,240 |
| `delivery-stabilize` | 6 → 6 | 11,040 | 11,040 | 11,040 | 0 |
| `structure-sync` | 24 → 24 | 1,440 | 1,440 | 1,440 | 0 |
| **Delivery** | | **23,520** | **23,040** | **23,520** | **0** |
| `mmp-today` | — → 96 | — | — | 1,128 | +1,128 |
| `mmp-hot` | 96 → 24 | 35,352 | 35,352 | 6,864 | −28,488 |
| `cohort-maturity` | 1 → 1 | 1,425 | 1,425 | 2,423 | +998 |
| **Adjust** | | **36,777** | **36,777** | **10,415** | **−26,362 (−71.7%)** |
| **Tổng** | | **60,297** | **59,817** | **33,935** | **−26,362 (−43.7%)** |

So với mốc plan, tổng giảm −25,882 (−43.3%); delivery tăng +480, đúng 480 job by-country T-0 được trả lại.

Delivery theo nền tảng và kind (sau thay đổi):

| Queue | Google `delivery` | Meta `delivery` | Meta `delivery_country` | TikTok `delivery` | `structure` (3 nền tảng) |
|---|---|---|---|---|---|
| `delivery-today` | 1,920 | 1,920 | 480 | 1,920 | — |
| `delivery-hot` | 1,200 | 1,200 | 1,200 | 1,200 | — |
| `delivery-stabilize` | 2,760 | 2,760 | 2,760 | 2,760 | — |
| `structure-sync` | — | — | — | — | 480 + 480 + 480 |
| **Tổng sau** | **6,360** | **5,880** | **4,440** | **6,360** | **1,440** |
| Trước (`8d4e282`) | 6,360 | 5,880 | 4,440 | 6,360 | 1,440 |
| Mốc plan (`e2df1de`) | 6,360 | 5,880 | 3,960 | 6,360 | 1,440 |

Số lần kéo mỗi ngày của một account theo tuổi ngày, sau thay đổi: T-0 96 lần (cách nhau 15 phút), T-1 24 lần (1 giờ),
T-2..T-30 6 lần (4 giờ); Meta by-country T-0 và T-1 24 lần, T-2..T-30 6 lần. Trước (`8d4e282`) giống hệt; ở mốc plan
by-country T-0 không bao giờ được kéo (20 account × 24 giờ thiếu, đúng regression ADR 0017 nêu).

## Adjust theo loại call

App-ngày của một call là số app × số ngày cài đặt nó đọc.

Trước (`8d4e282`, giống `e2df1de`):

| Queue, kind | Call/ngày | Cỡ call (app × ngày) | App-ngày | App-ngày/call |
|---|---|---|---|---|
| `mmp-hot` cohort | 27,360 | 1 × 8 | 218,880 | 8 |
| `mmp-hot` SKAN | 1,152 | 1 × 8 | 9,216 | 8 |
| `mmp-hot` by-country | 6,840 | 1 × 8 | 54,720 | 8 |
| `cohort-maturity` cohort | 285 | 1 × 53 | 15,105 | 53 |
| `cohort-maturity` by-country | 1,140 | 1 × 14 (855), 1 × 11 (285) | 15,105 | 13.3 |
| **Tổng** | **36,777** | | **313,026** | **8.5** |

Sau (`ef87d1d`):

| Queue, kind | Call/ngày | Cỡ call (app × ngày) | App-ngày | App-ngày/call |
|---|---|---|---|---|
| `mmp-today` cohort | 1,128 | 50 × 1 (360), 35 × 1 (72), 10 × 8 (672), 5 × 8 (24) | 75,240 | 66.7 |
| `mmp-hot` SKAN | 24 | 12 × 8 | 2,304 | 96 |
| `mmp-hot` by-country | 6,840 | 1 × 8 | 54,720 | 8 |
| `cohort-maturity` cohort | 285 | 1 × 53 | 15,105 | 53 |
| `cohort-maturity` by-country | 2,138 | 1 × 7 (1,995), 2 × 4 (142), 1 × 4 (1) | 15,105 | 7.1 |
| **Tổng** | **10,415** | | **162,474** | **15.6** |

`mmp-today` mỗi giờ: tick đầu giờ 29 call (28 nhóm 10 app + 1 nhóm 5 app, T-7..T-0), ba tick còn lại mỗi tick 6 call (5
nhóm 50 app + 1 nhóm 35 app, chỉ T-0): 24 × 29 + 72 × 6 = 1,128. Mỗi app được đọc cohort T-0 96 lần mỗi ngày, T-1..T-7
24 lần, SKAN và by-country T-0..T-7 24 lần, T-8..T-60 một lần. Trước thay đổi cohort và SKAN T-0..T-7 là 96 lần.

By-country vẫn chiếm phần lớn số call Adjust sau thay đổi: 8,978 trên 10,415 (86%). Nhóm lớn nhất của mỗi kind nằm
đúng ngân sách: cohort 10 × 8 = 80, SKAN 12 × 8 = 96, by-country 1 × 8 = 8 và 2 × 4 = 8.

## So với ước lượng của plan

| Nhóm | Plan trước | Đo trước (`e2df1de` / `8d4e282`) | Plan sau | Đo sau |
|---|---|---|---|---|
| Delivery | 23,040 | 23,040 / 23,520 | 23,520 | 23,520 |
| `mmp-today` | — | — | 1,128 | 1,128 |
| `mmp-hot` | 35,352 | 35,352 | 6,864 | 6,864 |
| `cohort-maturity` | 1,425 | 1,425 | 2,423 | 2,423 |
| **Tổng** | **~59,800** | **59,817 / 60,297** | **~33,900** | **33,935** |

Số đo khớp với plan ở mọi dòng. Hai chỗ cần ghi rõ:

- **Mốc "trước".** Plan tính từ development lúc viết plan (`e2df1de`), khi T-0 đã có queue riêng. So với `8d4e282`, cột
  trước của delivery là 23,520 chứ không phải 23,040: lúc đó `delivery-hot` 15 phút vẫn kéo T-0 mỗi tick và by-country
  ở tick đầu giờ, nên không mất 480 job by-country T-0.
- **"Lượng dữ liệu Adjust −53%".** Đúng khi chỉ tính T-0..T-7 (−53.2%). Tính cả Cohort Maturity thì −48.1%. App-ngày
  không phải số row: một app-ngày by-country nặng hơn nhiều so với cohort, và by-country không giảm (54,720 app-ngày ở
  `mmp-hot`), nên lượng byte giảm ít hơn tỷ lệ app-ngày.

## Tick trễ mở cửa sổ hai lần

**Đã sửa sau lần đo:** `opensWindow` giờ chỉ cho tick trễ mở cửa sổ sau khi nó bắt đầu sau slot đầu của cửa sổ đó (slot
mà BullMQ bỏ). Bắt đầu trước slot đó thì để slot đó mở, nên các dòng "mở hai lần" trong bảng dưới không còn xảy ra.
`scheduled-at.spec.ts` có các ca 11:00:30 / 11:02 và 11:02 / 11:07 tương ứng. Phần dưới giữ nguyên để ghi lại điều đã đo.

Không phải lỗi ở nhịp chuẩn. `opensWindow` trong
[scheduled-at.ts](../../Backend/apps/workers/src/runtime/scheduled-at.ts) coi một tick là tick mở cửa sổ (đầu giờ, đầu
4 giờ) khi slot của nó nằm đầu cửa sổ, **hoặc** khi nó chạy trễ sang cửa sổ sau. Comment giải thích vế sau: "BullMQ
then skips the queue's next slot, which would have opened it". BullMQ 6.7 tạo lượt kế tiếp lúc tick bắt đầu chạy, với
`nextMillis = prevMillis + every`, và chỉ nhảy tới slot sau nữa khi slot đó đã qua (`getJobSchedulerEveryNextMillis`).
Vậy nếu tick trễ bắt đầu sau khi cửa sổ mới mở nhưng trước slot kế tiếp, slot kế tiếp vẫn chạy và cũng mở cửa sổ.

Mô phỏng một tick trễ duy nhất, có tính việc BullMQ bỏ các slot đã qua:

| Tick trễ | Bắt đầu lúc | Kết quả |
|---|---|---|
| `delivery-today` slot 10:46, trễ 14.5 phút | 11:00:30 | Cả tick đó và tick 11:01 kéo by-country T-0: 25 lần trong ngày thay vì 24, +20 job |
| `delivery-today` slot 10:46, trễ 16 phút | 11:02 | Slot 11:01 bị bỏ, tick trễ mở giờ 11: đúng 24 lần |
| `delivery-hot` slot 10:05, trễ 57 phút | 11:02 | Cả tick đó và tick 11:05 kéo T-2..T-7 và by-country: 7 lần thay vì 6, +480 job |
| `delivery-hot` slot 10:05, trễ 62 phút | 11:07 | Slot 11:05 bị bỏ: đúng 6 lần |
| `mmp-today` slot 10:48, trễ 13 phút | 11:01 | Cùng quý giờ 11:00 với tick 11:03, job id trùng nên BullMQ bỏ; không trùng, chỉ còn 95 lần đọc T-0 |

Khoảng trễ gây mở hai lần là [every − offset, every): `delivery-today` 14–15 phút, `delivery-hot` 55–60 phút,
`mmp-today` 12–15 phút (được job id theo quý giờ chặn). Job thừa của delivery có thể bị `deduplication.id` chặn nếu job
của tick trễ còn chờ trong queue, nên +20 và +480 là mức tối đa. Hậu quả chỉ là kéo thừa một lần, không thiếu dữ liệu.

## Đo thật trên workers local

Workers, api và data-core local chạy với credential thật, kéo dữ liệu thật. Số dưới đây đọc từ Redis (BullMQ giữ tối đa
1,000 job đã xong mỗi queue, nên đếm theo từng giờ hoặc theo bộ đếm id của queue) chứ không gọi thêm API.

- 11:36 tới 15:23: bản `d0fa681` (nhóm Adjust 160 app-ngày, lát by-country 14 ngày).
- Từ 15:23: development `1b2bd25` (nhóm 80 app-ngày, lát 7 ngày).

| Queue | Đo được | Quy ra ngày | Mô phỏng |
|---|---|---|---|
| `delivery-today` | 260 job mỗi giờ (Google 80, Meta 80, Meta by-country 20, TikTok 80) | 6,240 | 6,240 |
| `delivery-hot` | 80 job mỗi giờ (chỉ T-1); tick 15:05 có 560 job (T-1..T-7) | 18 × 80 + 6 × 560 = 4,800 | 4,800 |
| `delivery-stabilize` | Tick 15:3x: 1,840 job | 6 × 1,840 = 11,040 | 11,040 |
| `structure-sync` | 60 job mỗi giờ | 1,440 | 1,440 |
| `mmp-hot` | 285 by-country và 1 SKAN mỗi giờ | 6,864 | 6,864 |
| `mmp-today` (`1b2bd25`) | Tick 16:00: 29 call (28 nhóm 10 app + 1 nhóm 5 app); tick 16:15: 6 call | 24 × 29 + 72 × 6 = 1,128 | 1,128 |

Mỗi lần restart api và workers, mỗi queue chỉ thêm một job tick, không kéo thêm pull nào.

Thời gian một job (từ lúc worker nhận tới lúc xong, gồm cả ghi Raw Payload và gửi sang data-core; HTTP timeout của
Adjust là 60 giây):

| Call | p50 | p90 | Max | Retry |
|---|---|---|---|---|
| Nhóm cohort 20 app × 8 ngày (`d0fa681`, 70 call) | 44 s | 64 s | 97 s | 0 |
| Nhóm cohort 10 app × 8 ngày (`1b2bd25`, tick 16:00, 28 call) | 20 s | 36 s | 43 s | 0 |
| Nhóm cohort 50 app × 1 ngày | 20–21 s | 22–36 s | 50 s | 1 / 70 |
| By-country 1 app × 8 ngày (`mmp-hot`, 994 call) | 4 s | 15 s | 63 s | 12 timeout, retry đều qua |
| Cohort Maturity 1 app × 53 ngày (233 call) | 5 s | 22 s | 44 s | 1 |
| Cohort Maturity by-country 1 app × 14 ngày (576 call) | 3 s | 17 s | 58 s | 4 |

- App nặng nhất theo installs (A035, A109, A074, A121, A117, A201 của báo cáo spike) mất 8–25 s cho by-country 1 app ×
  8 ngày và 17–33 s cho cohort 1 app × 53 ngày. Chậm nhất là A074 by-country 14 ngày: 25–47 s, sát timeout; lát 7 ngày
  của `1b2bd25` chia đôi call này.
- Các lần timeout rơi vào cả app không thuộc nhóm nặng và không lặp lại trên cùng app: đó là độ trễ đột biến phía
  Adjust, retry của BullMQ xử lý được.

## Tái lập

Script gồm `register.cjs` (nạp `.ts`), `fetch-inputs.cjs` (đọc DB, read-only) và `simulate.cjs` (chạy planner, đếm),
chạy bằng `node --no-experimental-strip-types -r ./register.cjs` với `SIM_ROOT` trỏ vào `Backend/` của cây cần đo.
`SIM_LAG_MS`, `SIM_PHASE_MS` và `SIM_LATE=<queue>@<HH:MM>@<ms>` cho các lần chạy trễ và lệch pha ở trên.
