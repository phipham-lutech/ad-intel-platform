#!/usr/bin/env node
// Compares the cost the project holds with what each platform reports for the same Ad Account and day.
// Read-only on both sides: one insights/report query per Ad Account, and a SELECT on fact_delivery_hourly.
// Usage: node scripts/dev-reconcile-cost.mjs [--platform meta,tiktok,google] [--days 2] [--concurrency 6] [--sample 8]
// --end-offset N ends the window N days before today (1 = yesterday, a day that has closed).
// --sample N draws random Ad Accounts until N per platform have Spend on either side, then compares Spend, impressions
// and clicks per account and day. Exits 1 when a number is off, a day was never loaded, a call failed or a platform has
// no account to compare.
// Credentials are decrypted in memory only and never printed. Local development only.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";

const backend = new URL("..", import.meta.url).pathname;
const env = Object.fromEntries(
  readFileSync(join(backend, ".env"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_0-9]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL is not local");

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const platforms = opt("platform", "meta,tiktok,google").split(",");
const days = Number(opt("days", "2"));
const concurrency = Number(opt("concurrency", "6"));
const sample = Number(opt("sample", "0"));
const endOffset = Number(opt("end-offset", "0"));

if (![days, concurrency].every((value) => value >= 1) || !(sample >= 0) || !(endOffset >= 0)) {
  throw new Error("--days, --concurrency, --sample and --end-offset take a number");
}

const req = createRequire(join(backend, "apps/workers/package.json"));
const { Client } = req("pg");
const { SecretCipher, GraphApiClient, TiktokClient, GoogleAdsClient, GoogleTokenProvider } =
  req("@adintel/platform-clients");

const vnDay = (offset) => new Date(Date.now() + 7 * 3600000 - offset * 86400000).toISOString().slice(0, 10);
const until = vnDay(endOffset);
const since = vnDay(endOffset + days - 1);
const UTC7 = new Set([
  "Asia/Ho_Chi_Minh",
  "Asia/Saigon",
  "Asia/Phnom_Penh",
  "Asia/Bangkok",
  "Asia/Jakarta",
  "Asia/Vientiane",
]);

const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();
const cipher = new SecretCipher(env.CREDENTIAL_ENCRYPTION_KEY);

const allAccounts = (
  await db.query(
    `SELECT a.platform_code, a.external_id, a.timezone, a.currency, a.credential_id::text AS credential_id,
            c.secret_enc, c.meta
     FROM ad_accounts a JOIN credentials c ON c.id = a.credential_id AND c.status = 'active'
     WHERE a.is_tracked AND a.platform_status <> 'inactive' AND a.platform_code = ANY($1) ORDER BY 1, 2`,
    [platforms],
  )
).rows;

const shuffled = (list) =>
  list
    .map((item) => [Math.random(), item])
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);

const METRICS = ["spend", "impressions", "clicks"];
const totals = (row) => Object.fromEntries(METRICS.map((metric) => [metric, Number(row[metric] ?? 0)]));
const NOTHING = totals({});

const mine = new Map();
for (const row of (
  await db.query(
    `SELECT a.platform_code, a.external_id, f.reporting_date::text AS day, sum(f.spend_original) AS spend,
            sum(f.impressions) AS impressions, sum(f.all_clicks) AS clicks
     FROM fact_delivery_hourly f
     JOIN campaigns c ON c.id = f.campaign_id JOIN ad_accounts a ON a.id = c.ad_account_id
     WHERE f.reporting_date BETWEEN $1 AND $2 GROUP BY 1, 2, 3`,
    [since, until],
  )
).rows) {
  mine.set(`${row.platform_code}|${row.external_id}|${row.day}`, totals(row));
}

// An Ad Account day is comparable once data-core has written it: at least one ok delivery hour and none still pending.
const landed = new Set(
  (
    await db.query(
      `SELECT a.platform_code, a.external_id, w.reporting_date::text AS day
       FROM ingestion_watermarks w JOIN ad_accounts a ON a.id = w.ad_account_id
       WHERE w.kind = 'delivery' AND w.reporting_date BETWEEN $1 AND $2
       GROUP BY 1, 2, 3
       HAVING count(*) FILTER (WHERE w.status = 'ok') > 0 AND count(*) FILTER (WHERE w.status = 'pending') = 0`,
      [since, until],
    )
  ).rows.map((row) => `${row.platform_code}|${row.external_id}|${row.day}`),
);

async function pool(items, worker) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < items.length) {
        const item = items[next++];
        try {
          results.push(await worker(item));
        } catch (error) {
          results.push({ account: item, error: String(error?.message ?? error).slice(0, 160) });
        }
      }
    }),
  );
  return results;
}

