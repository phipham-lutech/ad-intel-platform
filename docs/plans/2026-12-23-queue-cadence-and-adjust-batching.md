# Queue Cadence & Adjust App Batching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kéo dữ liệu theo tuổi của ngày (T-0 mỗi 15 phút, T-1 mỗi giờ, T-2..T-7 mỗi 4 giờ) cho cả delivery lẫn Adjust,
gộp nhiều Adjust app vào một call, sửa 2 lỗ hổng toàn vẹn (by-country T-0 bị mất, reconcile không có worker).

**Architecture:** Giữ nguyên mô hình BullMQ hiện có: mỗi queue một worker, tick lập kế hoạch rồi đẩy pull job. Phía
delivery chỉ đổi nhịp tick và điều kiện kèm by-country. Phía Adjust thêm queue `mmp-today` (phương án B: tick 15 phút,
tick đầu giờ quét T-7..T-0, các tick còn lại chỉ T-0); `mmp-hot` giảm còn mỗi giờ và chỉ chạy SKAN + by-country. Một
Adjust pull job mang một **nhóm app** (`accountIds`), gọi `app_token__in` một lần, rồi cắt response thành một Raw
Payload cho mỗi app và mỗi ngày. Vì vậy hợp đồng `ingest.raw` với data-core không đổi.

**Tech Stack:** Node 26, TypeScript, BullMQ, Zod, Jest, pnpm 10 (`@adintel/workers`).

**Spec:** [docs/specs/2026-12-13-adintel-mvp-design.md](../specs/2026-12-13-adintel-mvp-design.md), mục 7.5b, 7.6, 8.2.
Plan này thay đổi nhịp của spec 7.6/8.2, quyết định được ghi lại ở ADR 0017 (Task 9).

## Global Constraints

- Prettier `printWidth: 120`, nháy kép, chấm phẩy, `trailingComma: "all"`. Tối đa 1000 dòng mỗi file. Không JSDoc.
- Comment trong code bằng tiếng Anh, giải thích *vì sao*; thông báo lỗi cho người dùng giữ tiếng Việt như code hiện có.
- Commit theo Conventional Commits, tác giả `phipham-lutech <phuphi@lutech.vn>`, **không có bất kỳ dấu vết AI nào**
  (không `Co-Authored-By`, không "Generated with").
- Không gọi endpoint hay credential production. Spike Adjust (Task 0) chỉ dùng token dev và phải được người dùng cho phép.
- `delivery-stabilize` giữ nguyên 4 giờ, `cohort-maturity` giữ 02:00 với T-8..D_max.
- Lệnh test (chạy trong `Backend/`, đường dẫn spec tính từ `Backend/apps/workers/`):
  `pnpm --filter @adintel/workers test -- <đường dẫn spec>`; trước khi commit cuối cùng chạy
  `pnpm --filter @adintel/workers typecheck` và `pnpm --filter @adintel/workers test`.

## Con số mục tiêu (DB local: 60 account, 285 Adjust app gồm 273 Android và 12 iOS)

| Nhóm | Pull/ngày trước | Pull/ngày sau | Ghi chú |
|---|---|---|---|
| Delivery (today + hot + stabilize + structure) | 23,040 | 23,520 | +480 là by-country T-0 được trả lại (Task 2) |
| Adjust `mmp-today` cohort | — | 1,128 | 72 tick × 6 nhóm (T-0, 50 app) + 24 tick × 29 nhóm (T-7..T-0, 10 app) |
| Adjust `mmp-hot` (cohort + SKAN + country) | 35,352 | 6,864 | SKAN 24 (12 app iOS một nhóm), country 6,840 (một app mỗi call) |
| Adjust `cohort-maturity` | 1,425 | 2,423 | cohort 285 (1 app × 53 ngày) + country 2,138 (7 lát × 285 + lát 4 ngày 143 nhóm) |
| **Tổng** | **59,817** | **33,935 (−43.3%)** | App-ngày Adjust T-0..T-7 −53.2%, cả Cohort Maturity −48.1% |

Mọi dòng là số **đo** bằng cách chạy planner thật qua 24 giờ mô phỏng trên DB local, khớp từng job với số tính tay
trước đó ([research](../research/2026-12-23-measured-daily-pull-counts.md)). Cột "trước" là development lúc viết plan
(`e2df1de`). So với `8d4e282`, khi T-0 còn nằm trong `delivery-hot` 15 phút và chưa mất by-country, delivery trước là
23,520 và tổng trước là 60,297 (−43.7%).

Các dòng Adjust tính từ ngân sách đã đo ở Task 0: `MAX_APP_DAYS = { cohort: 80, skan: 96, cohort_country: 8 }`,
`COUNTRY_SLICE_DAYS = 7`, tối đa 50 app mỗi call, D_max 60. Adjust tổng 10,415 pull mỗi ngày (trước 36,777).
By-country không gộp được: 3 app × 14 ngày mất 64 giây, 7 app × 8 ngày quá 90 giây
([research](../research/2026-12-23-adjust-multi-app-report.md)).

## File Structure

| File | Trách nhiệm | Task |
|---|---|---|
| `Backend/apps/workers/src/runtime/queue-registry.ts` | Định nghĩa queue: `delivery-hot` 1 giờ, thêm `mmp-today`, `mmp-hot` 1 giờ | 1, 7 |
| `Backend/apps/workers/src/scheduler/tiers.ts` | Tuổi ngày theo tick, điều kiện kèm by-country | 1, 2 |
| `Backend/apps/workers/src/scheduler/config.ts` | Thêm `deliveryTodayEveryMs` | 2 |
| `Backend/apps/workers/src/scheduler/scheduler.ts` | `runTier` truyền nhịp today, `runAccountTracked` kéo T-0 | 2, 3 |
| `Backend/apps/workers/src/scheduler/host.ts` | Bật worker reconcile | 4 |
| `Backend/apps/workers/src/runtime/pull-processor.ts` | Cho một job ingest cho nhiều account khai báo trước | 5 |
| `Backend/apps/workers/src/pullers/adjust/slice.ts` | Cắt response theo app và ngày | 6 |
| `Backend/apps/workers/src/pullers/adjust/plan.ts` | Chia nhóm app, lập kế hoạch `mmp-today` / `mmp-hot` | 6, 7 |
| `Backend/apps/workers/src/pullers/adjust/pull-handler.ts` | Gọi theo nhóm, đường lui gọi lại từng app | 6 |
| `Backend/apps/workers/src/pullers/adjust/tick.ts`, `start.ts` | Tick và worker của `mmp-today` | 7 |
| `Backend/apps/workers/src/runtime/backlog-gate.ts` | `mmp-today` đi lane `fresh` | 7 |
| `Backend/apps/workers/src/ingestion-host.ts` | Đăng ký worker `mmp-today` | 7 |
| `docs/how-it-works.md`, spec, `docs/adr/0017-*.md`, `docs/research/2026-12-23-adjust-multi-app-report.md` | Tài liệu | 0, 9 |

Thứ tự và khả năng chạy song song: Task 1→2→3 sửa chung `tiers.ts`/`scheduler.ts` nên phải tuần tự. Task 4 và Task 5
độc lập, chạy song song với chuỗi 1–3 được. Task 6 cần Task 5. Task 7 cần Task 6. Task 0 chạy song song với tất cả, kết
quả chỉ ảnh hưởng hằng số trong Task 6. Task 8 và 9 làm cuối.

---

### Task 0: Spike: Adjust Report Service với nhiều app token

Không viết code production. Kết quả là một file research, và nó quyết định hằng số `MAX_APP_DAYS` / `MAX_APPS_PER_CALL`
ở Task 6.

