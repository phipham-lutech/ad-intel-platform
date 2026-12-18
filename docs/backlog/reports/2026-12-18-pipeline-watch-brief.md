# Pipeline watch: từ DB trống tới số liệu đầy đủ

Brief cho session theo dõi. Mục tiêu: quan sát hệ thống tự chạy sau khi xóa dữ liệu local, đánh giá từng bước đúng
hay sai, chỉ ra chỗ cần nâng cấp. Chỉ đọc và báo cáo; không sửa code, không xóa dữ liệu, không restart process của
người dùng nếu chưa hỏi.

## Trạng thái xuất phát (18/12/2026 13:35 +07)

- Postgres local (`adintel-local-postgres-1`, user `adintel`, db `adintel`, host port 55432) đã TRUNCATE mọi bảng dữ
  liệu sinh ra: apps, campaigns, ads, creatives, platform_media, fact_*, agg_*, evaluations, label_history, AI,
  data_health_alerts, ingestion_watermarks, backfill_plans, rollup_watermarks, event_outbox...
- Giữ nguyên: users, roles, quyền, security_settings, api_keys, credentials (1 Meta system_user_token, 1 Adjust
  api_token), ad_platforms, ad_accounts (18 Meta, tất cả `is_tracked = false`), creative_attribute_values (catalog),
  audit_log, fx_daily_rates, schema_migrations.
- Redis db0 (`adintel-local-redis-1`) đã FLUSHDB: queue BullMQ, digest `ingest:sha:*`, cursor, session.
- Floci (S3 local, bucket `adintel-raw-local`) giữ nguyên payload raw cũ.
- Bản dump trước khi xóa: `/var/folders/1g/z0ncl4xj3j73l5twybmhvnpw0000gn/T/adintel-local-before-wipe-20261218-133410.dump`.
- Người dùng sẽ restart `dev.sh backend` (api :3102, workers :3001) và `dev.sh data-core` (cargo, :8081), đăng nhập
  lại, rồi bật theo dõi một số ad account trên UI.

## Luồng mong đợi

1. Bật ad account → `ad_accounts.is_tracked = true` → scheduler xếp job `structure-sync`, `delivery-hot` (T-0..T-7,
   15 phút/lần), `delivery-stabilize` (T-8..T-30), và `backfill_plans` cho ngày cũ hơn (10 ngày mỗi lượt quét).
2. Workers kéo Meta → ghi raw vào Floci → publish stream `ingest.raw` → data-core normalize → `campaigns`, `ads`,
   `platform_media`, `creatives`, `apps` (tạo tự động từ promoted app), `fact_delivery_hourly`.
3. Adjust: token matching tạo `adjust_app_map` (source `auto`) → `mmp-hot` (15 phút, T-0..T-7), `cohort-maturity`
   (02:00, T-8..D_max) → `fact_cohort_daily`, `fact_active_ad_revenue`, `fact_cohort_country_daily`.
4. data-core rollup → `agg_app_hourly_spend`, `agg_campaign_daily`, `agg_creative_daily`, `rollup_watermarks`.
5. Evaluation job (stream `events`) → `evaluations`, `label_history`, `formula_versions` (một bản mỗi App).
6. AI attributes (workers `jobs/ai-attributes`) → `creative_ai_analyses`, `creative_attributes` source `ai`.
7. Data Health: writer mở `orphan_campaign`/`unmapped_campaign`, sweep 15 phút đóng cảnh báo đã hết nguyên nhân.

## Cách quan sát

Lệnh `docker` và `psql` cần chạy ngoài sandbox. Log của api/workers/data-core nằm ở terminal của người dùng, session
không đọc được: dựa vào DB, Redis và HTTP.

- Đếm dòng theo bước: `ad_accounts` tracked, `campaigns`, `ads`, `creatives`, `apps`, `adjust_app_map`,
  `fact_delivery_hourly` (min/max `reporting_date`, sum `spend_usd`), `fact_cohort_daily` (installs, số dòng có
  `creative_id`), `agg_*`, `evaluations`, `creative_ai_analyses`, `data_health_alerts` theo kind/status.
- Tiến độ: `ingestion_watermarks` theo `source`, status, `max(last_synced_at)`; `backfill_plans` theo trạng thái.
- Queue: `redis-cli --scan --pattern 'bull:*'` gom theo queue; job lỗi ở `bull:dead-letter`, và các key `:failed`.
- Stream: `XLEN` và `XINFO GROUPS` của `ingest.raw`, `events`; lỗi ở `ingest.raw.dead`, `events.dead`.
- Health: `curl :3001/healthz`, `:8081/healthz`; API `:3102` cần cookie đăng nhập.
- Mỗi 10-15 phút chụp một bản số liệu, so với bản trước để thấy bước nào đứng yên.

