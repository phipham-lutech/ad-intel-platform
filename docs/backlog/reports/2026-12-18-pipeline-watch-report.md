# Pipeline watch: báo cáo theo dõi (18/12/2026)

Theo brief `2026-12-18-pipeline-watch-brief.md`. Session chỉ đọc DB, Redis và healthz, không sửa code hay dữ liệu.
Mỗi snapshot chụp bằng một script đọc-only: đếm dòng theo bước, `ingestion_watermarks`, `backfill_plans`,
`rollup_watermarks`, `data_health_alerts`, queue BullMQ, stream `ingest.raw`/`events`.

## Dòng thời gian

| Giờ (+07) | Quan sát |
|-----------|----------|
| 15:56 | workers :3001 và data-core :8081 trả `{"status":"ok"}`. 0 ad account tracked. Mọi bảng sinh ra đều rỗng; stream `ingest.raw`, `events`, `*.dead` đều có len 0; ba consumer group (`data-core`, `data-core-evaluation`, `data-core-rollup`) mỗi group 3 consumer, lag 0. Mọi queue lặp đã có tick `delayed`. |
| 16:00-16:20 | Người dùng báo đã bật 3 account, nhưng DB vẫn 0 tracked. Redis không có phiên `adintel:session:*` (FLUSHDB lúc 13:35 đã xóa), `users.last_login_at` = 13:06 +07: các lệnh PATCH từ UI bị 401. |
| 16:23 | 2 account tracked: `act_3216148798594430` (Lutech Risk Hybrid-1_Drama), `act_1621579432780647` (Lutech Risk IAA-5_Drama2), USD, Asia/Ho_Chi_Minh, có credential. Không có dòng `audit_log` mới (max id 46 = logout 13:06), `last_login_at` không đổi. |
| 16:24 | Chưa có job nào chạy. Lịch lặp tính từ lúc workers khởi động (15:55:10), không theo mốc giờ tròn: tick rơi vào :10/:25/:40/:55; `structure-sync` 16:55, `delivery-stabilize` 19:55. |
| 16:25:10 | Tick `delivery-hot` tạo 16 job (2 account × T-0..T-7). `gap-recovery` thấy 1.470 giờ trống, tạo 62 job (T-0..T-30) và lên 4 `backfill_plans` (delivery + delivery_country × 2 account, cửa sổ 19/09..17/11), đẩy 20 job backfill (10 ngày mới nhất mỗi account). Không có lỗi: `failed` = 0 ở mọi queue, `ingest.raw.dead` = 0. |
| 16:31 | 78 campaign, 580 ad, 0 ad_set, 0 creative, 0 platform_media, 0 app. `fact_delivery_hourly` có 49.110 dòng, 08/11..18/12 (41 ngày), spend 15.055,54 USD, **toàn bộ `app_id` NULL**. Watermark delivery: 1.951 ok, 3 `anomaly_hold`, 2.400 pending (19/09..07/11); delivery_country: 120 pending, 0 ok. `agg_campaign_daily` 845 dòng, `agg_app_hourly_spend` 0, `agg_creative_daily` 0. `rollup_watermarks.fact_delivery_hourly` = 16:27:33. Data Health: 78 `unmapped_campaign` open (= toàn bộ campaign), 3 `anomaly` open. `ingest.raw` 82 message, lag 0. Adjust và evaluation chưa có gì. |
| 16:55:10 | Tick `structure-sync` tạo 2 job structure; app 1 (`com.watch.short.dramas`) tạo lúc 16:55:16, app 2 (`com.ts.movies.xdrama`) lúc 16:55:50. `mmp-hot` lúc 16:55:10 trả `skipped: no-apps`, hụt 6 giây (5/5 tick từ 15:55 đều `no-apps`). `creative-identity` lúc 16:55:10 trả `processed: 0`, vì chạy trước khi structure ghi xong. `gap-recovery` đẩy lượt backfill thứ 2 (20 job). Sweep Data Health lúc 16:55:27 đóng 16 `unmapped_campaign`. |
| 16:56:55 | Thêm một job structure thứ hai cho `act_1621579432780647` (job 12; job 10 cho cùng account vừa xong lúc 16:55:50), không rõ nguồn: tick đã trả `jobs: 2`, gap-recovery trả `gapHours: 0`. |
| 16:57 | 2 app, 96 campaign (thêm 18 campaign không có spend), 792 ad, 765 `platform_media`, **0 creative, 0 ad_set**. `fact_delivery_hourly` 61.707 dòng, 29/10..18/12 (51 ngày), **61.707/61.707 có `app_id`** (dòng cũ đã được gắn lại app). `agg_app_hourly_spend` 2.106, `agg_campaign_daily` 1.068, `agg_creative_daily` 0. `adjust_app_map` 0. Stream `events` 82 message (81 `mapping.changed`, 1 `spend.revised`), evaluation 0. Còn 65 `unmapped_campaign` mở, đều thuộc app 2 (tạo 23 giây sau lượt sweep), dù campaign đã có `app_id`. |
| 16:5x | Phát hiện một session khác đang sửa song song: working tree có `tracked-listener.ts` mới, `scheduler.ts`/`host.ts`/`ingestion-host.ts` đã sửa, và migration `20261218100001_ing_009_notify_tracked_ad_accounts` **đã áp lên DB local** (trigger `ad_accounts_notify_tracked`). **Đính chính (17:16):** api và workers đã được khởi động lại lúc 16:54:01 (pid 66913/66914) từ bản `dist` build 16:54:01, bản này có `tracked-listener.js`, và đã có kết nối `LISTEN ad_account_tracked` từ 16:54:03. Từ 16:54 trở đi, quan sát phản ánh code mới; job structure thứ hai lúc 16:56:55 nhiều khả năng do listener nhận NOTIFY (một lần `is_tracked` chuyển false sang true). data-core vẫn là tiến trình 15:55:27. Lúc 16:54:23 có một lần logout (audit id 47), `last_login_at` = 16:54:25, và từ đó Redis có phiên. |
| 17:10:10 | `mmp-hot` lần đầu có App: `adjust_app_map` 2 dòng `auto` (token `27om3ac3widc`, `xzzwa3h837r4`). Watermark Adjust `cohort`, `cohort_country`, `active_ad_revenue` mỗi loại 16 ok (2 app × 11..18/12). `fact_cohort_daily` 332 dòng, 17.042 installs, 332/332 có `campaign_id`, **0/332 có `creative_id`** (đã biết, SPK-002). `fact_active_ad_revenue` 332, `fact_cohort_country_daily` 7.497. Tick hot 17:10 mang country: `fact_delivery_country_daily` 14.941 dòng, watermark `delivery_country` 16 ok. Mở **226 `orphan_campaign`** (F7). |
| 17:10:27 | Sweep đóng nốt 65 `unmapped_campaign` (tổng 81 resolved, 0 open). |
| 17:25:10-17:29:36 | `creative-identity` chạy 4 phút 26 giây: `processed 765, created 406, linked 359, failed 0`. `creatives` 406, `creative_links` 765, `agg_creative_daily` 4.296 dòng ngay sau đó. |
| 19:25 / 22:25 | `backfill_plans` delivery `completed` lúc 19:25:10, delivery_country lúc 22:25:11 (2/2 mỗi loại), khớp ước tính. |
| 23:00:03 | Theo yêu cầu của người dùng, session thêm một job `tick` vào queue `cohort-maturity` (jobId `manual-cohort-maturity-1797609603057`, data `{"queue":"cohort-maturity"}`). Kết quả: `planned, apps 2, jobs 2, batchDate 2026-12-18`. Các lượt kéo cohort và cohort_country 19/10..10/12 (53 ngày mỗi app), cùng country backfill 19/09..18/10, xong lúc 23:00:22-23:00:36, 0 lỗi. Batch `adjust-cohort-batch-2026-12-18` trả `published, apps 2, missing 0` lúc 23:00:29. |
| 23:00:29 | Evaluation chạy: 473 `evaluations` (89 campaign, 384 creative), `formula_versions` 2 (mỗi App một bản), `label_history` 473, `eval_date` 18/12, cohort age d7. `fact_cohort_daily` lên 1.934 dòng (21/10..18/12, 199.674 installs, 0 có `creative_id`). `orphan_campaign` lên 408. 3 `anomaly_hold` vẫn mở (F4). |