const secretOf = (account) => cipher.decrypt(account.secret_enc);
const graph = new GraphApiClient();
const tiktok = new TiktokClient();
const googleTokens = new GoogleTokenProvider();

const HOURLY = "hourly_stats_aggregated_by_advertiser_time_zone";

// The Reporting Date (UTC+7) of an hour given in the time zone of the account.
function reportingDay(day, hour, timeZone) {
  const asUtc = Date.parse(`${day}T${hour}:00:00Z`);
  const offsetAt = (instant) => {
    const local = new Date(instant).toLocaleString("sv-SE", { timeZone }).replace(" ", "T");
    return Date.parse(`${local}Z`) - instant;
  };
  const instant = asUtc - offsetAt(asUtc - offsetAt(asUtc));
  return new Date(instant + 7 * 3600000).toISOString().slice(0, 10);
}

// The day of an account outside UTC+7 is not a Reporting Date, so its hours are read and added up again. One more day
// on each side covers every time zone.
function metaHourly(account) {
  if (UTC7.has(account.timezone)) return null;
  const time_range = JSON.stringify({ since: vnDay(endOffset + days), until: vnDay(endOffset - 1) });
  return { time_range, breakdowns: HOURLY, limit: "5000" };
}

function byReportingDay(rows, timeZone) {
  const sums = new Map();
  for (const row of rows) {
    const day = reportingDay(row.date_start, row[HOURLY].slice(0, 2), timeZone);
    const sum = sums.get(day) ?? { day, ...NOTHING };
    for (const [metric, value] of Object.entries(totals(row))) sum[metric] += value;
    sums.set(day, sum);
  }
  return [...sums.values()].filter((row) => row.day >= since && row.day <= until);
}

async function metaSpend(account) {
  const secret = JSON.parse(secretOf(account));
  const id = account.external_id.replace(/^act_/, "");
  const hourly = sample > 0 ? metaHourly(account) : null;
  const body = await graph.get(
    `act_${id}/insights`,
    {
      fields: "spend,impressions,clicks",
      level: "account",
      time_increment: "1",
      time_range: JSON.stringify({ since, until }),
      ...hourly,
    },
    { token: secret.access_token, appId: account.meta.app_id, appSecret: secret.app_secret },
  );
  if (body.paging?.next) throw new Error("the report has more than one page");
  const rows = body.data ?? [];
  return hourly ? byReportingDay(rows, account.timezone) : rows.map((row) => ({ day: row.date_start, ...totals(row) }));
}

async function tiktokSpend(account) {
  const plain = secretOf(account);
  let token = plain;
  try {
    token = JSON.parse(plain).access_token ?? plain;
  } catch {
    // An older credential stores the bare access token, not JSON: keep the plain value.
  }
  const data = await tiktok.read(
    "report/integrated/get/",
    {
      advertiser_id: account.external_id,
      service_type: "AUCTION",
      report_type: "BASIC",
      data_level: "AUCTION_ADVERTISER",
      dimensions: JSON.stringify(["stat_time_day"]),
      metrics: JSON.stringify(METRICS),
      start_date: since,
      end_date: until,
      page_size: "1000",
    },
    token.trim(),
  );
  return (data.list ?? []).map((row) => ({
    day: String(row.dimensions.stat_time_day).slice(0, 10),
    ...totals(row.metrics),
  }));
}