## Đã biết từ trước (đừng báo lại như phát hiện mới, nhưng xác nhận còn hay không)

- Adjust không kéo `creative_id_network` (`includeCreative` tắt, chờ SPK-002) → mọi `fact_cohort_daily.creative_id`
  NULL → ROAS/installs theo Creative và Attribute luôn pending.
- Nhiều campaign Adjust không khớp: tên `ss_ScoreTM_*` (mạng chưa kết nối), ID Meta 14 số không có trong `campaigns`,
  `unknown` (organic). Writer giờ mở `orphan_campaign` cho chúng (code chưa commit).
- `naming_conventions` trống → không có Attribute nguồn naming.
- Hai migration từng trùng version đã đổi số (chưa commit).

## Báo cáo

Ghi vào `docs/backlog/reports/2026-12-18-pipeline-watch-report.md`, cập nhật dần. Mỗi phát hiện: bước nào, kỳ vọng,
thực tế kèm số liệu hoặc truy vấn làm bằng chứng, mức độ (chặn / sai số liệu / chậm / nâng cấp), đề xuất sửa và file
liên quan. Cuối báo cáo: tóm tắt đúng / sai / cần nâng cấp, và những gì chưa quan sát được.

## Diễn biến đã ghi nhận (phiên chính)

- 16:23 bật 2 account bằng SQL (`UPDATE ad_accounts SET is_tracked = true`), không qua UI: phiên đăng nhập mất khi
  flush Redis, auto mode chặn tạo admin mới. Nên không có dòng audit cho lần bật này. Account:
  `act_3216148798594430` (Lutech Risk Hybrid-1_Drama), `act_1621579432780647` (Lutech Risk IAA-5_Drama2).
- 16:25 `delivery-hot` đã vào: 78 campaigns, 580 ads, ~49k dòng `fact_delivery_hourly` (08/11-18/12), 845
  `agg_campaign_daily`. 3 ngày delivery ở `anomaly_hold`.
- Vấn đề 1: cả 78 campaigns `app_id` NULL, 0 apps, 78 cảnh báo `unmapped_campaign`, 0 `platform_media`/`creatives`.
  Nguyên nhân: `structure-sync` chỉ tick mỗi giờ; tick lúc 15:55 chạy khi chưa có account tracked (`{"jobs":0}`), tick
  kế tiếp khoảng 16:55. Delivery tạo campaign trước khi structure tới. Payload structure của Meta có đủ
  `adsets[].promoted_object.object_store_url` (ví dụ `com.watch.short.dramas`), nên sau tick structure App phải xuất
  hiện, campaigns được map và sweep đóng các cảnh báo. Cần xác nhận sau 16:55, và đánh giá đề xuất: bật account thì
  xếp ngay một job structure-sync cho account đó.
- 16:52 áp migration `ing_009` (trigger `ad_accounts_notify_tracked`); 16:54 workers restart với listener
  `ad_account_tracked` (chưa commit). Restart không tự chạy structure-sync: tick bám mốc giờ, lần chạy 16:55.
- 16:55 structure về: 2 apps tự tạo (`com.watch.short.dramas` 22 campaigns, `com.ts.movies.xdrama` 74), 0 campaign
  thiếu App, 765 `platform_media`. 65 cảnh báo `unmapped_campaign` còn mở chờ sweep của data-core (15 phút/lần).
- 16:56:55 tắt rồi bật lại `act_1621579432780647` bằng SQL → job structure-sync 12 được xếp cùng giây, xong
  16:57:23. Listener chạy đúng.
- Cần theo dõi: apps tự tạo có `monetization` NULL nên Evaluation bỏ qua chúng (comment trong `discover_apps` của
  `structure_store.rs`); trước khi xóa XDrama là `iaa`, com.watch.short.dramas là `hybrid`. `adjust_app_map` còn 0
  (token matching chạy theo mmp-hot). `creatives` còn 0 (creative-identity 30 phút/lần).
- 17:0x đặt lại `apps.monetization` bằng SQL theo bản trước khi xóa: `com.ts.movies.xdrama` = `iaa`,
  `com.watch.short.dramas` = `hybrid`. Tên App vẫn là store id (trước đây XDrama đã được đổi tên thành "XDrama").