**Files:**
- Create: `docs/research/2026-12-23-adjust-multi-app-report.md`
- Create (không commit, để trong `$TMPDIR`): script đo bằng Node `fetch`

- [ ] **Step 1: Xin phép người dùng** trước khi gọi Adjust bằng API token dev. Token lấy qua UI Settings hoặc DB local
  (bảng credentials, đã mã hoá). Không đọc `.env.production`.
- [ ] **Step 2: Trả lời 4 câu hỏi**, mỗi câu ghi lệnh đã chạy và kết quả thô (bỏ token):
  1. `app_token__in=<20 token>&dimensions=day,app_token,os_name,campaign_id_network`: mỗi row có trường `app_token` không?
  2. Nếu nhóm có một token mà API token không có quyền: Adjust trả 400, 403, hay bỏ qua token đó và trả phần còn lại?
  3. Thời gian phản hồi và số row cho: cohort 50 app × 1 ngày, 20 app × 8 ngày, 3 app × 53 ngày; by-country
     1 app × 14 ngày, 3 app × 14 ngày, 7 app × 8 ngày. Timeout của client là 60 giây.
  4. Tài liệu Adjust nói gì về tần suất cập nhật số cohort của Report Service (dẫn link nguồn).
- [ ] **Step 3: Ghi khuyến nghị**: giá trị `MAX_APP_DAYS` cho từng kind và `MAX_APPS_PER_CALL`, đảm bảo call chậm nhất
  dưới 20 giây (chừa 3 lần biên so với timeout 60 giây).
- [ ] **Step 4: Commit**

```bash
git add docs/research/2026-12-23-adjust-multi-app-report.md
git commit -m "docs(research): measure Adjust report calls with several app tokens"
```

---

### Task 1: `delivery-hot` tick mỗi giờ

Hành vi giữ nguyên (T-1 mỗi giờ, T-2..T-7 mỗi 4 giờ, by-country mỗi giờ), chỉ bỏ 3 tick rỗng trong mỗi giờ.

**Files:**
- Modify: `Backend/apps/workers/src/runtime/queue-registry.ts:47`
- Modify: `Backend/apps/workers/src/scheduler/tiers.ts:7-39`
- Test: `Backend/apps/workers/src/scheduler/tiers.spec.ts:109-157`, `Backend/apps/workers/src/runtime/queue-registry.spec.ts`

**Interfaces:**
- Produces: `hotAgesAt(nowMs: number): number[]` (ngữ nghĩa mới: tick hằng giờ), hằng `HOT_TICK_MS = 3_600_000`.

- [ ] **Step 1: Sửa test `hotAgesAt`.** Thay toàn bộ `describe("hotAgesAt", …)` trong `tiers.spec.ts` bằng:

```ts
describe("hotAgesAt", () => {
  const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 22, hour, minute, 0);

  it("never pulls today: that is delivery-today's job", () => {
    for (let hour = 0; hour < 24; hour += 1) expect(hotAgesAt(at(hour))).not.toContain(0);
  });

  it("pulls yesterday on every hourly tick", () => {
    for (let hour = 0; hour < 24; hour += 1) expect(hotAgesAt(at(hour))).toContain(1);
  });

  it("pulls T-2 to T-7 on one hourly tick in every 4, also when the tick runs a few seconds late", () => {
    const ticks = Array.from({ length: 4 }, (_, index) => at(8 + index) + 3_000);
    const withOlder = ticks.filter((tick) => hotAgesAt(tick).includes(2));
    expect(withOlder).toHaveLength(1);
    expect(hotAgesAt(withOlder[0] ?? 0)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("asks for 60 delivery days per account over a day of hourly ticks", () => {
    const total = Array.from({ length: 24 }, (_, hour) => hotAgesAt(at(hour)).length).reduce((a, b) => a + b, 0);
    expect(total).toBe(60);
  });
});
```

Đồng thời đổi tên test đầu file `"... on the hot tier (15 minutes)"` thành `"... on the hot tier (hourly)"`. Trong
`queue-registry.spec.ts`, nếu có assertion về `delivery-hot` 15 phút thì đổi sang `60 * 60_000`.

- [ ] **Step 2: Chạy và xác nhận test fail**

Run: `pnpm --filter @adintel/workers test -- src/scheduler/tiers.spec.ts`
Expected: FAIL ở "pulls yesterday on every hourly tick" (các tick không rơi vào 15 phút đầu giờ đang không có T-1).

- [ ] **Step 3: Sửa code.** Trong `queue-registry.ts`:

```ts
  { name: "delivery-hot", schedule: { type: "every", everyMs: HOUR_MS }, priority: PRIORITY_HOT },
```

Trong `tiers.ts`, thay đoạn từ `const HOT_TICK_MS` đến hết `hotAgesAt`:

```ts
const HOUR_MS = 3_600_000;
const FOUR_HOURS_MS = 4 * HOUR_MS;
// delivery-hot ticks once an hour; BullMQ starts an `every` repeat on a multiple of its interval, so on the hour.
export const HOT_TICK_MS = HOUR_MS;

// What an hourly hot tick pulls: yesterday every tick, T-2 to T-7 on the first tick of every 4 hours. Old days barely
// move, so pulling them every hour only fills data-core's queue and spends platform quota. Today has its own queue.
export function hotAgesAt(nowMs: number): number[] {
  const ages = [1];
  if (nowMs % FOUR_HOURS_MS < HOT_TICK_MS) {
    for (let age = 2; age <= HOT_MAX_AGE_DAYS; age += 1) ages.push(age);
  }
  return ages;
}
```

Không sửa thân `tierCarriesCountry`: điều kiện `nowMs % HOUR_MS < HOT_TICK_MS` với `HOT_TICK_MS = HOUR_MS` luôn đúng,
nên mọi tick giờ của `delivery-hot` đều kèm by-country, đúng như mong muốn. Task 2 mới đổi chữ ký hàm. Sửa test
`"carries country on every stabilization tick ..."`: hai dòng `hour + 15 * 60_000` và `hour + 45 * 60_000` của
`delivery-hot` đổi kỳ vọng thành `true`. Sửa comment của `DEFAULT_DELIVERY_TODAY_EVERY_MS` trong `queue-registry.ts`
(bỏ cụm "the same as delivery-hot").

- [ ] **Step 4: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/scheduler src/runtime/queue-registry.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add Backend/apps/workers/src/runtime/queue-registry.ts Backend/apps/workers/src/runtime/queue-registry.spec.ts \
  Backend/apps/workers/src/scheduler/tiers.ts Backend/apps/workers/src/scheduler/tiers.spec.ts
git commit -m "feat(workers): tick delivery-hot once an hour"
```

---

### Task 2: Trả lại by-country của T-0 (regression từ `5cbe27d`)

Từ khi T-0 được tách sang `delivery-today`, không tick nào kèm `delivery_country` cho hôm nay nữa. Sửa: tick
`delivery-today` đầu tiên của mỗi giờ kèm by-country. Vì nhịp `delivery-today` cấu hình được, scheduler cần biết nhịp
này để xác định "tick đầu giờ".

**Files:**
- Modify: `Backend/apps/workers/src/scheduler/config.ts`
- Modify: `Backend/apps/workers/src/scheduler/tiers.ts` (`tierCarriesCountry`)
- Modify: `Backend/apps/workers/src/scheduler/scheduler.ts:78-90`
- Test: `Backend/apps/workers/src/scheduler/config.spec.ts`, `tiers.spec.ts`, `scheduler.spec.ts`

**Interfaces:**
- Consumes: `HOT_TICK_MS` từ Task 1.
- Produces: `SchedulerConfig.deliveryTodayEveryMs: number`;
  `tierCarriesCountry(queue: TierQueue, nowMs: number, todayTickMs: number): boolean`.

- [ ] **Step 1: Viết test fail**

`config.spec.ts`, thêm:

```ts
  it("reads the delivery-today interval so the scheduler knows its first tick of an hour", () => {
    expect(loadSchedulerConfig({}).deliveryTodayEveryMs).toBe(15 * 60_000);
    expect(loadSchedulerConfig({ DELIVERY_TODAY_EVERY_MS: "300000" }).deliveryTodayEveryMs).toBe(300_000);
    expect(loadSchedulerConfig({ DELIVERY_TODAY_EVERY_MS: "" }).deliveryTodayEveryMs).toBe(15 * 60_000);
  });