## Phát hiện

### F1. Queue `ai-attributes` và `enrichment-sync` có tick nhưng không có worker

- **Bước:** 6 (AI attributes), và phần enrichment từ Ads Management.
- **Kỳ vọng:** worker nhận tick 5 phút của `ai-attributes` để gắn nhãn Creative.
- **Thực tế:** `bull:ai-attributes:prioritized` và `bull:enrichment-sync:prioritized` mỗi queue có 1 job `tick`, tạo
  lúc 15:55:10 và không có ai lấy. `CLIENT LIST` cho thấy workers mở kết nối cho 9 queue (cohort-maturity,
  account-discovery, backfill, gap-recovery, delivery-hot, delivery-stabilize, fx-daily, mmp-hot, structure-sync);
  không có kết nối cho `ai-attributes` hay `enrichment-sync`, và hai queue này không có key `stalled-check`.
- **Nguyên nhân:** `Backend/deploy/host-dev.env` không có `GEMINI_API_KEY`/`OPENAI_API_KEY`, nên
  `startAiAttributes` trả `null` và chỉ log một cảnh báo (`Backend/apps/workers/src/ingestion-host.ts:86-97`).
  `ADS_MANAGEMENT_ENABLED=false` tắt `enrichment-sync`. Riêng `runtime.registry.syncSchedulers()` vẫn ghi lịch lặp
  cho mọi queue trong `Backend/apps/workers/src/runtime/queue-registry.ts`, kể cả queue không có worker.