async function googleSpend(account) {
  let parsed = JSON.parse(secretOf(account));
  const wrapped = typeof parsed.service_account_json === "string";
  const key = wrapped ? JSON.parse(parsed.service_account_json) : parsed;
  const login = String(parsed.login_customer_id ?? account.meta?.login_customer_id ?? "").replace(/\D/g, "");
  const developerToken = parsed.developer_token ?? account.meta?.developer_token;
  const client = new GoogleAdsClient({ tokens: googleTokens, ...(developerToken ? { developerToken } : {}) });
  const rows = await client.search(
    "reconcile",
    {
      clientEmail: key.client_email,
      privateKey: key.private_key,
      tokenUri: key.token_uri ?? "https://oauth2.googleapis.com/token",
    },
    {
      customerId: account.external_id.replace(/\D/g, ""),
      loginCustomerId: login,
      query:
        "SELECT segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks FROM customer " +
        `WHERE segments.date BETWEEN '${since}' AND '${until}'`,
    },
  );
  return rows.map((row) => ({
    day: row.segments.date,
    ...totals({ ...row.metrics, spend: Number(row.metrics.costMicros ?? 0) / 1e6 }),
  }));
}

const readers = { meta: metaSpend, tiktok: tiktokSpend, google: googleSpend };
const readAll = (list) =>
  pool(list, async (account) => ({ account, rows: await readers[account.platform_code](account) }));
const keyOf = (account, day) => `${account.platform_code}|${account.external_id}|${day}`;
const windowDays = Array.from({ length: days }, (_, index) => vnDay(endOffset + days - 1 - index));

// Whether an account ran is asked of both sides: picking by the project's own Spend would never draw an account whose
// data the project lacks.
const ran = ({ account, rows }) =>
  rows.some((row) => row.spend > 0) || windowDays.some((day) => (mine.get(keyOf(account, day))?.spend ?? 0) > 0);

// TikTok and Google are read by day only, so their accounts outside UTC+7 cannot be compared.
const canCompare = (account) => account.platform_code === "meta" || UTC7.has(account.timezone);

async function drawSample(platform) {
  const tracked = allAccounts.filter((account) => account.platform_code === platform);
  const queue = shuffled(tracked.filter(canCompare));
  const drawn = { platform, picked: [], idle: 0, failed: [], otherZone: tracked.length - queue.length };
  while (drawn.picked.length < sample && queue.length > 0) {
    for (const outcome of await readAll(queue.splice(0, sample - drawn.picked.length))) {
      if (outcome.error) drawn.failed.push(outcome);
      else if (ran(outcome)) drawn.picked.push(outcome);
      else drawn.idle += 1;
    }
  }
  return drawn;
}

// The project adds up ads by hour while the platform rounds once per account, hence the small allowance.
const isClose = (metric, theirs, ours) =>
  Math.abs(ours - theirs) <= Math.max(metric === "spend" ? 0.05 : 2, theirs * 0.005);

function printSample({ platform, picked, idle, failed, otherZone }) {
  let problems = failed.length;
  console.log(
    `\n${platform}: ${picked.length} accounts compared, ${idle} drawn without Spend, ${failed.length} failed`,
  );
  for (const { account, error } of failed) console.log(`  FAILED ${account.external_id}: ${error}`);
  if (otherZone > 0) console.log(`  ${otherZone} accounts left out: other time zone`);
  if (picked.length === 0) {
    console.log("  NOTHING TO COMPARE");
    problems += 1;
  }
  for (const { account, rows } of picked) {
    console.log(`  ${account.external_id} (${account.currency}, ${account.timezone})  platform / project`);
    for (const day of windowDays) {
      const theirs = rows.find((row) => row.day === day) ?? NOTHING;
      const ours = mine.get(keyOf(account, day)) ?? NOTHING;
      const off = METRICS.filter((metric) => !isClose(metric, theirs[metric], ours[metric]));
      let verdict = "OK";
      if (!landed.has(keyOf(account, day))) verdict = "NOT LOADED";
      else if (off.length > 0) verdict = `OFF ${off.join(", ")}`;
      if (verdict !== "OK") problems += 1;
      const pairs = METRICS.map((metric) => {
        const digits = metric === "spend" ? 2 : 0;
        return `${metric} ${theirs[metric].toFixed(digits)} / ${ours[metric].toFixed(digits)}`;
      });
      console.log(`    ${day}  ${pairs.join("  ")}  ${verdict}`);
    }
  }
  return problems;
}