```

`tiers.spec.ts`, thay test về `tierCarriesCountry`:

```ts
  it("carries country on the first delivery-today tick of an hour, every hot tick and every stabilization tick", () => {
    const hour = Date.parse("2026-12-13T03:00:00Z");
    const quarter = 15 * 60_000;
    expect(tierCarriesCountry("delivery-today", hour, quarter)).toBe(true);
    expect(tierCarriesCountry("delivery-today", hour + 14 * 60_000, quarter)).toBe(true);
    expect(tierCarriesCountry("delivery-today", hour + quarter, quarter)).toBe(false);
    expect(tierCarriesCountry("delivery-today", hour + 5 * 60_000, 5 * 60_000)).toBe(false);
    expect(tierCarriesCountry("delivery-hot", hour + 45 * 60_000, quarter)).toBe(true);
    expect(tierCarriesCountry("delivery-stabilize", hour + 45 * 60_000, quarter)).toBe(true);
    expect(tierCarriesCountry("structure-sync", hour, quarter)).toBe(false);
  });
```

`scheduler.spec.ts`: đổi `function setup()` thành `function setup(now: number = NOW)` và truyền `now: () => now`. Thêm:

```ts
describe("createScheduler delivery-today by country", () => {
  it("pulls today's by-country breakdown on the first tick of an hour only", async () => {
    const onHour = setup(Date.parse("2026-12-13T10:00:00+07:00"));
    await onHour.scheduler.runTier("delivery-today");
    expect(onHour.sink.jobs.map((job) => job.data.kind)).toEqual(["delivery", "delivery_country"]);

    const later = setup(Date.parse("2026-12-13T10:20:00+07:00"));
    await later.scheduler.runTier("delivery-today");
    expect(later.sink.jobs.map((job) => job.data.kind)).toEqual(["delivery"]);
  });
});
```

- [ ] **Step 2: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/scheduler`
Expected: FAIL (`deliveryTodayEveryMs` là `undefined`; tick 10:00 chỉ có `delivery`).

- [ ] **Step 3: Sửa code**

`config.ts`: import `DEFAULT_DELIVERY_TODAY_EVERY_MS` từ `"../runtime/queue-registry"`, thêm vào schema:

```ts
  DELIVERY_TODAY_EVERY_MS: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().min(60_000).default(DEFAULT_DELIVERY_TODAY_EVERY_MS),
  ),
```

Thêm `deliveryTodayEveryMs: number;` vào `SchedulerConfig` và `deliveryTodayEveryMs: env.DELIVERY_TODAY_EVERY_MS,`
vào object trả về.

`tiers.ts`:

```ts
// By-country is an aggregate that moves slower than the hourly rows, so it is pulled once an hour: on the first
// delivery-today tick of each hour (its interval is configurable, hence `todayTickMs`), on every hourly hot tick, and on
// every stabilization tick.
export function tierCarriesCountry(queue: TierQueue, nowMs: number, todayTickMs: number): boolean {
  if (queue === "delivery-today") return nowMs % HOUR_MS < todayTickMs;
  return queue === "delivery-hot" || queue === "delivery-stabilize";
}
```

`scheduler.ts`, trong `runTier`:

```ts
      country: tierCarriesCountry(queue, nowMs, deps.config.deliveryTodayEveryMs),
```

- [ ] **Step 4: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/scheduler`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add Backend/apps/workers/src/scheduler
git commit -m "fix(workers): pull today's by-country breakdown once an hour again"
```

---

### Task 3: Kéo T-0 ngay khi một Ad Account bắt đầu được track

Hiện tại chỉ có structure được kéo ngay, số delivery phải chờ tick kế tiếp (tối đa 15 phút). Job mới dùng đúng
`dedupeId` của tick, nên nếu tick chạy trùng lúc thì không phát sinh pull thứ hai.

**Files:**
- Modify: `Backend/apps/workers/src/scheduler/scheduler.ts:94-103`
- Test: `Backend/apps/workers/src/scheduler/scheduler.spec.ts:197-209`

**Interfaces:**
- Consumes: `planTierJobs`, `structureJob`.
- Produces: `runAccountTracked(adAccountId)` trả `{ jobs: number }`, gồm structure + delivery T-0 (+ by-country nếu
  là Meta).

- [ ] **Step 1: Sửa test.** Thay test đầu của `describe("createScheduler runAccountTracked")`:

```ts
  it("pulls the structure and today's delivery of a newly tracked Ad Account, ahead of the ticks", async () => {
    const { sink, scheduler } = setup();

    expect(await scheduler.runAccountTracked(ACCOUNT_ID)).toEqual({ jobs: 3 });
    expect(sink.jobs.map((job) => [job.queue, job.data.kind, job.data.date])).toEqual([
      ["structure-sync", "structure", "2026-12-13"],
      ["delivery-today", "delivery", "2026-12-13"],
      ["delivery-today", "delivery_country", "2026-12-13"],
    ]);
    expect(sink.jobs[1]?.dedupeId).toBe("hot|meta|act_101|delivery|2026-12-13");
  });
```

- [ ] **Step 2: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/scheduler/scheduler.spec.ts`
Expected: FAIL (`{ jobs: 1 }`).

- [ ] **Step 3: Sửa code** trong `runAccountTracked`:

```ts
    const today = reportingDateOf(now());
    // Structure first, then today's delivery with the same dedupe ids as the delivery-today tick, so a tick that runs
    // at the same moment adds nothing.
    const jobs = [structureJob(account, today), ...planTierJobs("delivery-today", [account], today, { country: true, ages: [0] })];
    await deps.sink.enqueue(jobs);
    return { jobs: jobs.length };
```

(Dòng `const jobs` dài hơn 120 cột thì để Prettier xuống dòng.) Sửa comment của `runAccountTracked` trong interface
`Scheduler` cho khớp.

- [ ] **Step 4: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/scheduler`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add Backend/apps/workers/src/scheduler/scheduler.ts Backend/apps/workers/src/scheduler/scheduler.spec.ts
git commit -m "feat(workers): pull today's delivery as soon as an Ad Account is tracked"
```

---

### Task 4: Bật worker `reconcile-requests` và `reconciliation`

Handler đã có trong `scheduler.ts:140-143` nhưng không queue nào có worker, nên nút reconcile trên Data Health chỉ ghi
yêu cầu vào DB mà không ai xử lý, và lượt đối soát lúc 03:00 chưa bao giờ chạy.

**Files:**
- Modify: `Backend/apps/workers/src/scheduler/host.ts:34`
- Test: `Backend/apps/workers/src/scheduler/host.spec.ts:28-37`

- [ ] **Step 1: Sửa test**

```ts
    expect(started.sort()).toEqual(["account-discovery", "gap-recovery", "reconcile-requests", "reconciliation"]);
    expect(workers).toHaveLength(4);