- **Hệ quả:** ở môi trường local này, bước 6 sẽ không bao giờ tạo `creative_ai_analyses` hay `creative_attributes`
  source `ai`. Đây là do cấu hình, không phải lỗi pipeline. Phụ: mỗi 5 hoặc 15 phút một tick mới lại thay tick cũ
  (cùng repeat key) hoặc tồn thêm trong Redis, và không có Data Health hay healthz nào báo bước này đang tắt.
- **Mức độ:** chặn bước 6 trên local (do cấu hình); nâng cấp về khả năng quan sát.
- **Đề xuất:** (a) nếu muốn kiểm bước 6 thì thêm key LLM vào `host-dev.env`, việc này người dùng quyết; (b) chỉ ghi
  lịch lặp cho queue thật sự có worker, hoặc để `/healthz` (hay Data Health) liệt kê queue đang tắt kèm lý do, để
  UI không âm thầm thiếu AI attributes.

### F2. Bật tracking không khởi động gì ngay; job `plan` của backfill không ai gọi

- **Bước:** 1.
- **Kỳ vọng:** bật một ad account thì có dữ liệu sớm: structure, hot, và backfill được lên kế hoạch.
- **Thực tế:** `AdAccountService.setTracked` chỉ chạy `UPDATE ad_accounts SET is_tracked` rồi trả về
  (`Backend/apps/api/src/modules/connections/ad-accounts/ad-account.service.ts:71-77`). Mọi việc phải chờ tick lặp:
  `delivery-hot` tối đa 15 phút, `gap-recovery` (lên kế hoạch backfill) tối đa 30 phút, `structure-sync` tối đa 1
  giờ, `delivery-stabilize` tối đa 4 giờ (`Backend/apps/workers/src/runtime/queue-registry.ts:36-48`). Queue
  `backfill` có handler cho job `plan` (`Backend/apps/workers/src/scheduler/scheduler.ts:106-116`, `force: true`),
  nhưng tìm trong `Backend/apps` không có chỗ nào enqueue job tên `plan`.
- **Mức độ:** chậm, nâng cấp.
- **Đề xuất:** khi `is_tracked` chuyển false sang true, API enqueue một job `plan` cho account đó trên queue
  `backfill` (handler đã có sẵn), kèm một lượt `structure-sync` và `delivery-hot` cho riêng account đó. Nếu không
  làm thì UI nên nói rõ "dữ liệu đầu tiên sau tối đa 15 phút, cấu trúc campaign sau tối đa 1 giờ".

### F3. `is_tracked` đổi nhưng không có audit và không có phiên đăng nhập

- **Thực tế:** lúc 16:23, 2 account chuyển `is_tracked = true`, trong khi `audit_log` không có dòng mới (max id 46 là
  logout lúc 13:06 +07), `users.last_login_at` vẫn là 13:06 +07, và Redis không có key `adintel:session:*`. Interceptor
  audit ghi mọi request đổi trạng thái (`Backend/apps/api/src/modules/iam/audit/audit.interceptor.ts:67-83`); nếu
  ghi lỗi thì chỉ log ra terminal, không chặn request.
- **Người dùng xác nhận đã bật qua UI** (:5173). Account thứ ba báo lỗi trên UI, chưa rõ thông báo lỗi là gì.
- **Kiểm thêm lúc 16:42:** Redis db0 không có key `adintel:session:*` hay `adintel:user-sessions:*`; db1/db2 rỗng.
  `audit_log` max id vẫn là 46. Tiến trình API (pid 44570, chạy `apps/api/dist/main.js` với `host-dev.env`, khởi
  động 15:55:09) đang không mở kết nối TCP nào tới Redis :56379 hay Postgres :55432. Proxy Vite chỉ chuyển
  `/api/v1` sang :3102 và `/api/export` sang data-core, nên lệnh PATCH phải đi qua API này.