if (sample > 0) {
  console.log(`Window ${since}..${until} (Asia/Ho_Chi_Minh), up to ${sample} random accounts per platform.`);
  if (endOffset === 0) console.log("Today is still open, so its numbers may differ; --end-offset 1 leaves it out.");
  const drawn = await Promise.all(platforms.map(drawSample));
  const problems = drawn.map(printSample).reduce((sum, count) => sum + count, 0);
  console.log(`\n${problems === 0 ? "ALL MATCH" : `${problems} PROBLEM(S)`}`);
  await db.end();
  process.exit(problems === 0 ? 0 : 1);
}

const outcomes = await readAll(allAccounts);

const lines = [
  ["platform", "account", "timezone", "currency", "day", "platform_spend", "project_spend", "diff", "tz_comparable"],
];
const failures = [];
let notLanded = 0;
const summary = new Map();
for (const outcome of outcomes) {
  const { account } = outcome;
  if (outcome.error) {
    failures.push(`${account.platform_code} ${account.external_id}: ${outcome.error}`);
    continue;
  }
  const byDay = new Map(outcome.rows.map((row) => [row.day, row.spend]));
  for (const day of new Set([
    ...byDay.keys(),
    ...[...mine.keys()]
      .filter((k) => k.startsWith(`${account.platform_code}|${account.external_id}|`))
      .map((k) => k.split("|")[2]),
  ])) {
    const theirs = byDay.get(day) ?? 0;
    const ours = mine.get(`${account.platform_code}|${account.external_id}|${day}`)?.spend ?? 0;
    if (!landed.has(`${account.platform_code}|${account.external_id}|${day}`)) {
      notLanded += 1;
      continue;
    }
    const comparable = UTC7.has(account.timezone);
    lines.push([
      account.platform_code,
      account.external_id,
      account.timezone,
      account.currency,
      day,
      theirs,
      ours,
      ours - theirs,
      comparable,
    ]);
    const key = `${account.platform_code}|${day}|${account.currency}`;
    const entry = summary.get(key) ?? { theirs: 0, ours: 0, n: 0, ok: 0, other: 0 };
    if (!comparable) {
      entry.other += 1;
    } else {
      entry.theirs += theirs;
      entry.ours += ours;
      entry.n += 1;
      if (Math.abs(ours - theirs) <= Math.max(0.01, theirs * 0.005)) entry.ok += 1;
    }
    summary.set(key, entry);
  }
}

console.log(`Window ${since}..${until} (Asia/Ho_Chi_Minh). Comparable = Ad Accounts in UTC+7 time zones.`);
for (const [key, e] of [...summary].sort()) {
  const [platform, day, currency] = key.split("|");
  const pct = e.theirs === 0 ? "n/a" : (((e.ours - e.theirs) / e.theirs) * 100).toFixed(2) + "%";
  console.log(
    `${platform} ${day} ${currency}: platform ${e.theirs.toFixed(2)} | project ${e.ours.toFixed(2)} | diff ${pct}`,
    `| ${e.ok}/${e.n} accounts within 0.5% (${e.other} other-tz skipped)`,
  );
}
const worst = lines
  .slice(1)
  .filter((l) => l[8])
  .sort((a, b) => Math.abs(b[7]) - Math.abs(a[7]))
  .slice(0, 10);
console.log("\nLargest account/day gaps (project - platform):");
for (const l of worst)
  console.log(`${l[0]} ${l[1]} ${l[4]} ${l[3]} platform ${Number(l[5]).toFixed(2)} project ${Number(l[6]).toFixed(2)}`);
console.log(`\nAccount-days skipped because data-core has not written them yet: ${notLanded}`);
console.log(`Accounts queried: ${allAccounts.length}, failed calls: ${failures.length}`);
for (const f of failures.slice(0, 8)) console.log("  " + f);
const csv = join(tmpdir(), `cost-reconcile-${Date.now()}.csv`);
writeFileSync(csv, lines.map((l) => l.join(",")).join("\n"));
console.log(`Full detail: ${csv}`);
await db.end();