```

- [ ] **Step 2: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/scheduler/host.spec.ts`
Expected: FAIL

- [ ] **Step 3: Sửa code**

```ts
const SCHEDULER_ONLY_QUEUES = ["gap-recovery", "account-discovery", "reconciliation", "reconcile-requests"] as const;
```

Cập nhật comment phía trên cho khớp danh sách.

- [ ] **Step 4: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/scheduler`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add Backend/apps/workers/src/scheduler/host.ts Backend/apps/workers/src/scheduler/host.spec.ts
git commit -m "fix(workers): run the reconciliation and reconcile request workers"
```

---

### Task 5: Một pull job được ingest cho nhiều account đã khai báo

`createPullProcessor` hiện từ chối mọi ingest có `accountId` khác `job.data.accountId` ([pull-processor.ts:151-160]).
Job gộp app có `accountId` là id của nhóm, các app thật nằm trong `accountIds`.

**Files:**
- Modify: `Backend/apps/workers/src/runtime/pull-processor.ts:19-25, 146-160`
- Test: `Backend/apps/workers/src/runtime/pull-processor.spec.ts` (cạnh test ở dòng 388)

**Interfaces:**
- Produces: `pullJobDataSchema` thêm `accountIds?: string[]`. Khi có `accountIds`, job chỉ được ingest cho các
  account trong danh sách; khi không có, giữ hành vi cũ (`[accountId]`).

- [ ] **Step 1: Viết test fail.** Thêm ngay sau test "refuses to ingest for another account …" (dùng chung các helper
  `start`, `data`, `settle`, `uniqueName`, `registry`, `redis`, `stream` của file):

```ts
  it("lets a job that names its accounts ingest for each of them and for nothing else", async () => {
    const group = uniqueName("apps");
    const members = [uniqueName("tok"), uniqueName("tok")];
    start(async (job, ctx) => {
      for (const accountId of String(job.target).split(",")) {
        await ctx.ingest({
          source: "adjust",
          accountId,
          kind: "cohort",
          reportingDate: job.date,
          hours: [],
          hourlyUnavailable: false,
          fxProvisional: false,
          payload: `{"rows":["${accountId}"]}`,
        });
      }
    });
    const queue = registry.queue(QUEUE);
    const jobData = (target: string) => ({
      ...data(group, { platform: "adjust", kind: "cohort", target }),
      accountIds: members,
    });
    const allowed = await queue.add("pull", jobData(members.join(",")));
    const asGroup = await queue.add("pull", jobData(group));
    const outsider = await queue.add("pull", jobData(uniqueName("tok")));
    await settle(3);

    expect((await queue.getJob(allowed.id ?? ""))?.finishedOn).toBeDefined();
    expect((await queue.getJob(allowed.id ?? ""))?.failedReason).toBeUndefined();
    expect((await queue.getJob(asGroup.id ?? ""))?.failedReason).toMatch(/cannot ingest adjust\//);
    expect((await queue.getJob(outsider.id ?? ""))?.failedReason).toMatch(/cannot ingest adjust\//);
    expect(await redis.xlen(stream)).toBe(2);
  });
```

- [ ] **Step 2: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/runtime/pull-processor.spec.ts`
Expected: FAIL (ingest `tok_a` bị từ chối).

- [ ] **Step 3: Sửa code**

```ts
const ACCOUNT_ID = /^[A-Za-z0-9_.:-]+$/;

export const pullJobDataSchema = z.looseObject({
  platform: z.string().regex(/^[a-z][a-z0-9_]*$/),
  accountId: z.string().regex(ACCOUNT_ID),
  // A job that reads several accounts in one platform call (Adjust app groups) names them here; it may ingest for
  // these and only these. Without it the job ingests for `accountId` alone.
  accountIds: z.array(z.string().regex(ACCOUNT_ID)).min(1).max(200).optional(),
  date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  kind: z.string().regex(/^[a-z][a-z0-9_]*$/),
  rateLimitDelays: z.number().int().min(0).optional(),
});
```

Trong closure trả về của `createPullProcessor`, sau `const data = parsed.data;`:

```ts
    const scope = new Set(data.accountIds ?? [data.accountId]);
```

và trong `ingest`:

```ts
          if (input.source !== data.platform || !scope.has(input.accountId)) {
```

- [ ] **Step 4: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/runtime`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add Backend/apps/workers/src/runtime/pull-processor.ts Backend/apps/workers/src/runtime/pull-processor.spec.ts
git commit -m "feat(workers): let a pull job ingest for the accounts it names"
```

---

### Task 6: Gộp Adjust app vào một call

**Files:**
- Modify: `Backend/apps/workers/src/pullers/adjust/slice.ts`
- Modify: `Backend/apps/workers/src/pullers/adjust/plan.ts` (nhóm app, mọi planner)
- Modify: `Backend/apps/workers/src/pullers/adjust/pull-handler.ts`
- Test: `slice.spec.ts`, `plan.spec.ts`, `pull-handler.spec.ts`, `tick.spec.ts` (sửa kỳ vọng `accountId`)

**Interfaces:**
- Consumes: `accountIds` của Task 5; khuyến nghị từ Task 0 (nếu chưa có thì dùng giá trị mặc định dưới đây).
- Produces:
  - `MAX_APPS_PER_CALL = 50`; `MAX_APP_DAYS: Readonly<Record<AdjustPullKind, number>> = { cohort: 160, skan: 160,
    cohort_country: 14 }`. Mặc định by-country vẫn 1 app mỗi call, đúng như hiện nay.
  - `groupApps<T extends { appToken: string }>(apps: readonly T[], kind: AdjustPullKind, days: number): T[][]`
  - `groupAccountId(tokens: readonly string[]): string`: 1 app thì trả chính token đó, nhiều app thì trả
    `apps-<16 hex của sha256(token đã sort, nối bằng ",")>`.
  - `AdjustPullData.accountIds: string[]`.
  - `sliceReport(rawBody, keys: SliceRowKey[], scope: { appTokens: readonly string[]; from: string; to: string }):
    DaySlice[]`, với `SliceRowKey = { appToken; day; sortKey }` và `DaySlice = { appToken; day; payload }`.
  - `AdjustPullResult.appTokens: string[]` thay cho `appToken`; thêm `rejected: string[]`.

- [ ] **Step 1: Test cho `sliceReport`.** Trong `slice.spec.ts` đổi import sang `sliceReport`. Helper
  `key(day, sortKey, appToken = "tok_a")`, mỗi lời gọi cũ thêm `{ appTokens: ["tok_a"], ...RANGE }`. Thêm:

```ts
  it("cuts a multi-app body into one payload per app and day, empty days included, in the order of the scope", () => {
    const body = JSON.stringify({
      rows: [
        { day: "2026-12-12", app_token: "tok_b", campaign_id_network: "c1" },
        { day: "2026-12-10", app_token: "tok_a", campaign_id_network: "c1" },
      ],
    });
    const slices = sliceReport(
      body,
      [key("2026-12-12", "c1", "tok_b"), key("2026-12-10", "c1", "tok_a")],
      { appTokens: ["tok_a", "tok_b"], ...RANGE },
    );
    expect(slices.map((slice) => [slice.appToken, slice.day])).toEqual([
      ["tok_a", "2026-12-10"], ["tok_a", "2026-12-11"], ["tok_a", "2026-12-12"],
      ["tok_b", "2026-12-10"], ["tok_b", "2026-12-11"], ["tok_b", "2026-12-12"],
    ]);
    expect(parsed(slices[5]?.payload ?? "").rows).toEqual([
      { day: "2026-12-12", app_token: "tok_b", campaign_id_network: "c1" },
    ]);
    expect(parsed(slices[1]?.payload ?? "").rows).toEqual([]);
  });

  it("rejects a row of an app the call did not ask for", () => {
    const body = JSON.stringify({ rows: [{ day: "2026-12-10", app_token: "tok_x" }] });
    expect(() => sliceReport(body, [key("2026-12-10", "", "tok_x")], { appTokens: ["tok_a"], ...RANGE })).toThrow(
      AdjustPlatformError,
    );
  });
```

- [ ] **Step 2: Test cho nhóm app** trong `plan.spec.ts`:

```ts
describe("groupApps", () => {
  const apps = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ appToken: `tok${String(index).padStart(3, "0")}` }));

  it("fits as many apps as the app-day budget of the kind allows, capped per call", () => {
    expect(groupApps(apps(285), "cohort", 1).map((group) => group.length)).toEqual([50, 50, 50, 50, 50, 35]);
    expect(groupApps(apps(285), "cohort", 8)).toHaveLength(15);
    expect(groupApps(apps(285), "cohort", 53)[0]).toHaveLength(3);
    expect(groupApps(apps(3), "cohort_country", 8).map((group) => group.length)).toEqual([1, 1, 1]);
  });

  it("sorts by token so the same apps always form the same groups", () => {
    const shuffled = [...apps(30)].reverse();
    expect(groupApps(shuffled, "cohort", 8)).toEqual(groupApps(apps(30), "cohort", 8));
  });
});