- **Chưa giải thích được:** một request đổi trạng thái đã qua session guard và cập nhật được DB, nhưng không để lại
  phiên trong Redis, không cập nhật `last_login_at` (lẽ ra phải có khi đăng nhập lại) và không ghi audit. Cần xem log
  terminal của API: tìm `audit write failed` và lỗi Redis hoặc session.
- **Bổ sung 17:20:** sau khi khởi động lại lúc 16:54, `audit_log` chỉ thêm id 47 (`POST /auth/logout` lúc 16:54:23).
  Lần đăng nhập 16:54:25 không ghi audit; điều này đúng thiết kế, vì interceptor bỏ qua request không có actor
  (`audit.interceptor.ts:55-57`). Lần bật lại tracking (có thể lúc 16:56:55, xem dòng thời gian) cũng không có
  audit, dù `audit.features.ts:10` có ánh xạ `ad-accounts` sang `connections` và hôm 16/12 vẫn ghi được. Interceptor
  chỉ bỏ qua khi `request.auth` không có, hoặc khi `repository.append` ném lỗi (lỗi này chỉ log). Vẫn cần log API
  để phân biệt hai trường hợp.
- **Mức độ:** có thể là lỗ hổng truy vết (thay đổi tracking không có audit). Cần log để kết luận.

### F4. Anomaly hold chặn ghi giờ lịch sử ngay trong lần nạp đầu

- **Bước:** 2 (normalize, ghi `fact_delivery_hourly`).
- **Kỳ vọng:** lần nạp đầu của một account mới ghi đủ các ngày đã chốt (T-25..T-27 là số Meta đã ổn định).
- **Thực tế:** 3 hold `INSTALL_DROP` cho account Hybrid-1_Drama, giờ 7 của 21, 22, 23/11 (observed 1, 1, 2 so với
  baseline 12,33), tạo lúc 16:26:27-28. Giờ 7 của 3 ngày đó **không có dòng fact nào**, trong khi 14..20/11 và
  24..25/11 đều có (spend giờ 7 khoảng 1-3 USD, installs 4-28):
  ```sql
  select f.reporting_date, count(*), round(sum(spend_usd),2), sum(coalesce(click_through_installs,0)+coalesce(view_through_installs,0))
  from fact_delivery_hourly f join campaigns c on c.id=f.campaign_id
  where c.ad_account_id='957fa1c7-60b7-4b4d-a407-c4dd8d2e1d6a' and reporting_hour=7
    and reporting_date between '2026-11-14' and '2026-11-25' group by 1 order by 1;
  ```
- **Nguyên nhân:** `evaluate` (`Backend/crates/data-core/src/anomaly/rules.rs:126-172`) lấy baseline từ 7 ngày trước
  có watermark ok (`history.rs`). Trong lần nạp đầu, các ngày đến cùng lúc theo thứ tự bất kỳ, nên baseline phụ
  thuộc ngày nào đã ok trước. Ví dụ 19/11 (5 installs) và 20/11 (4 installs) không bị giữ còn 21/11 (1 install) thì
  bị. Mức sàn 10 installs/giờ quá thấp với account spend 1-3 USD/giờ: số nhỏ dao động tự nhiên. Hold chỉ được nhả
  khi lần kéo sau của cùng giờ cho cùng số (`is_consistent`); với các ngày này, lần kéo đó là tick
  `delivery-stabilize` lúc 19:55, hoặc `gap-recovery` nếu nó coi `anomaly_hold` là giờ trống.
- **Rủi ro lớn hơn:** ngày trong cửa sổ backfill (cũ hơn T-30) chỉ được kéo một lần. Nếu bị giữ ở đó thì sẽ không
  có lần kéo sau để nhả, và giờ đó thiếu mãi cho tới khi operator nhả tay.
- **Mức độ:** sai số liệu (thiếu 3 giờ spend và installs); tạm thời nếu stabilize nhả được.
- **Đề xuất:** không chặn ghi cho ngày đã chốt (tier `stabilization` hay `backfill`, hoặc ngày cũ hơn N ngày): chỉ
  mở cảnh báo, không giữ số. Hoặc chỉ đánh giá anomaly khi account đã có đủ lịch sử ok *trước* ngày đầu của lượt nạp
  đầu. Nâng mức sàn theo tổng ngày thay vì theo giờ. Sẽ kiểm lại sau 19:55.

### F5. Fact Meta chưa gắn App trước khi structure-sync chạy: 78/78 campaign mở `unmapped_campaign`

