# Runbook vận hành AdIntel: Development và Production

Tài liệu cho người phát triển và người vận hành. Phần Development dùng trên máy dev, không đụng tới VPS; phần Production
áp dụng cho VPS, và mọi thao tác trên production cần chủ dự án duyệt trước khi chạy. Thuật ngữ theo
[GLOSSARY.md](../../GLOSSARY.md); quyết định lưu trữ ở [ADR 0007](../../docs/adr/0007-raw-payloads-on-cloudflare-r2.md).
Mọi lệnh `scripts/...` chạy trong thư mục `Backend/deploy`.

**Development**

- [Chọn cách chạy](#development--chọn-cách-chạy)
- [Chạy backend và web trên máy](#development--chạy-backend-và-web-trên-máy)
- [Toàn bộ stack trên Docker local](#development--toàn-bộ-stack-trên-docker-local)
- [Diễn tập quy trình production](#development--diễn-tập-quy-trình-production-không-cần-vps)

**Production**

- [Tổng quan](#production--tổng-quan) · [Cài mới](#production--cài-mới-trên-vps-trống) ·
  [Triển khai bản mới](#production--triển-khai-bản-mới) · [Rollback](#production--rollback) ·
  [Backup](#production--backup) · [Restore](#production--restore) ·
  [Vận hành thường ngày](#production--vận-hành-thường-ngày) ·
  [Chấp nhận trên VPS thật](#production--chấp-nhận-trên-vps-thật-chưa-thực-hiện)

## Development — Chọn cách chạy

Cả hai cách dùng chung project Compose `adintel-local`, nên dùng chung volume Postgres và Redis: tài khoản và dữ
liệu tạo ở cách này vẫn còn khi chuyển sang cách kia.

| Cách                              | Dùng khi                                   | Địa chỉ          |
| --------------------------------- | ------------------------------------------ | ---------------- |
| `dev.sh`: backend và web trên máy | Sửa code hằng ngày, không phải build image | `localhost:5173` |
| `local.sh`: toàn bộ trên Docker   | Thử đúng image production, demo, test e2e  | `localhost:8080` |

Không chạy hai cách cùng lúc: hai bộ `workers` sẽ cùng lấy job từ một hàng đợi. `dev.sh infra` tự dừng container
`workers`, còn `local.sh up` bật nó lên lại.

## Development — Chạy backend và web trên máy

Postgres, Redis, `migrate` và `data-core` chạy trong Docker của `compose.local.yml`; `api`, `workers` và web
chạy thẳng trên máy bằng Node. File `compose.dev.yml` chỉ mở thêm cổng `127.0.0.1:8081`
(data-core) cho các process trên máy; `compose.local.yml` không đổi. Yêu cầu Node 26, pnpm 10.34.5 và `pnpm install` đã
chạy ở `Backend` và `Frontend`. Job `video-facts` cần `ffmpeg` trong `PATH` của máy (`brew install ffmpeg`): nó đọc
video Meta, tạo bản 480p rồi xoá ngay; không có `ffmpeg` thì tick báo `stopped: "no_ffmpeg"` và không làm gì. Image
`workers` đã cài sẵn `ffmpeg`. Các file tạm nằm ở `$TMPDIR/adintel-video-facts` (tiền tố `adintel-vf-`); mỗi tick xoá
file quá 1 giờ do worker bị kill giữa chừng để lại.

### Thứ tự chạy

Lần đầu, và mỗi khi bật lại máy, chỉ cần ba lệnh `infra`, `backend`, `web` theo thứ tự dưới đây. `data-core`, `migrate`
và `status` không thuộc thứ tự này: chỉ chạy khi cần (xem mục Khi code thay đổi). Mỗi bước một terminal:

1. `bash scripts/dev.sh infra`: dựng hạ tầng, chờ healthy, rồi dừng container `api`, `workers`, `web`, `edge`. Lệnh chạy
   xong thì thoát; chạy lại bao nhiêu lần cũng được.
2. `bash scripts/dev.sh backend`: build `packages/*`, `api`, `workers` (khoảng 4 giây) rồi chạy `api` ở cổng 3102 và
   `workers` ở cổng 3001. Để terminal này mở. Ctrl+C dừng cả hai và chỉ trả terminal khi cả hai đã thoát hẳn: `workers`
   ngừng nhận job mới và chờ job đang chạy tối đa `SHUTDOWN_GRACE_SECONDS` giây (mặc định 20); quá hạn thì đóng cưỡng
   bức, job dở dang được BullMQ giao lại cho worker kế tiếp (khóa pull tự hết hạn sau tối đa 120 giây). Ctrl+C lần hai,
   hoặc sau `LOCAL_STOP_TIMEOUT` giây (mặc định 60), sẽ kill luôn. Nếu còn `api` hoặc `workers` của lần chạy trước (mở
   terminal khác, hoặc terminal cũ bị đóng giữa chừng), lệnh từ chối chạy và in PID để chờ hoặc `kill`: hai bộ
   `workers` cùng lấy job từ một hàng đợi, và bộ cũ vẫn chạy code cũ.
3. `bash scripts/dev.sh web`: Vite ở `http://localhost:5173`, tắt MSW mock (`VITE_USE_MOCKS=false`). Vite proxy
   `/api/v1` tới `127.0.0.1:3102` và `/api/export` tới `127.0.0.1:8081`, cùng cách định tuyến với Caddy, nên cookie
   phiên chạy như production.
4. Mở `http://localhost:5173` và đăng nhập. Cookie không phân biệt cổng và phiên nằm trong Redis dùng chung, nên đã
   đăng nhập ở `:8080` thì `:5173` cũng đang đăng nhập (phiên hết hạn sau 12 giờ không dùng).

Chưa có tài khoản nào thì tạo admin bằng `local.sh admin` (mục Toàn bộ stack trên Docker local); lệnh chạy được cả khi
container `api` đang dừng.

### Khi code thay đổi

Chỉ web tự nạp lại khi lưu file. Backend không theo dõi file: dừng rồi chạy lại khi muốn áp code mới.

| Thay đổi                                         | Việc cần làm                                            |
| ------------------------------------------------ | ------------------------------------------------------- |
| `Frontend/src/**`                                | Không cần làm gì, trình duyệt tự cập nhật               |
| `Frontend/vite.config.ts`                        | Không cần làm gì, Vite tự khởi động lại                 |
| `Backend/apps/api`, `apps/workers`, `packages/*` | Ctrl+C ở terminal backend, chạy lại `dev.sh backend`    |
| `Backend/.env`                                   | Chạy lại `dev.sh backend`                               |
| Migration mới trong `Backend/db/migrations`      | `dev.sh migrate`, rồi chạy lại `dev.sh backend`         |
| Contract hoặc OpenAPI                            | Chạy lệnh sinh code (dưới bảng), rồi chạy lại backend   |
| Thêm hoặc đổi package npm                        | `pnpm install`, rồi chạy lại terminal backend hoặc web  |
| Code Rust ở `crates/data-core`                   | `dev.sh data-core` ở terminal riêng; Ctrl+C và chạy lại |

Lệnh sinh code: `pnpm openapi:gen` và `pnpm contracts:gen` trong `Backend`, `pnpm api:gen` trong `Frontend`.

`dev.sh data-core` dừng container `data-core` rồi chạy crate bằng `cargo run` với cùng cổng 8081; lần biên dịch đầu
mất vài phút. Cần Rust toolchain (`brew install rustup && rustup default stable`). Rustup của Homebrew không đưa `cargo`
vào PATH; script tự tìm ở `/opt/homebrew/opt/rustup/bin` và `~/.cargo/bin`, không thấy thì báo lỗi và giữ nguyên
container. Khi lệnh kết thúc (Ctrl+C, lỗi biên dịch hay crash), script tự bật lại container `data-core`.

Sửa `agg_creative_daily` đã lệch (Creative được gắn vào Platform Media sau khi fact đã rollup): chạy một lần, an toàn
chạy lại, chỉ ghi bảng `agg_creative_daily` và dùng chung khóa với rollup đang chạy.

```bash
bash scripts/dev.sh migrate      # tạo hàng đợi rollup_creative_relinks và trigger, để link đổi về sau tự rollup lại
cd .. && DATABASE_URL=postgresql://adintel:adintel_local@127.0.0.1:55432/adintel \
  cargo run -p data-core -- rebuild-creative-rollup        # toàn bộ lịch sử
# hoặc một khoảng ngày: ... rebuild-creative-rollup --from=2026-11-01 --to=2026-12-16
```

Lệnh in số dòng đã ghi và đã xóa; chạy lần hai phải in `0 rows written, 0 removed`.

Chạy Evaluation một lần, không cần chờ event `cohort.batch.completed`. App có monetization mà chưa có Formula Version
active tự nhận một version mặc định (ADR 0013). Ngày mặc định là hôm nay theo giờ báo cáo; danh sách Campaign chỉ đọc
Evaluation có ngày không muộn hơn cuối khoảng ngày (hôm qua), nên chạy cho hôm qua để thấy ngay trên giao diện.

```bash
cd .. && DATABASE_URL=postgresql://adintel:adintel_local@127.0.0.1:55432/adintel \
  cargo run -p data-core -- evaluate --date=2026-12-16      # thêm --app=<uuid> để giới hạn một App
```

### Lệnh và cấu hình

| Lệnh               | Việc                                                                  |
| ------------------ | --------------------------------------------------------------------- |
| `dev.sh infra`     | Dựng Postgres, Redis, `migrate`, `data-core`; dừng container ứng dụng |
| `dev.sh backend`   | Build rồi chạy `api` (:3102) và `workers` (:3001)                     |
| `dev.sh web`       | Vite (:5173) gọi API thật                                             |
| `dev.sh data-core` | Chạy `data-core` bằng cargo thay cho container                        |
| `dev.sh migrate`   | Build lại image `migrate` với migration mới rồi áp                    |
| `dev.sh status`    | Trạng thái các container                                              |

Biến môi trường của mọi process (api, workers, data-core, compose) đều nằm ở một file duy nhất:
`Backend/.env`. Không còn `host-dev.env` hay `host-dev.env.local`. R2 là bucket thật trên Cloudflare, lấy từ
`R2_*` trong `Backend/.env`; bucket phải được tạo sẵn. `LOCAL_DRY_RUN=1` in lệnh thay vì chạy.

Quay lại toàn bộ stack Docker: Ctrl+C ở terminal backend và web, rồi `bash scripts/local.sh up`. Lệnh này build lại
image từ code hiện tại; data-core được tạo lại không mở cổng ra máy, dữ liệu trong volume giữ nguyên.

## Development — Toàn bộ stack trên Docker local

`deploy/compose.local.yml` dựng đúng các image production (cùng Dockerfile) trên máy dev, không cần tên miền. Bắt buộc
có `Backend/.env` với các biến `R2_*` (bucket R2 thật, tạo sẵn); các biến khác đều có giá trị mặc định. Khác production
ở các điểm: Caddy phục vụ HTTP thuần ở `127.0.0.1`, cookie không gắn cờ `Secure`, không có service `backup`, Redis không
đặt mật khẩu, và mọi khóa mã hóa có giá trị mặc định chỉ dùng cho local. Project Compose là `adintel-local`, nên không
đụng tới `Backend/docker-compose.yml` (project `adintel-dev`, chỉ Postgres và Redis cho `pnpm dev`) hay stack diễn tập.

```bash
cd Backend/deploy
bash scripts/local.sh up                                    # build và dựng, chờ mọi service healthy (lần đầu ~3-5 phút)
ADMIN_PASSWORD='mat-khau-12-ky-tu' bash scripts/local.sh admin admin@lutech.vn "Local Admin"
open http://localhost:8080                                  # đăng nhập bằng tài khoản vừa tạo
```

| Lệnh                     | Việc                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| `local.sh up`            | Build image `adintel-local/*`, chạy migration, dựng stack, chờ healthy |
| `local.sh ps` / `logs`   | Trạng thái; log (`local.sh logs -f api`)                               |
| `local.sh down`          | Dừng stack, giữ dữ liệu                                                |
| `local.sh reset`         | Dừng và xóa volume (Postgres, Redis)                                   |
| `local.sh config`        | In cấu hình Compose đã nội suy                                         |
| `local.sh admin EMAIL N` | Tạo admin                                                              |

Cổng trên máy host (đều chỉ bind `127.0.0.1`): web và API `8080` (`LOCAL_HTTP_PORT`), Postgres `55432`
(`LOCAL_POSTGRES_PORT`, user và database `adintel`, mật khẩu `adintel_local`), Redis `56379` (`LOCAL_REDIS_PORT`). Muốn
đổi giá trị nào, sửa `Backend/.env` (đã gitignore, mẫu là `Backend/.env.example`), ví dụ `GEMINI_API_KEY=...` để bật AI
Insight; `ENV_FILE=đường/dẫn` để dùng file khác. `LOCAL_DRY_RUN=1` in lệnh Docker thay vì chạy.

## Production — Tổng quan

Một VPS chạy toàn bộ stack bằng `deploy/compose.prod.yml`. Chỉ Caddy mở cổng ra ngoài (80, 443), mọi service khác nằm
trong mạng Docker.

| Service     | Image                 | Vai trò                                                             |
| ----------- | --------------------- | ------------------------------------------------------------------- |
| `caddy`     | `caddy:2.11.9-alpine` | TLS (Let's Encrypt), định tuyến theo đường dẫn, chặn `/internal/*`  |
| `web`       | `adintel/web`         | Frontend tĩnh (Vite build) phục vụ bằng Caddy nội bộ, cổng 8080     |
| `api`       | `adintel/api`         | NestJS, `/api/v1/*` và `/healthz`, cổng 3000                        |
| `workers`   | `adintel/workers`     | NestJS + BullMQ, `/healthz` ở cổng 3001 (chỉ trong mạng Docker)     |
| `data-core` | `adintel/data-core`   | Rust, `/api/export/*` ra ngoài, `/internal/*` chỉ trong mạng Docker |
| `migrate`   | `adintel/migrate`     | dbmate `up`, chạy một lần trước khi các service ứng dụng khởi động  |
| `postgres`  | `postgres:17.12`      | Dữ liệu chính, volume `postgres-data`                               |
| `redis`     | `redis:7.4.7`         | Session, cache, BullMQ, Redis Stream; AOF bật, volume `redis-data`  |
| `backup`    | `adintel/backup`      | `pg_dump` hằng ngày 03:30 (giờ Việt Nam) lên R2, công cụ restore    |

Định tuyến ở Caddy: `/api/export/*` tới `data-core:8081`; `/api/v1/*` và `/healthz` tới `api:3000`; `/internal/*` trả
404; mọi đường dẫn còn lại tới `web:8080` (SPA, deep link rơi về `index.html`).

Raw Payload nằm ở bucket R2 `R2_BUCKET_RAW` (hết hạn sau 60 ngày); bản sao lưu Postgres nằm ở bucket riêng
`R2_BUCKET_BACKUP`. Hai bucket dùng hai API token khác nhau: token ứng dụng chỉ có quyền trên bucket raw, token backup
chỉ có quyền trên bucket backup, nên một ứng dụng bị chiếm không xóa được bản sao lưu.

## Production — Cài mới trên VPS trống

Điều kiện: một VPS Linux x86_64 hoặc arm64 (chọn nhà cung cấp là việc của chủ dự án), tối thiểu 4 vCPU, 8 GB RAM, 80 GB
đĩa; một tên miền trỏ bản ghi A/AAAA về IP của VPS; tài khoản Cloudflare có R2.

1. **Chuẩn bị máy.** Cài Docker Engine 27 trở lên cùng plugin Compose v2 và `git`, `openssl`. Mở cổng 80/tcp, 443/tcp và
   443/udp ở tường lửa; không mở cổng nào khác (SSH giới hạn theo IP nếu có thể). Tạo user vận hành thuộc nhóm `docker`.
2. **Tạo hai bucket R2** trong Cloudflare: một cho Raw Payload (`R2_BUCKET_RAW`), một cho backup (`R2_BUCKET_BACKUP`).
   Không bật truy cập công khai.
3. **Tạo API token R2.** (a) token ứng dụng: quyền Object Read & Write, phạm vi chỉ bucket raw; (b) token backup: Object
   Read & Write, phạm vi chỉ bucket backup; (c) token quản trị bucket (Admin Read & Write) chỉ dùng một lần ở bước
   lifecycle, không lưu vào file cấu hình. Ghi lại Account ID để dựng
   `R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`.
4. **Lấy mã nguồn.** `git clone <repo> /opt/adintel && cd /opt/adintel && git checkout <tag hoặc commit đã duyệt>`.
5. **Tạo file cấu hình.**
   ```bash
   cd /opt/adintel/Backend
   cp .env.example .env && chmod 600 .env
   cd deploy   # chạy các lệnh deploy.sh bên dưới từ đây
   ```
   Sửa `Backend/.env`: thay mọi giá trị `CHANGE_ME` (sinh mật khẩu bằng `openssl rand -hex 24`;
   `CREDENTIAL_ENCRYPTION_KEY` và `TWO_FACTOR_ENCRYPTION_KEY` mỗi khóa sinh riêng bằng
   `openssl rand -base64 32`), đặt `SITE_ADDRESS` là tên miền
   và `ACME_EMAIL` là email nhận thông báo chứng chỉ. Không commit, không dán vào ticket hay chat. `deploy.sh` từ chối
   chạy nếu file có quyền cho group hoặc người khác đọc.
   **Sao lưu `CREDENTIAL_ENCRYPTION_KEY` và `TWO_FACTOR_ENCRYPTION_KEY` ở nơi an toàn riêng**: mất khóa thứ nhất thì mọi
   credential Ad Platform đã mã hóa không đọc lại được; mất khóa thứ hai thì mọi người dùng đã bật 2FA phải đặt lại 2FA.
   Bản backup Postgres không chứa hai khóa này. Các biến để trống được (LLM key, `METRICS_TOKEN`, `ADS_MANAGEMENT_*`,
   `EXPORT_SECRET_KEY`) nghĩa là tắt tính năng tương ứng; chú thích trong `.env.example` nói rõ từng biến.
6. **Dựng stack.** `bash scripts/deploy.sh up`. Script build image gắn tag là commit hiện tại, bỏ qua backup trước
   deploy (chưa có Postgres), rồi `docker compose up -d --wait`. Thứ tự: Postgres và Redis healthy, `migrate` chạy xong,
   sau đó `api`, `workers`, `data-core`, `web`, `caddy`. Lần đầu build Rust mất vài phút.
7. **Áp lifecycle cho R2** (một lần, và mỗi khi đổi số ngày giữ):
   ```bash
   R2_ADMIN_ACCESS_KEY_ID=<token quản trị> R2_ADMIN_SECRET_ACCESS_KEY=<secret> bash scripts/deploy.sh lifecycle
   ```
   Raw Payload hết hạn sau `RAW_RETENTION_DAYS` (60) ngày; backup hết hạn sau `BACKUP_RETENTION_DAYS` (30) ngày. Lệnh
   idempotent. Nếu Cloudflare từ chối thao tác này bằng API S3, đặt cùng quy tắc trong dashboard: R2, chọn bucket,
   Settings, Object lifecycle rules, "Delete objects" sau 60 ngày với prefix rỗng.
8. **Kiểm tra sau khi dựng.**
   ```bash
   bash scripts/deploy.sh ps                      # mọi dòng ở trạng thái healthy (migrate đã chạy xong nên không hiện)
   curl -fsS https://<tên miền>/healthz           # {"status":"ok"}
   curl -sS -o /dev/null -w '%{http_code}\n' https://<tên miền>/internal/analytics/overview   # 404
   bash scripts/deploy.sh backup                  # in ra khóa đối tượng postgres/daily/...dump
   bash scripts/deploy.sh restore --key <khóa vừa in>   # khôi phục thử vào database tạm, in số bảng và migration
   ```
   Chứng chỉ Let's Encrypt được cấp ở lần truy cập HTTPS đầu tiên; xem `docker compose logs caddy` nếu chưa cấp được
   (DNS chưa trỏ, cổng 80 bị chặn).
9. **Tài khoản quản trị đầu tiên.** Stack mới không có tài khoản nào. Tạo admin đầu tiên (mật khẩu tối thiểu 12 ký tự;
   không truyền `ADMIN_PASSWORD` thì lệnh hỏi mật khẩu trên terminal):
   ```bash
   bash scripts/deploy.sh create-admin admin@<tên miền> "Tên hiển thị"
   ```
   Lệnh chạy CLI `create-admin` trong image `api` hiện tại và in id người dùng vừa tạo; email đã tồn tại thì báo lỗi,
   không ghi đè. Người dùng tiếp theo do admin mời trong màn Cài đặt.

## Production — Triển khai bản mới

```bash
cd /opt/adintel && git fetch && git checkout <tag hoặc commit đã duyệt>
cd Backend/deploy && bash scripts/deploy.sh up
```

`up` làm theo thứ tự: kiểm tra cấu hình (`compose config`), build image với tag mới, **sao lưu trước deploy** lên
`postgres/predeploy/` (nếu Postgres đang chạy), rồi `up -d --wait`. Compose chạy lại `migrate` trước khi thay container
ứng dụng; nếu migration lỗi, `up` dừng với mã khác 0: xem `deploy.sh logs migrate`, rồi rollback. Script ghi tag hiện
tại và tag trước đó vào `~/.local/state/adintel-deploy/` để rollback.

Migration của dbmate chỉ nên là thay đổi tương thích ngược (thêm bảng/cột, không đổi tên hay xóa) để bản cũ còn chạy
được trên schema mới; xem mục Rollback.

## Production — Rollback

Hai tầng, chọn tầng nhẹ nhất đủ dùng.

**1. Chỉ đổi image (không đụng dữ liệu).** Dùng khi bản mới lỗi mà schema vẫn tương thích với bản cũ.

```bash
bash scripts/deploy.sh rollback            # về bản ngay trước đó
bash scripts/deploy.sh rollback <tag>      # hoặc một tag cụ thể (docker images | grep adintel)
```

Lệnh dùng lại image đã build (`--no-build`), chạy `up -d --wait`, rồi ghi tag mới làm bản hiện tại. Image của bản cũ còn
trên máy cho tới khi chạy `docker image prune`; chỉ prune sau khi chắc chắn không cần quay lại. Nếu image đã bị xóa,
checkout lại commit cũ rồi chạy `deploy.sh up`.

**2. Đổi image và khôi phục dữ liệu.** Dùng khi migration của bản mới đã phá schema hoặc dữ liệu.

```bash
bash scripts/deploy.sh rollback <tag>                                   # đưa image về bản cũ
bash scripts/deploy.sh restore --key postgres/predeploy/<tên>.dump --production
```

`--production` dừng `api`, `workers`, `data-core`, đòi `RESTORE_CONFIRM=overwrite-production` (script tự đặt khi bạn
truyền `--production`), rồi khôi phục bản dump vào một database mới `<db>_incoming` trong một transaction
(`pg_restore --single-transaction`). Chỉ khi khôi phục xong mới đổi tên trong một transaction: database đang chạy thành
`<db>_pre_restore`, `<db>_incoming` thành `<db>`. Vì vậy bảng, khóa ngoại và dòng `schema_migrations` mà migration của
bản lỗi đã thêm không chặn được việc khôi phục và cũng không còn sót lại: lần `deploy.sh up` sau chạy lại migration đó
từ đầu. Cuối cùng script khởi động lại stack. Bản `postgres/predeploy/` do `deploy.sh up` tạo ngay trước lần deploy lỗi
nên là điểm quay lại gần nhất. **Dữ liệu ghi sau thời điểm backup sẽ mất**; Raw Payload trên R2 vẫn còn nên ingestion bù
lại được qua Gap detector.

Database cũ được giữ lại dưới tên `<db>_pre_restore` để đối chiếu hoặc lấy lại dữ liệu ghi sau backup. Nó chiếm dung
lượng đĩa bằng database thật; khi không cần nữa thì xóa: `docker compose exec postgres dropdb -U <POSTGRES_USER>
<db>_pre_restore`. Lần restore `--production` tiếp theo cũng thay nó.

**Nếu restore lỗi** (tải bản dump lỗi, sai SHA-256, `pg_restore` dừng giữa chừng, không đổi tên được), database thật
chưa bị đụng tới: `<db>_incoming` bị xóa, `deploy.sh` in `restore failed`, tự chạy lại `up -d` để stack hoạt động tiếp
trên database cũ, rồi thoát với mã khác 0. Đọc log ở trên, sửa nguyên nhân rồi chạy lại lệnh restore. Nếu chính bước
khởi động lại cũng lỗi, script in lệnh `deploy.sh rollback <tag>` cần chạy; sau đó kiểm tra `deploy.sh ps` và
`/healthz`.

Sau rollback, kiểm tra `/healthz`, xem `deploy.sh ps`, và ghi lại sự cố cùng tag lỗi.

## Production — Backup

- Container `backup` chạy `pg_dump --format=custom` lúc `BACKUP_TIME` (mặc định 03:30, giờ Việt Nam), thử lại tối đa 3
  lần cách nhau 5 phút nếu lỗi, kiểm tra bản dump đọc được (`pg_restore --list`), tính SHA-256 và tải lên
  `s3://<R2_BUCKET_BACKUP>/postgres/daily/<db>-<thời điểm UTC>.dump` kèm file `.sha256`, rồi so kích thước đối tượng
  trên R2.
- Healthcheck của `backup` chuyển `unhealthy` nếu lần backup thành công gần nhất quá 26 giờ. Theo dõi bằng
  `docker compose ps` hoặc đặt cảnh báo trên trạng thái container.
- Backup tay: `bash scripts/deploy.sh backup`. Backup trước deploy nằm ở `postgres/predeploy/`.
- Lifecycle R2 xóa bản cũ hơn `BACKUP_RETENTION_DAYS` ngày (prefix `postgres/`). Muốn giữ lâu hơn một bản cụ thể, tải về
  lưu riêng.
- Redis không được backup: dữ liệu trong đó dựng lại được (session, cache, hàng đợi BullMQ có thể bơm lại, Raw Payload
  nằm trên R2), nhưng Redis Stream `ingest.raw` chưa được data-core đọc sẽ mất nếu volume `redis-data` mất.

## Production — Restore

Luôn thử trước ở database tạm, chỉ khôi phục đè khi cần.

```bash
bash scripts/deploy.sh restore                              # bản mới nhất, vào database tạm <db>_restore, rồi xóa
bash scripts/deploy.sh restore --key postgres/daily/<tên>.dump
bash scripts/deploy.sh restore --key <khóa> --production    # đè lên database thật (dừng api, workers, data-core)
```

Không có `--key`, script lấy bản mới nhất theo thời điểm UTC ghi trong tên file (`<db>-<YYYYMMDDTHHMMSSZ>...dump`), xét
cả `postgres/daily/` lẫn `postgres/predeploy/`, và in khóa đã chọn. Cả hai chế độ tải bản dump, kiểm tra SHA-256 (sai
thì dừng), rồi `pg_restore --exit-on-error --single-transaction` vào một database mới (`<db>_restore` hoặc
`<db>_incoming`), nên không bao giờ xóa dần từng đối tượng trên database thật. Chế độ thử in `tables=<n> migrations=<n>
key=<khóa>`; chạy lệnh này định kỳ (mỗi quý) để biết backup còn dùng được.

Dựng lại từ đầu sau khi mất VPS: thực hiện lại các bước ở mục Cài mới (bước 1 đến 6), dừng ở bước `deploy.sh up`, rồi
chạy `deploy.sh restore --key <khóa> --production` và khôi phục `Backend/.env` từ nơi lưu riêng (đặc biệt
`CREDENTIAL_ENCRYPTION_KEY`).

## Production — Vận hành thường ngày

| Việc               | Lệnh                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Trạng thái         | `bash scripts/deploy.sh ps`                                                               |
| Log một service    | `bash scripts/deploy.sh logs -f --tail 200 api`                                           |
| Dừng toàn bộ       | `bash scripts/deploy.sh down` (giữ volume; không thêm `-v`)                               |
| Xoay mật khẩu/khóa | Sửa `Backend/.env` rồi `deploy.sh up`. Đổi `POSTGRES_PASSWORD` cần `ALTER USER` trong DB. |
| Đổi tên miền       | Sửa `SITE_ADDRESS`, trỏ DNS, `deploy.sh up`                                               |
| Thêm admin         | `bash scripts/deploy.sh create-admin EMAIL "Tên hiển thị"`                                |
| Key Cost Export    | `bash scripts/deploy.sh cost-consumer create \| list \| revoke` (xem ngay dưới)           |

Log container xoay vòng 5 file x 10 MB. Không log secret: Caddy xóa `X-Api-Key`, `Authorization`, `Cookie` khỏi access
log.

### Cấp key Cost Export cho team khác

Mỗi team một key riêng, chỉ gọi được từ IP đã khai và chỉ đọc được App đã khai. Cần `EXPORT_SECRET_KEY` trong
`Backend/.env`; key mới dùng được ngay, không cần restart.

```bash
bash scripts/deploy.sh cost-consumer create --name bi-team --ip 203.0.113.10 --store com.lutech.app1,6450000001
bash scripts/deploy.sh cost-consumer list
bash scripts/deploy.sh cost-consumer revoke --name bi-team
```

- `--ip`: IP public của server gọi API, hoặc dải CIDR; nhiều giá trị cách nhau bằng dấu phẩy.
- `--store`: Store ID của App đã có trong hệ thống. Android là package name, iOS là số App Store (không phải bundle ID).
- `create` in `api_key` và `signing_secret` đúng một lần. Gửi cho team qua kênh bảo mật; database chỉ giữ hash và bản mã
  hóa nên không đọc lại được. Mất key thì tạo key mới rồi thu hồi key cũ.
- `revoke` có hiệu lực ngay và không hoàn tác được. Tên đã dùng không dùng lại được, nên xoay key hoặc đổi IP, đổi App
  thì tạo tên mới (ví dụ `bi-team-2`), đợi team chuyển sang, rồi thu hồi tên cũ.
- Đổi `EXPORT_SECRET_KEY` làm hỏng mọi key đã cấp.

Trên máy local: `set -a; . ./.env; set +a; cargo run -p data-core -- cost-consumer list` trong `Backend/`.

## Production — Chấp nhận trên VPS thật (chưa thực hiện)

Task OPS-003 được làm khi không có quyền truy cập VPS hay Cloudflare, nên tiêu chí "dựng từ đầu trên VPS trống theo
runbook" mới được diễn tập cục bộ, chưa chạy trên VPS thật. Khi có VPS, chủ dự án (hoặc người được duyệt) làm theo mục
Cài mới rồi ghi kết quả của các bước sau; chỉ khi đủ chúng mới đóng tiêu chí này:

- [ ] Làm đủ các bước ở mục Cài mới trên máy trống, `deploy.sh ps` toàn healthy, `https://<tên miền>/healthz` trả ok với
      chứng chỉ Let's Encrypt hợp lệ.
- [ ] `https://<tên miền>/internal/...` trả 404 từ Internet; chỉ cổng 80/443 mở (quét từ máy ngoài).
- [ ] Backup đầu tiên xuất hiện ở bucket R2 thật; `deploy.sh restore` vào database tạm báo số bảng và migration đúng.
- [ ] Lifecycle áp được lên R2 thật (qua S3 API hoặc dashboard) và hiện đúng 60 ngày ở bucket raw.
- [ ] Rollback một bản thử về bản trước, kiểm tra lại `/healthz`.
- [ ] Hai token R2 tách phạm vi: token ứng dụng không ghi được vào bucket backup (thử `aws s3 cp` bị 403).
- [ ] Máy chủ vận hành: tường lửa, cập nhật bảo mật tự động, SSH khóa công khai (ngoài phạm vi OPS-003, ghi lại để chủ
      dự án quyết định).