describe("groupAccountId", () => {
  it("is the token itself for one app and a stable id without a colon for several", () => {
    expect(groupAccountId(["tok_a"])).toBe("tok_a");
    const id = groupAccountId(["tok_b", "tok_a"]);
    expect(id).toBe(groupAccountId(["tok_a", "tok_b"]));
    expect(id).toMatch(/^apps-[0-9a-f]{16}$/);
  });
});
```

Sửa các test planner hiện có: kỳ vọng `pull.data.accountIds`, và với nhóm 1 app thì `accountId` vẫn là token. Với
`planCohortMaturity([ANDROID, IOS])` (53 ngày, nhóm 3) thì ra **1** pull có `accountIds` chứa cả 2 token; `apps` của
batch vẫn liệt kê 2 app.

- [ ] **Step 3: Test cho handler.** Trước tiên sửa `reportingFetch` trong `testing/support.ts` để nó trả lời được call
  gộp. `statusByToken` vẫn tra theo nguyên chuỗi `app_token__in`, nhưng khi trả 200 thì sinh row cho **từng** token:

```ts
    const tokens = token.split(",");
    const rows = tokens.flatMap((appToken) =>
      daysBetween(query.get("date_period") ?? "").map((day) =>
        skan
          ? { day, app_token: appToken, campaign_id_network: "c1", skad_installs: "2", skad_total_installs: "3" }
          : {
              day,
              app_token: appToken,
              os_name: "android",
              campaign_id_network: "c1",
              installs: "10",
              clicks: "50",
              impressions: "900",
              ad_revenue: "1.5",
              ad_revenue_total_d0: "2.5",
            },
      ),
    );
```

Sửa comment của hàm cho khớp. Sau đó, trong `pull-handler.spec.ts`, helper `job()` thêm
`accountIds: [ANDROID_TOKEN]` rồi thêm:

```ts
describe("createAdjustPullHandler app groups", () => {
  it("asks Adjust once for the whole group and ingests one message per app, day and kind", async () => {
    const fetchMock = reportingFetch();
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });
    const result = await handler(
      job({ accountId: "apps-0123456789abcdef", accountIds: [ANDROID_TOKEN, IOS_TOKEN] }),
      ingest.context(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryOf(fetchMock).get("app_token__in")).toBe(`${ANDROID_TOKEN},${IOS_TOKEN}`);
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN, IOS_TOKEN], days: 3, rejected: [] });
    // 2 apps x 3 days x 2 kinds (cohort + active_ad_revenue)
    expect(ingest.messages.map((message) => message.account_id).sort()).toEqual(
      [...Array<string>(6).fill(ANDROID_TOKEN), ...Array<string>(6).fill(IOS_TOKEN)].sort(),
    );
  });

  it("falls back to one call per app when Adjust rejects the group, and skips only the app it rejects", async () => {
    const group = `${ANDROID_TOKEN},${IOS_TOKEN}`;
    const fetchMock = reportingFetch({ [group]: 403, [IOS_TOKEN]: 403 });
    const credentials = new MemoryCredentials();
    const handler = createAdjustPullHandler({ credentials, fetch: fetchMock });
    const result = await handler(
      job({ accountId: "apps-0123456789abcdef", accountIds: [ANDROID_TOKEN, IOS_TOKEN] }),
      memoryIngest().context(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN], rejected: [IOS_TOKEN] });
    expect(credentials.rejected).toEqual([]);
  });

  it("marks the credential rejected only when every app of the group is rejected with 401/403", async () => {
    const group = `${ANDROID_TOKEN},${IOS_TOKEN}`;
    const fetchMock = reportingFetch({ [group]: 403, [ANDROID_TOKEN]: 403, [IOS_TOKEN]: 403 });
    const credentials = new MemoryCredentials();
    const handler = createAdjustPullHandler({ credentials, fetch: fetchMock });
    const error = await rejection(
      handler(job({ accountId: "apps-0123456789abcdef", accountIds: [ANDROID_TOKEN, IOS_TOKEN] }), memoryIngest().context()),
    );
    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(credentials.rejected).toEqual(["ADJUST_TOKEN_REJECTED"]);
  });

  it("still runs a job queued before groups existed, which has no accountIds", async () => {
    const { accountIds: _unused, ...legacy } = job() as Record<string, unknown>;
    const result = await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: reportingFetch() })(
      legacy as PullJobData,
      memoryIngest().context(),
    );
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN] });
  });
});
```

Import thêm `reportingFetch` từ `./testing/support`. Tại các assertion cũ dùng `result.appToken`, đổi sang
`result.appTokens`.

- [ ] **Step 4: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/pullers/adjust`
Expected: FAIL (chưa có `sliceReport`, `groupApps`, `groupAccountId`, `accountIds`).

- [ ] **Step 5: Code `slice.ts`.** Đổi `SliceRowKey`/`DaySlice` theo Interfaces và đổi tên `sliceReportByDay` thành
  `sliceReport`:

```ts
export function sliceReport(
  rawBody: string,
  keys: readonly SliceRowKey[],
  scope: { appTokens: readonly string[]; from: string; to: string },
): DaySlice[] {
  const body = parseBody(rawBody);
  const rows = body.rows;
  const kept: Record<string, unknown> = {};
  for (const name of DAY_INDEPENDENT_KEYS) {
    if (name in body) kept[name] = body[name];
  }
  if (rows.length !== keys.length) throw invalid("số dòng không khớp bản đã parse");
  const asked = new Set(scope.appTokens);
  const byAppDay = new Map<string, { sortKey: string; row: unknown }[]>();
  rows.forEach((row, index) => {
    const key = keys[index];
    if (key === undefined || !isIsoDay(key.day) || key.day < scope.from || key.day > scope.to) {
      throw invalid("ngày của dòng nằm ngoài khoảng đã hỏi");
    }
    if (!asked.has(key.appToken)) throw invalid("app token của dòng không nằm trong nhóm đã hỏi");
    const id = `${key.appToken}|${key.day}`;
    const entries = byAppDay.get(id) ?? [];
    entries.push({ sortKey: key.sortKey, row });
    byAppDay.set(id, entries);
  });
  const days = dateRange(scope.from, scope.to);
  return scope.appTokens.flatMap((appToken) =>
    days.map((day) => {
      const entries = [...(byAppDay.get(`${appToken}|${day}`) ?? [])].sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
      );
      return { appToken, day, payload: JSON.stringify({ ...kept, rows: entries.map((entry) => entry.row) }) };
    }),
  );
}
```