- **Bước:** 2, 4, 7.
- **Thực tế lúc 16:31:** `apps` 0, `ad_sets` 0, `creatives` 0, `platform_media` 0; 49.110/49.110 dòng
  `fact_delivery_hourly` có `app_id` NULL; `agg_app_hourly_spend` 0; 78 cảnh báo `unmapped_campaign` open cho đúng
  78 campaign. `structure-sync` chạy mỗi giờ, lượt đầu sau khi bật account là 16:55:10.
- **Hệ quả:** trong khoảng tối đa 1 giờ đầu, mọi màn hình theo App trống và Data Health đầy cảnh báo giả.
- **Kết quả sau 16:55:** (a) đúng: 2 app được tạo từ promoted app (`store_id` = package; `name` cũng chính là
  package, `monetization` NULL); (b) đúng: 61.707/61.707 dòng fact có `app_id`, kể cả dòng ghi trước đó, và 81 sự
  kiện `mapping.changed` được phát; (c) đúng một phần: sweep 16:55:27 đóng 16 cảnh báo; 65 cảnh báo của app 2 (tạo
  lúc 16:55:50) còn mở tới lượt sweep sau (17:10:27), dù `campaigns.app_id` đã có. Sweep chạy 15 phút một lần
  (`Backend/crates/data-core/src/health/sweep.rs:16`), nên cảnh báo sai tồn tại thêm tới 15 phút.
- **Chuỗi trễ thực tế cho account mới:** bật lúc 16:23, có fact lúc 16:26 (không có App), có App lúc 16:55, hết cảnh
  báo sai sau 17:10. Bước Adjust bám theo App, nên lượt `mmp-hot` có ích đầu tiên là 17:10.
- **Đề xuất:** chạy `structure-sync` cho account ngay khi bật tracking, trước các job delivery (session song song
  đang làm đúng việc này bằng `tracked-listener` và `pg_notify`). Writer nên đóng `unmapped_campaign` ngay khi
  gắn `app_id` cho campaign, cùng chỗ phát `mapping.changed`, thay vì đợi sweep. App tự tạo nên lấy tên hiển thị từ
  store hoặc promoted object, thay vì dùng package.

### F6. Evaluation chỉ chạy theo batch cohort-maturity lúc 02:00: account mới chờ tới sáng hôm sau

- **Bước:** 5.
- **Thực tế:** `trigger_of` chỉ nhận `cohort.batch.completed` có `batch = cohort_maturity`
  (`Backend/crates/data-core/src/eval/job/trigger.rs:33-43`); các batch `mmp_hot`/`backfill` và mọi sự kiện khác đều
  bỏ qua. `cohort-maturity` chạy theo cron `0 2 * * *` (`queue-registry.ts:40-41`). Lúc 16:57, stream `events` có 82
  message (81 `mapping.changed`, 1 `spend.revised`), nhóm `data-core-evaluation` đọc hết, lag 0, `evaluations` = 0,
  `formula_versions` = 0, đúng như thiết kế.
- **Hệ quả:** account bật buổi chiều thì không có label hay score cho tới sau 02:00 hôm sau, dù hot, stabilize và
  backfill đã đủ. Session này không thể quan sát bước 5 trước 02:00 nếu không kích hoạt tay.
- **Mức độ:** chậm, nâng cấp (đúng spec FR-EVA-02, nhưng trải nghiệm onboarding kém).
- **Đề xuất:** khi một App lần đầu có `adjust_app_map` và lượt `cohort-maturity` đầu chưa chạy, enqueue một lượt
  `cohort-maturity` cho App đó (hoặc cho phép admin chạy tay từ UI). UI nên ghi rõ "Evaluation đầu tiên sau 02:00".

### F7. 226 `orphan_campaign` sau lượt Adjust đầu: phần lớn là campaign của ad account chưa track

- **Bước:** 3, 7.
- **Thực tế (17:16):** 226 cảnh báo open, tất cả `reason = campaign_unknown`, không ID nào có trong `campaigns`:
  | token | ID Meta 18 số `1202…` | số 16 chữ số | số 11 chữ số | chữ (keyword) | `unknown` |
  |---|---|---|---|---|---|
  | `27om3ac3widc` | 139 | 14 | 1 | 6 | 1 |
  | `xzzwa3h837r4` | 47 | 6 | 3 | 8 | 1 |

  Truy vấn phân loại:
  ```sql
  with o as (select ref->>'adjust_app_token' tok, ref->>'campaign_external_id' ext from data_health_alerts
             where kind='orphan_campaign' and status='open')
  select tok, case when ext ~ '^1202[0-9]{14}$' then 'meta_18digit' when ext ~ '^[0-9]+$' then 'num'||length(ext)
                   when ext='unknown' then 'unknown' else 'other' end, count(*) from o group by 1,2;
  ```
- **Giải thích:** 186/226 là ID campaign Meta, rất có thể thuộc 16 ad account Meta khác cùng quảng bá 2 app này nhưng
  chưa bật tracking. Số 16 và 11 chữ số là mạng khác (chưa kết nối). "Chữ" là keyword hoặc tên campaign của mạng
  search, ví dụ `drama story app`, `dramas gratis en español`. `unknown` là organic. Dòng không khớp **không được
  lưu** (`Backend/crates/data-core/src/writer/mmp.rs:4-6`), nên installs và revenue của các nguồn này không có trong
  tổng theo App. Brief đã biết hành vi này; điểm mới là quy mô (226 cảnh báo sau 1 lượt, 2 app).
- **Hệ quả:** Data Health ngập cảnh báo mà operator không xử lý được từng cái. Không phân biệt được "campaign của ad
  account chưa track" (bật tracking là xử lý xong) với "mạng chưa kết nối" hay "organic". Cảnh báo cũng không mang
  số installs bị bỏ, nên không biết cái nào quan trọng.
- **Mức độ:** nâng cấp (khả năng quan sát); sai số liệu ở cấp App nếu người dùng đọc tổng installs theo App như
  tổng Adjust.
- **Đề xuất:** (a) gom `orphan_campaign` theo (app token, mạng hoặc dạng ID) thay vì một cảnh báo mỗi campaign;
  (b) thêm reason `campaign_untracked_account`: ID dạng Meta và `account-discovery` biết account đó tồn tại, hoặc
  kéo structure tối thiểu để biết campaign thuộc account nào; (c) lưu tổng installs và revenue bị bỏ vào `ref` để
  sắp xếp; (d) cân nhắc lưu dòng không khớp vào một bucket "unattributed" theo App, để tổng App khớp Adjust.

### F8. Evaluation lần đầu: 89/89 campaign `learning`, không campaign nào có score

- **Bước:** 5.
- **Thực tế (23:03):**
  | level | n | g1 days | g2 spend | g3 installs | g4 trust | g5 stability | có score |
  |---|---|---|---|---|---|---|---|
  | campaign | 89 | 35 | 17 | 20 | 66 | 0 | 0 |
  | creative | 384 | 126 | 23 | 104 | 384 | 12 | 82 |

  Campaign: mọi `component_scores` (`acq`, `conv`, `rev`, `ret`, `stab`) đều null, `score` null. Các campaign qua đủ
  g1-g3 đều trượt g4, dù cột `data_trust` = 100. Creative: 384/384 `platform_only` (do `creative_id` NULL trong
  cohort, đã biết), 4 `candidate`, 15 `underperform`, 365 `learning`.
- **Đã khoanh vùng:**
  - g5 không thể qua vì `good_time_ratio` tính tỉ lệ ngày có score ≥ `good_score` trên `past_scores` cộng hôm nay
    (`Backend/crates/data-core/src/eval/job/evaluate.rs:109-118`); score hôm nay null, nên tỉ lệ là 0.
  - g4 trượt do `has_pending`: một trong `roas`, `cpi`, `ipm`, `retention`, `stability` là Pending
    (`Backend/crates/data-core/src/eval/job/measure.rs:252-266`). Đã loại trừ hai nguyên nhân. (1) Thiếu dòng
    cohort: 0/281 ngày campaign có spend (18/11..11/12) mà thiếu dòng `fact_cohort_daily`. (2) Retention: mọi key
    `retention` đều null, nên `retention` = None chứ không phải Pending.
  - Đã kiểm và bác bỏ: `counted_rev` NULL. Trong cửa sổ 28/11..11/12, 0/396 dòng của `com.ts.movies.xdrama` và 0/92
    dòng của `com.watch.short.dramas` có counted revenue d7 NULL. Không dòng nào thiếu `ad_rev`, `iap_rev`,
    `sub_rev` d7, thiếu share hay thiếu `attributed_installs`.