Cập nhật comment phía trên: một Raw Payload cho mỗi app và mỗi Reporting Date.

- [ ] **Step 6: Code `plan.ts`**

```ts
import { createHash } from "node:crypto";

// Apps one Report Service call may name, and the app-days it may read by kind: the response grows with apps times
// days, and a by-country report is slow enough that one app over 14 days is already near the 60 second timeout.
// Values from docs/research/2026-12-23-adjust-multi-app-report.md.
export const MAX_APPS_PER_CALL = 50;
export const MAX_APP_DAYS: Readonly<Record<AdjustPullKind, number>> = { cohort: 160, skan: 160, cohort_country: 14 };

export function groupApps<T extends { appToken: string }>(apps: readonly T[], kind: AdjustPullKind, days: number): T[][] {
  const size = Math.max(1, Math.min(MAX_APPS_PER_CALL, Math.floor(MAX_APP_DAYS[kind] / Math.max(1, days))));
  const sorted = [...apps].sort((a, b) => (a.appToken < b.appToken ? -1 : a.appToken > b.appToken ? 1 : 0));
  const groups: T[][] = [];
  for (let start = 0; start < sorted.length; start += size) groups.push(sorted.slice(start, start + size));
  return groups;
}

// One app keeps its token as the account, so locks, buckets and job ids of a single app look as they did before.
export function groupAccountId(tokens: readonly string[]): string {
  const [only] = tokens;
  if (tokens.length === 1 && only !== undefined) return only;
  const digest = createHash("sha256").update([...tokens].sort().join(",")).digest("hex");
  return `apps-${digest.slice(0, 16)}`;
}

function daysIn(range: { from: string; to: string }): number {
  return dateRange(range.from, range.to).length;
}

function groupPull(
  group: readonly { appToken: string }[],
  kind: AdjustPullKind,
  range: { from: string; to: string },
  profile: AdjustProfile,
  jobIdOf: (groupId: string) => string,
): PlannedPull {
  const accountIds = group.map((app) => app.appToken);
  const accountId = groupAccountId(accountIds);
  return {
    jobId: jobIdOf(idPart(accountId)),
    data: { platform: "adjust", accountId, accountIds, date: range.to, fromDate: range.from, kind, profile },
  };
}
```

Thêm `accountIds: string[];` vào `AdjustPullData` (cần import `dateRange` từ `./dates`). Viết lại mọi planner qua
`groupApps` + `groupPull`, **giữ nguyên format jobId** và chỉ thay token bằng `groupId`:
- `planCohortMaturity`: `groupApps(apps, "cohort", daysIn(installDates))` →
  `adjust-cohort-maturity-${groupId}-${batchDate}`.
- `countryPulls`/`planCohortMaturityCountry`/`planCountryBackfill`: với mỗi slice,
  `groupApps(apps, "cohort_country", daysIn(slice))` → `${prefix}-${groupId}-cohort_country-${batchDate}-${slice.from}`
  (prefix giữ như hiện tại).
- `planMmpHot`/`planMmpHotCountry`: tạm giữ nhịp cũ nhưng đi qua nhóm. Task 7 sẽ tách lại.

- [ ] **Step 7: Code `pull-handler.ts`**

Schema thêm `accountIds: z.array(z.string().min(1)).min(1).optional()`, sau parse chuẩn hoá
`const tokens = job.accountIds ?? [job.accountId];`. `fetchSlices(job, tokens, token, deps)` dùng
`appTokens: tokens`, mỗi key thêm `appToken: row.app_token`, cuối hàm gọi
`sliceReport(capture.body, keys, { appTokens: tokens, from: job.fromDate, to: job.date })`. `ingestSlices` dùng
`accountId: slice.appToken`. Lõi handler:

```ts
const REJECTIONS = new Set(["ADJUST_REQUEST_REJECTED", "ADJUST_TOKEN_REJECTED"]);

function isRejection(error: unknown): error is AdjustPlatformError {
  return error instanceof AdjustPlatformError && REJECTIONS.has(error.reason);
}

// A group call fails as a whole when Adjust refuses one of its apps. Each app is then asked alone, so one app the API
// token cannot read never holds back the rest, and the credential is marked rejected only if Adjust refuses them all.
async function fetchGroup(job: AdjustPullJob, tokens: readonly string[], token: string, deps, context) {
  await context.takeToken();
  try {
    return { slices: await fetchSlices(job, tokens, token, deps), rejected: [] as string[] };
  } catch (error) {
    if (tokens.length === 1 || !isRejection(error)) throw error;
  }
  const slices: DaySlice[] = [];
  const rejected: string[] = [];
  let lastRejection: AdjustPlatformError | null = null;
  for (const appToken of tokens) {
    await context.takeToken();
    try {
      slices.push(...(await fetchSlices(job, [appToken], token, deps)));
    } catch (error) {
      if (!isRejection(error)) throw error;
      rejected.push(appToken);
      lastRejection = error;
    }
  }
  if (rejected.length === tokens.length && lastRejection !== null) throw lastRejection;
  return { slices, rejected };
}
```

Trong handler chính: `const { slices, rejected } = await fetchGroup(...)` bọc trong `try/catch → translate(error, deps)`
như hiện tại. Bỏ `await context.takeToken()` đứng riêng ở handler cũ vì `fetchGroup` đã lấy token. Trả về
`{ appTokens: tokens.filter((t) => !rejected.includes(t)), rejected, kind, profile, days: daysIn, published, unchanged }`,
với `days` = số ngày của khoảng. Ghi lại hành vi cũ cho job 1 app: 403 vẫn đánh dấu credential bị từ chối. Hành vi này
có từ trước và nằm ngoài phạm vi plan, chỉ ghi chú ở Task 9.

- [ ] **Step 8: Chạy lại toàn bộ Adjust và runtime**

Run: `pnpm --filter @adintel/workers test -- src/pullers/adjust src/runtime`
Expected: PASS. `golden-fixtures.spec.ts` có thể phải đổi kỳ vọng `appToken` → `appTokens`. Payload từng ngày giữ
nguyên byte vì key sort không đổi.

- [ ] **Step 9: Commit**

```bash
git add Backend/apps/workers/src/pullers/adjust
git commit -m "feat(workers): read several Adjust apps in one report call"
```

---

### Task 7: Queue `mmp-today` và `mmp-hot` mỗi giờ (phương án B)

**Files:**
- Modify: `Backend/apps/workers/src/runtime/queue-registry.ts` (thêm `mmp-today`, `mmp-hot` → `HOUR_MS`)
- Modify: `Backend/apps/workers/src/pullers/adjust/plan.ts` (`planMmpToday`, `planMmpHot` mới)
- Modify: `Backend/apps/workers/src/pullers/adjust/tick.ts` (`createMmpTodayTick`, `createMmpHotTick` mới)
- Modify: `Backend/apps/workers/src/pullers/adjust/start.ts`, `Backend/apps/workers/src/ingestion-host.ts:243-244`
- Modify: `Backend/apps/workers/src/runtime/backlog-gate.ts:27-37`
- Test: `plan.spec.ts`, `tick.spec.ts`, `start.spec.ts`, `queue-registry.spec.ts`, `backlog-gate.spec.ts`,
  `ingestion-host.spec.ts`

**Interfaces:**
- Consumes: `groupApps`, `groupPull`, `daysIn` từ Task 6.
- Produces:
  - `planMmpToday(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[]`: cohort, `profile: "mmp_hot"`. Tick
    đầu giờ UTC+7 quét T-7..T-0, các tick còn lại chỉ T-0. jobId `adjust-mmp-today-${groupId}-cohort-${quarter}`.
  - `planMmpHot(apps, now)`: SKAN T-7..T-0 của app iOS, jobId `adjust-mmp-hot-${groupId}-skan-${hour}`, cộng
    `planMmpHotCountry` (giữ nguyên).
  - `createMmpTodayTick(deps: MmpTodayTickDeps)`: nhận lại `syncApps`, `pendingTokens`, `onTokensMatched` từ mmp-hot cũ,
    để token mới vẫn được phát hiện trong vòng 15 phút.
  - `createMmpHotTick(deps: { apps; credentials; pulls; clock? })`: không đồng bộ token nữa.
  - `AdjustPullers.mmpToday: Worker`.

- [ ] **Step 1: Test planner** trong `plan.spec.ts`. Thay `describe("planMmpHot")` bằng:

```ts
describe("planMmpToday", () => {
  const onHour = new Date("2026-12-13T05:00:00Z"); // 12:00 UTC+7
  const quarterPast = new Date("2026-12-13T05:15:00Z");

  it("reads T-7..T-0 on the first tick of an hour so the older cohorts move once an hour", () => {
    const pulls = planMmpToday([ANDROID, IOS], onHour);
    expect(pulls).toHaveLength(1);
    expect(pulls[0]?.data).toMatchObject({
      kind: "cohort",
      profile: "mmp_hot",
      fromDate: "2026-12-06",
      date: "2026-12-13",
      accountIds: ["tokandroid", "tokios"],
    });
  });

  it("reads today only on the other ticks of the hour", () => {
    expect(planMmpToday([ANDROID, IOS], quarterPast)[0]?.data).toMatchObject({ fromDate: "2026-12-13", date: "2026-12-13" });
  });

  it("gives a new job id in every 15 minute slot and the same id twice in one slot", () => {
    const id = (now: Date) => planMmpToday([ANDROID], now)[0]?.jobId;
    expect(id(onHour)).toBe(id(new Date("2026-12-13T05:14:59Z")));
    expect(id(onHour)).not.toBe(id(quarterPast));
    expect(id(onHour)).not.toContain(":");
  });
});

describe("planMmpHot", () => {
  it("pulls SKAN of the iOS apps and the cohort by country of every app over T-7..T-0, once an hour", () => {
    const pulls = planMmpHot([ANDROID, IOS], NOW);
    expect(pulls.map((pull) => [pull.data.kind, pull.data.accountIds])).toEqual([
      ["skan", ["tokios"]],
      ["cohort_country", ["tokandroid"]],
      ["cohort_country", ["tokios"]],
    ]);
    expect(pulls.every((pull) => pull.data.fromDate === "2026-12-06" && pull.data.date === "2026-12-13")).toBe(true);
    expect(planMmpHot([ANDROID, IOS], new Date(NOW.getTime() + 20 * 60_000)).map((p) => p.jobId)).toEqual(
      pulls.map((p) => p.jobId),
    );
  });
});
```

- [ ] **Step 2: Test tick** trong `tick.spec.ts`. Đổi `describe("createMmpHotTick")` thành
  `describe("createMmpTodayTick")`: mọi test về `syncApps`/`pendingTokens`/`onTokensMatched` giữ nguyên nội dung, chỉ đổi
  hàm. Riêng test đầu đổi kỳ vọng (`NOW` = 19:00Z = 02:00 UTC+7, tick đầu giờ):

```ts
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 1 });
    expect(pulls.enqueued[0]?.map((pull) => [pull.data.kind, pull.data.accountIds])).toEqual([
      ["cohort", [ANDROID_TOKEN, IOS_TOKEN].sort()],
    ]);
```

Thêm `describe("createMmpHotTick")` mới:

```ts
describe("createMmpHotTick", () => {
  it("enqueues SKAN and the by-country pulls, and never matches tokens", async () => {
    const pulls = new RecordingPullEnqueuer();
    const tick = createMmpHotTick({
      apps: new MemoryApps(APPS),
      credentials: new MemoryCredentials("api-token"),
      pulls,
      clock: () => NOW,
    });
    expect(await tick()).toEqual({ status: "planned", apps: 2, jobs: 3 });
    expect(pulls.enqueued[0]?.map((pull) => pull.data.kind)).toEqual(["skan", "cohort_country", "cohort_country"]);
  });
});
```

Trong `queue-registry.spec.ts`, kiểm tra `queueDefinition("mmp-today").schedule` là `{ type: "every", everyMs: 900000 }`
và `mmp-hot` là `3600000`. Trong `backlog-gate.spec.ts`: `laneOf({ queue: "mmp-today", kind: "cohort", date: today }, now)`
trả `"fresh"`. Trong `start.spec.ts`/`ingestion-host.spec.ts`: danh sách worker có thêm `"mmp-today"`.

- [ ] **Step 3: Chạy, xác nhận fail**

Run: `pnpm --filter @adintel/workers test -- src/pullers/adjust src/runtime src/ingestion-host.spec.ts`
Expected: FAIL

- [ ] **Step 4: Code**

`queue-registry.ts`:

```ts
  // Adjust today, on its own queue so a slow by-country pull on mmp-hot never holds it back. Its first tick of an hour
  // also reads T-1..T-7 (see planMmpToday).
  { name: "mmp-today", schedule: { type: "every", everyMs: 15 * MINUTE_MS }, priority: PRIORITY_CRITICAL },
  { name: "mmp-hot", schedule: { type: "every", everyMs: HOUR_MS }, priority: PRIORITY_HOT },
```

`plan.ts` (thay `planMmpHot` cũ):

```ts
const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

// UTC+7 is a whole number of hours from UTC, so the first quarter of a UTC hour is the first quarter of the local one.
function isFirstQuarterOfHour(now: Date): boolean {
  return now.getTime() % HOUR_MS < QUARTER_MS;
}

// mmp-today: the D0 of today's installs moves all day, so today is read every 15 minutes. D1/D3/D7 of the last week
// grow by the day, so T-1..T-7 ride along on the first tick of each hour in the same call instead of a call of their own.
export function planMmpToday(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const range = { from: isFirstQuarterOfHour(now) ? addDays(date, -MMP_HOT_DEPTH_DAYS) : date, to: date };
  const slot = reportingQuarterBucket(now);
  return groupApps(apps, "cohort", daysIn(range)).map((group) =>
    groupPull(group, "cohort", range, "mmp_hot", (id) => `adjust-mmp-today-${id}-cohort-${slot}`),
  );
}

// mmp-hot, once an hour: SKAN postbacks land 24 to 72 hours late, so an hourly read loses nothing; the cohort by
// country multiplies the rows and stays hourly as before.
export function planMmpHot(apps: readonly AdjustTrackedApp[], now: Date): PlannedPull[] {
  const date = reportingDay(now);
  const range = { from: addDays(date, -MMP_HOT_DEPTH_DAYS), to: date };
  const hour = reportingHourBucket(now);
  const ios = apps.filter((app) => app.os === "ios");
  const skan = groupApps(ios, "skan", daysIn(range)).map((group) =>
    groupPull(group, "skan", range, "mmp_hot", (id) => `adjust-mmp-hot-${id}-skan-${hour}`),
  );
  return [...skan, ...planMmpHotCountry(apps, now)];
}
```