- **Nguyên nhân gốc (đã xác nhận): race giữa batch-complete và writer của data-core.** Cửa sổ evaluation là 14 ngày
  install kết thúc ở `eval_date - 7` = 28/11..11/12 (`window.rs:6`, `DEFAULT_WINDOW_DAYS = 14`). Evaluation bắt đầu
  lúc 23:00:29.216, cùng giây batch `adjust-cohort-batch-2026-12-18` báo `published`. Lúc đó cohort của 28/11..10/12
  **chưa được ghi**: 456/488 dòng của cửa sổ có `observed_at` sau thời điểm evaluation (dòng đầu 23:00:41, dòng cuối
  23:10:14); chỉ 11/12 (từ `mmp-hot` lúc 17:10) có sẵn.
  ```sql
  with e as (select min(created_at) t from evaluations)
  select count(*), count(*) filter (where f.observed_at > e.t) written_after_eval
  from fact_cohort_daily f, e where f.install_date between '2026-11-28' and '2026-12-11' group by e.t;
  -- 488 | 456
  ```
  Với campaign, mỗi ngày có spend mà chưa có dòng cohort bị đọc thành `PENDING_COHORT` (`measure.rs:98-118`), nên
  ROAS, CPI, IPM và stability thành Pending, `has_pending` làm g4 trượt, score null, và g5 trượt theo. Creative
  platform-only không đọc cohort nên không bị ảnh hưởng.
- **Vì sao race xảy ra:** job batch là parent của các pull trong FlowProducer
  (`Backend/apps/workers/src/pullers/adjust/start.ts:50-80`, `batch-complete.ts`). Nó hoàn tất khi các pull đã
  **publish lên `ingest.raw`**, không phải khi data-core đã ghi xong các message đó. Ở đây có 1.292 message trong
  stream, writer cần khoảng 10 phút. Lỗi này không riêng lần chạy tay: cron 02:00 hằng ngày có cùng thứ tự, và càng
  nhiều App thì độ trễ của writer càng lớn.
- **Phụ:** `component_scores.trust` = "50" ở mọi bản ghi, trong khi cột `data_trust` = 100. Cần xem hai con số này có
  cùng nghĩa không.
- **Hệ quả:** sau lượt evaluation đầu, màn hình campaign không có label hay score nào; chỉ creative (platform-only)
  có xếp hạng.
- **Mức độ:** chặn bước 5 ở cấp campaign. Evaluation hằng ngày có thể chạy trên dữ liệu cohort chưa ghi xong; label
  sai được ghi vào `label_history`.
- **Đề xuất:** để data-core phát trigger evaluation sau khi writer đã ghi đủ batch, thay vì workers phát khi publish
  xong. Hai cách: (a) mỗi pull của batch mang `batch_id` và số message; writer đếm và khi đủ thì phát
  `cohort.batch.written`, evaluation lắng nghe sự kiện đó; (b) listener evaluation, khi nhận `cohort.batch.completed`,
  chờ tới khi watermark `adjust/cohort` của các App và ngày trong batch có `last_synced_at` ≥ `occurred_at` của
  batch (có timeout và mở cảnh báo Data Health nếu quá hạn). Thêm một integration test: batch xong trước khi writer
  ghi thì evaluation không được chạy trên cửa sổ thiếu. Phụ: ghi lý do Pending (metric nào, ngày nào) vào
  `gates`/`decision` để lần sau không phải đoán. Để sửa dữ liệu `eval_date` 18/12: chạy lại `cohort-maturity`
  (evaluation upsert theo ngày).

### F4 bổ sung (23:03): hold không tự nhả sau tick stabilize

3 `anomaly_hold` vẫn mở và watermark của chúng vẫn `last_synced_at` = 16:26, dù tick `delivery-stabilize` 19:55 lẽ
ra đã kéo lại T-8..T-30 (trong đó có 21-23/11). Giả thuyết chưa kiểm: workers bỏ qua publish khi payload trùng digest
`ingest:sha:*`, nên data-core không bao giờ thấy "lần đọc sau giống hệt", và cơ chế nhả hold (`is_consistent`) không
có dịp chạy. Nếu đúng, hold chỉ có thể nhả bằng tay. Cần kiểm: returnvalue của job stabilize cho các ngày đó
(`status` published hay unchanged).

### Nit. `ad_sets` không có writer

Không có mã nào trong `Backend/crates/data-core/src`, `Backend/apps/workers/src` hay `Backend/apps/api/src` ghi vào
bảng `ad_sets`. Sau structure-sync, bảng vẫn 0 dòng dù payload structure có adsets (`counts.adsets`). Hoặc bỏ bảng,
hoặc ghi chú rằng nó chưa dùng.

### Nit. Hai job structure cho cùng account trong 2 phút

`structure-sync` job 10 (16:55:10-16:55:50) và job 12 (tạo 16:56:55) cùng kéo `act_1621579432780647` ngày
18/12, mỗi lần 844 dòng. Tick chỉ báo `jobs: 2`, `gap-recovery` báo không có gap. Chưa xác định được nguồn của job
12 (có thể là thay đổi đang làm dở ở session song song, nhưng tiến trình chạy là bản build 15:55). Tốn một lượt gọi
Graph API, không sai số liệu.

### Nit. Chú thích trong `tiers.ts` nói sai về mốc tick

`Backend/apps/workers/src/scheduler/tiers.ts:10-11` nói BullMQ bắt đầu một repeat `every` trên bội số của interval.
Thực tế, các tick dùng mốc lúc workers khởi động (15:55:10, rồi :10/:25/:40/:55). Kết quả vẫn đúng: với interval
15 phút luôn có đúng một tick rơi vào phút 0-14 của giờ, nên country vẫn chạy mỗi giờ một lần. Chỉ chú thích sai.

## Tóm tắt (17:30)

Account bật lúc 16:23, 2 account Meta (1 account thứ ba báo lỗi trên UI, chưa rõ lỗi gì).

**Đúng**

- Hot T-0..T-7 và stabilize T-0..T-30 vào ngay lượt tick đầu (16:25): 0 job lỗi, 0 message dead, lag stream 0.
- Backfill tự lên kế hoạch (19/09..17/11, delivery + delivery_country) và tiến 10 ngày mỗi account mỗi 30 phút; đến
  17:16 đã xong 2 lượt delivery (29/10..17/11).
- `structure-sync` tạo App từ promoted app, gắn lại `app_id` cho toàn bộ fact đã ghi trước đó và phát
  `mapping.changed`; sweep đóng hết `unmapped_campaign`.
- Adjust tự khớp token (`adjust_app_map` source `auto`) ngay lượt `mmp-hot` đầu có App; cohort, country và ad revenue
  T-0..T-7 vào đủ, cohort gắn campaign 100%.
- Rollup: `agg_campaign_daily`, `agg_app_hourly_spend`, `agg_creative_daily` đều có dữ liệu, `rollup_watermarks` theo
  kịp fact trong vài phút.
- Creative Identity: 765 media thành 406 creative (359 gộp theo phash), 0 lỗi.
- Country hot chạy đúng một lần mỗi giờ.

**Sai số liệu**

- F4: anomaly hold chặn ghi 3 giờ lịch sử (giờ 7 của 21-23/11, account Hybrid-1_Drama) ngay lần nạp đầu.
- F7: installs và revenue Adjust của campaign không khớp bị bỏ khỏi tổng App (đúng thiết kế, nhưng quy mô lớn: 226
  campaign).
- Đã biết, vẫn còn: `fact_cohort_daily.creative_id` NULL 332/332, nên ROAS theo Creative/Attribute còn pending.

**Chậm hoặc cần nâng cấp**

- F2: bật tracking không khởi động gì ngay; session song song đã thêm `tracked-listener` (đang chạy từ 16:54), nhưng
  job `plan` của backfill vẫn không ai gọi.
- F5: chuỗi trễ account mới: fact 3 phút, App 32 phút, hết cảnh báo sai 47 phút, Adjust 47 phút, creatives 66 phút
  (creative-identity 30 phút một lần, lượt 16:55 chạy trước structure).
- F6: evaluation chỉ chạy sau `cohort-maturity` 02:00, nên account mới không có label trước sáng hôm sau.
- F1: AI attributes và enrichment tắt do thiếu key hoặc cờ, nhưng lịch lặp vẫn ghi và không có chỗ nào báo bước đang
  tắt.
- F7: Data Health cần gom và phân loại `orphan_campaign`.
- F3: thay đổi tracking không có dòng audit; cần log API để kết luận.
- Nit: `ad_sets` không có writer; job structure trùng; chú thích `tiers.ts` sai về mốc tick.

## Cập nhật 23:05

- Bước 5 đã chạy sau khi kích hoạt `cohort-maturity` thủ công: pipeline Adjust, batch và evaluation thông suốt, nhưng
  kết quả cấp campaign rỗng (F8).
- Backfill hoàn tất: delivery 19:25, country 22:25.
- F4 nặng hơn dự kiến: hold không tự nhả sau stabilize.

## Chưa quan sát được

- Nguyên nhân gốc F8 đã xác nhận (race batch-complete/writer); chưa kiểm lại evaluation sau khi dữ liệu đã ghi đủ.
- Giả thuyết digest ở F4: để session riêng.
- Bước 6 (AI attributes): tắt do `host-dev.env` không có key LLM.
- Account thứ ba bị lỗi khi bật: chưa có thông báo lỗi.
- Log của api, workers và data-core nằm ở terminal của người dùng, session này không đọc được.