Xoá `kindsOf` nếu không còn ai dùng.

`tick.ts`: đổi tên `MmpHotTickDeps` → `MmpTodayTickDeps`, `createMmpHotTick` cũ → `createMmpTodayTick` với
`const pulls = planMmpToday(apps, now);`. Thêm:

```ts
export interface MmpHotTickDeps {
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  pulls: PullEnqueuer;
  clock?: () => Date;
}

// Once an hour: SKAN and the cohort by country of T-7..T-0. Token matching stays on mmp-today, which ticks every 15
// minutes, so a new token still starts Cohort Maturity within a quarter of an hour.
export function createMmpHotTick(deps: MmpHotTickDeps): () => Promise<TickOutcome> {
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const tracked = await trackedAppsOf({ apps: deps.apps, credentials: deps.credentials });
    if ("skipped" in tracked) return tracked.skipped;
    const pulls = planMmpHot(tracked.apps, clock());
    await deps.pulls.enqueue(pulls);
    return { status: "planned", apps: tracked.apps.length, jobs: pulls.length };
  };
}
```

`start.ts`: worker `mmp-today` nhận `{ pull, tick: createMmpTodayTick({ …toàn bộ deps của mmp-hot cũ…, pulls: new
BullPullEnqueuer(deps.runtime.queue("mmp-today")) }) }`. Worker `mmp-hot` nhận `{ pull, tick: createMmpHotTick({ apps,
credentials, pulls: new BullPullEnqueuer(deps.runtime.queue("mmp-hot")), ...clock }) }`. Thêm `mmpToday` vào
`AdjustPullers` và object trả về; sửa comment đầu hàm (3 queue).

`ingestion-host.ts`: `workers.push(adjust.mmpToday, adjust.mmpHot, adjust.cohortMaturity);`

`backlog-gate.ts`, trong `laneOf` ngay sau dòng `BULK_QUEUES`:

```ts
  if (input.queue === "mmp-today") return "fresh";
```

- [ ] **Step 5: Chạy lại**

Run: `pnpm --filter @adintel/workers test -- src/pullers/adjust src/runtime src/ingestion-host.spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add Backend/apps/workers/src
git commit -m "feat(workers): pull Adjust today every 15 minutes and the rest of the week hourly"
```

---

### Task 8: Kiểm tra toàn bộ và chạy thử local

- [ ] **Step 1:** Trong `Backend/`: `pnpm --filter @adintel/workers typecheck && pnpm --filter @adintel/workers test`,
  rồi `pnpm lint` (`eslint . --max-warnings 0`). Expected: không lỗi, không warning.
- [ ] **Step 2:** Chạy workers với Redis và Postgres local (`docker compose up -d` trong `Backend/`, rồi
  `pnpm --filter @adintel/workers start` sau khi build). Log `ingestion pipeline started` phải liệt kê 15 queue:
  13 queue cũ cộng `mmp-today`, `reconciliation`, `reconcile-requests`.
- [ ] **Step 3:** Xác nhận repeat schedule trong Redis local bằng script Node tạm (không commit):

```js
import { Queue } from "bullmq";
import { Redis } from "ioredis";
const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
for (const name of ["delivery-today", "delivery-hot", "mmp-today", "mmp-hot", "reconciliation", "reconcile-requests"]) {
  const queue = new Queue(name, { connection });
  console.log(name, JSON.stringify(await queue.getJobSchedulers()));
  await queue.close();
}
await connection.quit();
```

  Expected: `delivery-hot` every 3600000, `mmp-today` every 900000, `mmp-hot` every 3600000, `reconciliation` cron
  `0 3 * * *`, `reconcile-requests` every 60000.
- [ ] **Step 4:** Để chạy 1 giờ, đếm job đã xong của mỗi queue (`queue.getJobCounts()`). So với bảng "Con số mục tiêu"
  (chia 24). Chênh quá 20% thì tìm nguyên nhân trước khi merge.
- [ ] **Step 5:** Không có commit ở task này, trừ khi phải sửa lỗi.

---

### Task 9: Tài liệu và ADR

**Files:**
- Create: `docs/adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md`
- Modify: `docs/how-it-works.md` (bảng queue quanh dòng 210–220, sơ đồ dòng ~750)
- Modify: `docs/specs/2026-12-13-adintel-mvp-design.md` (bảng 7.6 dòng ~318–320, bảng 8.2 dòng ~375)

- [ ] **Step 1: ADR 0017**, theo format các ADR trước. Nội dung: bối cảnh (T-1..T-7 đọc lại mỗi 15 phút là thừa,
  Adjust gọi 1 app/call nên ~35k call/ngày); quyết định (nhịp theo tuổi ngày: T-0 15 phút, T-1 1 giờ, T-2..T-7 4 giờ,
  T-8..T-30 4 giờ; `mmp-today` phương án B; gộp app theo ngân sách app-ngày); hệ quả (bảng con số; một nhóm bị Adjust
  từ chối thì gọi lại từng app; ghi chú việc 403 ở job 1 app vẫn đánh dấu cả credential bị từ chối, để xử lý sau).
- [ ] **Step 2:** Sửa bảng queue trong `how-it-works.md` và spec 8.2: `delivery-hot` 1 giờ (T-1 mỗi giờ, T-2..T-7 mỗi
  4 giờ), thêm `mmp-today` 15 phút (T-0, tick đầu giờ T-7..T-0), `mmp-hot` 1 giờ (SKAN + by-country). Spec 7.6: dòng
  "Hot và MMP Hot cùng phủ 7 ngày đầu với nhịp 15 phút" sửa theo nhịp mới và dẫn link ADR 0017. Sơ đồ mermaid đổi chữ
  "delivery-hot, mmp-hot mỗi 15 phút" thành "delivery-today, mmp-today mỗi 15 phút; delivery-hot, mmp-hot mỗi giờ".
- [ ] **Step 3: Commit**

```bash
git add docs/adr/0017-pull-cadence-by-day-age-and-adjust-app-groups.md docs/how-it-works.md \
  docs/specs/2026-12-13-adintel-mvp-design.md
git commit -m "docs: record the pull cadence by day age and Adjust app groups"
```

---

## Rủi ro và cách kiểm soát

| Rủi ro | Kiểm soát |
|---|---|
| Adjust từ chối cả nhóm vì 1 app | Gọi lại từng app (Task 6), chỉ bỏ app bị từ chối; credential chỉ bị đánh dấu khi mọi app đều bị từ chối |
| Call gộp chậm, chạm timeout 60 giây | Ngân sách app-ngày theo kind, đo ở Task 0; by-country mặc định vẫn 1 app |
| Job cũ trong Redis lúc deploy không có `accountIds` | Handler mặc định `[accountId]` (test "queued before groups existed") |
| Repeat 15 phút cũ của `mmp-hot` còn sót | `upsertJobScheduler` cùng id `mmp-hot-schedule` sẽ ghi đè thành 1 giờ khi worker khởi động |
| Mất tick đầu giờ (worker restart đúng :00) | T-1..T-7 trễ 1 giờ; `gap-recovery` (delivery) và `cohort-maturity` (Adjust) vẫn bù; giống hành vi `delivery-hot` hiện tại |
| Reconcile lần đầu đẩy nhiều job | Bị giới hạn bởi cửa sổ T-0..T-30 và dedupe id; theo dõi ở Task 8 |
