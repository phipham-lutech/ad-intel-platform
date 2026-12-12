import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const MIN_CASES = 12;
const REPORTING_ZONE = "Asia/Ho_Chi_Minh";
const HOUR_MS = 3600000;
const D_KEYS = ["d0", "d1", "d3", "d7", "d14", "d30"];
const REV_PREFIX = { ad_rev: "ad_revenue", iap_rev: "iap_revenue", sub_rev: "sub_revenue" };
const REQUIRED_CASES = [
  "meta-vnd-delivery-2345",
  "google-cost-micros",
  "adjust-null-vs-zero",
  "ios-skan-late-48h",
  "view-through-exceeds-clicks",
  "spend-revision-t5",
  "peer-group-under-5",
  "fatigued-three-days",
  "ad-account-timezone-offset",
  "provisional-fx-then-official",
  "campaign-without-app-id",
  "creative-platform-only",
  "dst-spring-forward-los-angeles",
  "dst-fall-back-los-angeles",
];
const KNOWN_INPUT = new Set([
  "context.json",
  "meta_insights.json",
  "google_search_response.json",
  "tiktok_report.json",
  "adjust_report.json",
  "adjust_skan_report.json",
  "adjust_creative_report.json",
  "spend_by_install_date.json",
  "daily_series.json",
  "evaluation_inputs.json",
  "formula_version.json",
  "fx_updated_event.json",
  "mapping_changed_event.json",
]);
const KNOWN_EXPECTED = new Set([
  "fact_delivery_hourly.json",
  "agg_app_hourly_spend.json",
  "cost_export_daily.json",
  "fact_cohort_daily.json",
  "fact_skan_daily.json",
  "derived_metrics.json",
  "spend_revisions.json",
  "revision_stability.json",
  "events.json",
  "cache_invalidations.json",
  "data_health_alerts.json",
  "velocity_acceleration.json",
  "evaluations.json",
  "label_history.json",
]);
const DECIMAL = /^-?\d+(\.\d+)?$/;
const DECIMAL_KEYS = new Set([
  "spend_original",
  "spend_usd",
  "fx_rate_applied",
  "old_spend_usd",
  "new_spend_usd",
  "revenue_estimated",
  "ad_rev",
  "iap_rev",
  "sub_rev",
  "spend_original_by_ccy",
  "value",
  "numerator",
  "denominator",
  "multiplier",
  "velocity",
  "acceleration",
  "score",
  "component_scores",
  "effective_weights",
  "adjustment_abs_usd",
  "spend_7d_usd",
  "revision_stability",
]);
const SYNTHETIC_ID_PREFIX = "9900000";
const SECRET_PATTERNS = [/EAA[A-Za-z0-9]{8,}/, /ya29\./, /eyJ[A-Za-z0-9_-]{10,}/, /AKIA[A-Z0-9]{8,}/, /Bearer\s/];

function metaInstalls(row, window) {
  const action = (row.actions ?? []).find((item) => item.action_type === "mobile_app_install");
  return action === undefined ? null : Number(action[window]);
}

const optionalInt = (value) => (value === undefined ? null : Number(value));

const SOURCES = {
  "meta_insights.json": (doc) =>
    doc.data.map((row) => ({
      date: row.date_start,
      hour: Number(/^(\d{2}):/.exec(row.hourly_stats_aggregated_by_advertiser_time_zone)[1]),
      adId: row.ad_id,
      campaignId: row.campaign_id,
      spend: scaled(row.spend),
      impressions: Number(row.impressions),
      linkClicks: Number(row.inline_link_clicks),
      allClicks: Number(row.clicks),
      ct: metaInstalls(row, "7d_click"),
      vt: metaInstalls(row, "1d_view"),
      hook: optionalInt(row.video_3_sec_watched_actions?.[0]?.value),
      plays: optionalInt(row.video_play_actions?.[0]?.value),
    })),
  "google_search_response.json": (doc) =>
    doc.results.map((row) => ({
      date: row.segments.date,
      hour: row.segments.hour,
      adId: row.adGroupAd.ad.id,
      campaignId: row.campaign.id,
      spend: { n: BigInt(row.metrics.costMicros), scale: 6 },
      impressions: Number(row.metrics.impressions),
      linkClicks: Number(row.metrics.clicks),
      allClicks: Number(row.metrics.clicks),
      ct: null,
      vt: null,
      hook: null,
      plays: null,
    })),
  "tiktok_report.json": (doc) =>
    doc.data.list.map((row) => {
      const [date, time] = row.dimensions.stat_time_hour.split(" ");
      return {
        date,
        hour: Number(time.slice(0, 2)),
        adId: row.dimensions.ad_id,
        campaignId: row.metrics.campaign_id,
        spend: scaled(row.metrics.spend),
        impressions: Number(row.metrics.impressions),
        linkClicks: Number(row.metrics.clicks),
        allClicks: Number(row.metrics.clicks),
        ct: null,
        vt: null,
        hook: optionalInt(row.metrics.video_watched_2s),
        plays: optionalInt(row.metrics.video_play_actions),
      };
    }),
};

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function caseSlugs() {
  return readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory() && existsSync(join(root, name, "input")))
    .sort();
}

function jsonIn(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

function stepsOf(dir) {
  const steps = readdirSync(dir)
    .filter((name) => /^step-\d+$/.test(name) && statSync(join(dir, name)).isDirectory())
    .sort();
  return steps.length > 0 ? steps : [""];
}

function layout(dir) {
  return new Map(stepsOf(dir).map((step) => [step, jsonIn(join(dir, step))]));
}

function allJson(dir) {
  const out = [];
  for (const [step, files] of layout(dir)) {
    for (const file of files) out.push({ step, file, path: join(dir, step, file) });
  }
  return out;
}

function stepJson(caseDir, side, step, file) {
  const path = join(caseDir, side, step, file);
  return existsSync(path) ? readJson(path) : null;
}

function walk(value, visit, path = []) {
  visit(value, path);
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, visit, [...path, String(index)]));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) walk(child, visit, [...path, key]);
  }
}

function scaled(text) {
  const [whole, fraction = ""] = String(text).split(".");
  return { n: BigInt(whole + fraction), scale: fraction.length };
}

function align(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return [a.n * 10n ** BigInt(scale - a.scale), b.n * 10n ** BigInt(scale - b.scale)];
}

function multiply(a, b) {
  return { n: a.n * b.n, scale: a.scale + b.scale };
}

function add(a, b) {
  const [x, y] = align(a, b);
  return { n: x + y, scale: Math.max(a.scale, b.scale) };
}

function sub(a, b) {
  return add(a, { n: -b.n, scale: b.scale });
}

function abs(a) {
  return { n: a.n < 0n ? -a.n : a.n, scale: a.scale };
}

function equalDecimal(a, b) {
  const [x, y] = align(a, b);
  return x === y;
}

function atLeast(a, b) {
  const [x, y] = align(scaled(a), scaled(b));
  return x >= y;
}

function sumDecimals(values) {
  return values.reduce((total, value) => add(total, value), scaled("0"));
}

function divideToScale4(a, b) {
  const exponent = 4 + b.scale - a.scale;
  const num = exponent >= 0 ? a.n * 10n ** BigInt(exponent) : a.n;
  const den = exponent >= 0 ? b.n : b.n * 10n ** BigInt(-exponent);
  assert.ok(num >= 0n && den > 0n, "divideToScale4 handles non-negative numerators and positive denominators only");
  return { n: (2n * num + den) / (2n * den), scale: 4, midpoint: 2n * (num % den) === den };
}

function readme() {
  return readFileSync(join(root, "README.md"), "utf8");
}

function readmeSection(slug) {
  const lines = readme().split("\n");
  const start = lines.findIndex((line) => line.trim() === `### ${slug}`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,3} /.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

function zonedParts(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  }).formatToParts(new Date(instantMs));
  const get = (type) => parts.find((part) => part.type === type).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

function instantsForLocalHour(timeZone, localDate, localHour) {
  const center = Date.parse(`${localDate}T00:00:00Z`);
  const hits = [];
  for (let ms = center - 48 * HOUR_MS; ms <= center + 72 * HOUR_MS; ms += HOUR_MS) {
    const parts = zonedParts(ms, timeZone);
    if (parts.date === localDate && parts.hour === localHour) hits.push(ms);
  }
  return hits;
}

function expectedFx(context, currency, reportingDate) {
  if (currency === "USD") return { rate: "1", provisional: false };
  const rates = context.fx_rates
    .filter((rate) => rate.source_currency === currency && rate.target_currency === "USD")
    .sort((a, b) => a.rate_date.localeCompare(b.rate_date));
  const exact = rates.find((rate) => rate.rate_date === reportingDate);
  if (exact) return { rate: exact.rate, provisional: false };
  const earlier = rates.filter((rate) => rate.rate_date < reportingDate).at(-1);
  return earlier ? { rate: earlier.rate, provisional: true } : null;
}

function checkStrings(value, where) {
  walk(value, (node) => {
    if (typeof node === "number") {
      assert.ok(Number.isInteger(node), `${where}: fractional JSON number ${node}, use a decimal string`);
      return;
    }
    if (typeof node !== "string") return;
    assert.ok(!node.includes("@"), `${where}: string contains "@": ${node}`);
    assert.ok(!/https?:\/\//.test(node), `${where}: string contains a URL: ${node}`);
    for (const pattern of SECRET_PATTERNS) {
      assert.ok(!pattern.test(node), `${where}: string looks like a credential: ${node}`);
    }
    for (const run of node.match(/\d{10,}/g) ?? []) {
      assert.ok(run.startsWith(SYNTHETIC_ID_PREFIX), `${where}: digit run ${run} is outside the synthetic id block`);
    }
    if (/^com\.[a-z0-9_.]+$/.test(node)) {
      assert.ok(node.startsWith("com.example."), `${where}: bundle id ${node} is not com.example.*`);
    }
  });
}

function checkDecimalKeys(value, where) {
  const isDecimalOrNull = (node) => node === null || (typeof node === "string" && DECIMAL.test(node));
  walk(value, (node, path) => {
    if (node === null || typeof node !== "object" || Array.isArray(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if (!DECIMAL_KEYS.has(key)) continue;
      const here = `${where} ${[...path, key].join(".")}`;
      if (child !== null && typeof child === "object" && !Array.isArray(child)) {
        for (const [inner, leaf] of Object.entries(child)) {
          assert.ok(isDecimalOrNull(leaf), `${here}.${inner}: expected decimal string or null, got ${leaf}`);
        }
      } else {
        assert.ok(isDecimalOrNull(child), `${here}: expected decimal string or null, got ${child}`);
      }
    }
  });
}

function checkFactRows(rows, context, where) {
  assert.ok(context?.ad_account, `${where}: the step needs input context.json with ad_account`);
  const seen = new Set();
  const campaigns = new Map(context.campaigns.map((campaign) => [campaign.external_id, campaign]));
  for (const [index, row] of rows.entries()) {
    const label = `${where} row ${index}`;
    assert.ok(Number.isInteger(row.reporting_hour) && row.reporting_hour >= 0 && row.reporting_hour <= 23, label);
    const key = `${row.reporting_date}|${row.reporting_hour}|${row.platform_code}|${row.ad_external_id}`;
    assert.ok(!seen.has(key), `${label}: duplicate primary key ${key}`);
    seen.add(key);
    assert.equal(row.platform_code, context.ad_account.platform_code, `${label}: platform_code`);
    assert.equal(row.app_bundle_id === null, row.os === null, `${label}: app_bundle_id and os must be null together`);
    const campaign = campaigns.get(row.campaign_external_id);
    assert.ok(campaign, `${label}: campaign ${row.campaign_external_id} is not in context.json`);
    assert.equal(row.app_bundle_id, campaign.app_bundle_id, `${label}: app_bundle_id differs from context`);
    assert.equal(row.os, campaign.os, `${label}: os differs from context`);
    assert.equal(row.original_currency, context.ad_account.currency, `${label}: original_currency`);
    const fx = expectedFx(context, row.original_currency, row.reporting_date);
    assert.ok(fx, `${label}: context.json has no usable FX rate`);
    assert.ok(equalDecimal(scaled(row.fx_rate_applied), scaled(fx.rate)), `${label}: fx_rate_applied`);
    assert.equal(row.fx_provisional, fx.provisional, `${label}: fx_provisional`);
    const quotient = divideToScale4(scaled(row.spend_original), scaled(row.fx_rate_applied));
    assert.ok(!quotient.midpoint, `${label}: spend_usd sits on a rounding midpoint, pick other inputs`);
    assert.ok(equalDecimal(quotient, scaled(row.spend_usd)), `${label}: spend_usd is not round4(original / rate)`);
  }
}

function checkHourMapping(slug, caseDir) {
  for (const step of stepsOf(join(caseDir, "input"))) {
    const context = stepJson(caseDir, "input", step, "context.json");
    const expected = stepJson(caseDir, "expected", step, "fact_delivery_hourly.json");
    const sourceName = Object.keys(SOURCES).find((name) => existsSync(join(caseDir, "input", step, name)));
    if (!context || !expected || !sourceName) continue;
    const source = SOURCES[sourceName](stepJson(caseDir, "input", step, sourceName));
    const timeZone = context.ad_account.timezone;
    assert.equal(expected.length, source.length, `${slug}/${step}: expected rows and source rows differ in count`);
    const occurrences = new Map();
    const instants = [];
    for (const [index, src] of source.entries()) {
      const label = `${slug}/${step} source row ${index} (${src.date} h${src.hour})`;
      const labelKey = `${src.adId}|${src.date}|${src.hour}`;
      const occurrence = occurrences.get(labelKey) ?? 0;
      occurrences.set(labelKey, occurrence + 1);
      const instant = instantsForLocalHour(timeZone, src.date, src.hour)[occurrence];
      assert.ok(instant !== undefined, `${label}: occurrence ${occurrence + 1} does not exist in ${timeZone}`);
      const target = zonedParts(instant, REPORTING_ZONE);
      const row = expected[index];
      assert.equal(row.reporting_date, target.date, `${label}: reporting_date`);
      assert.equal(row.reporting_hour, target.hour, `${label}: reporting_hour`);
      assert.equal(row.ad_external_id, src.adId, `${label}: ad_external_id`);
      assert.equal(row.campaign_external_id, src.campaignId, `${label}: campaign_external_id`);
      assert.ok(equalDecimal(scaled(row.spend_original), src.spend), `${label}: spend_original differs from source`);
      for (const [column, field] of [
        ["impressions", "impressions"],
        ["link_clicks", "linkClicks"],
        ["all_clicks", "allClicks"],
        ["click_through_installs", "ct"],
        ["view_through_installs", "vt"],
        ["hook_views", "hook"],
        ["video_plays", "plays"],
      ]) {
        assert.equal(row[column], src[field], `${label}: ${column}`);
      }
      instants.push(instant);
    }
    if (slug.startsWith("dst-")) {
      const sorted = [...instants].sort((a, b) => a - b);
      sorted.slice(1).forEach((ms, index) => {
        assert.equal(ms - sorted[index], HOUR_MS, `${slug}/${step}: gap or overlap in the UTC+7 hour sequence`);
      });
    }
  }
}

function rollupKey(row) {
  return [row.reporting_date, row.reporting_hour, row.app_bundle_id, row.os, row.platform_code].join("|");
}

function checkAggregate(facts, agg, where) {
  const groups = new Map();
  for (const row of facts) {
    if (row.app_bundle_id === null) continue;
    const group = groups.get(rollupKey(row)) ?? { usd: scaled("0"), byCcy: new Map(), impressions: 0, clicks: 0 };
    group.usd = add(group.usd, scaled(row.spend_usd));
    const ccyTotal = group.byCcy.get(row.original_currency) ?? scaled("0");
    group.byCcy.set(row.original_currency, add(ccyTotal, scaled(row.spend_original)));
    group.impressions += row.impressions;
    group.clicks += row.link_clicks;
    groups.set(rollupKey(row), group);
  }
  assert.equal(agg.length, groups.size, `${where}: rollup row count differs from grouped facts`);
  for (const row of agg) {
    const key = rollupKey(row);
    const group = groups.get(key);
    assert.ok(group, `${where}: rollup row ${key} has no facts`);
    assert.ok(equalDecimal(scaled(row.spend_usd), group.usd), `${where} ${key}: spend_usd`);
    assert.deepEqual(Object.keys(row.spend_original_by_ccy).sort(), [...group.byCcy.keys()].sort(), `${where} ${key}`);
    for (const [ccy, total] of group.byCcy) {
      assert.ok(equalDecimal(scaled(row.spend_original_by_ccy[ccy]), total), `${where} ${key}: ${ccy} total`);
    }
    assert.equal(row.impressions, group.impressions, `${where} ${key}: impressions`);
    assert.equal(row.link_clicks, group.clicks, `${where} ${key}: link_clicks`);
  }
}

function checkCostExport(rows, agg, where) {
  const byDate = new Map();
  for (const row of agg) {
    byDate.set(row.reporting_date, add(byDate.get(row.reporting_date) ?? scaled("0"), scaled(row.spend_usd)));
  }
  assert.equal(rows.length, byDate.size, `${where}: one row per reporting date with spend`);
  for (const row of rows) {
    assert.ok(byDate.has(row.date), `${where}: ${row.date} has no rollup rows`);
    assert.ok(equalDecimal(scaled(row.spend_usd), byDate.get(row.date)), `${where} ${row.date}: spend_usd`);
  }
}

function checkDerived(rows, where) {
  const states = new Set(["value", "pending", "undefined"]);
  for (const [index, row] of rows.entries()) {
    const label = `${where} row ${index} (${row.subject} ${row.metric})`;
    assert.ok(states.has(row.state), `${label}: unknown state ${row.state}`);
    assert.equal(row.value === null, row.state !== "value", `${label}: value must be null unless state is "value"`);
    if (row.numerator === null || row.denominator === null) {
      assert.equal(row.state, "pending", `${label}: a Pending input must give a Pending result`);
      continue;
    }
    if (scaled(row.denominator).n === 0n) {
      assert.equal(row.state, "undefined", `${label}: a zero denominator must give an undefined result`);
      continue;
    }
    assert.equal(row.state, "value", `${label}: both inputs are known, state must be "value"`);
    const quotient = divideToScale4(multiply(scaled(row.numerator), scaled(row.multiplier)), scaled(row.denominator));
    assert.ok(!quotient.midpoint, `${label}: sits on a rounding midpoint, pick other inputs`);
    assert.ok(equalDecimal(quotient, scaled(row.value)), `${label}: value is not round4(numerator x multiplier / den)`);
    if (row.metric === "ct_cvr") assert.ok(atLeast("100", row.value), `${label}: CT CVR above 100`);
  }
}

function checkVelocity(rows, series, where) {
  const metrics = new Set(rows.map((row) => row.metric));
  assert.ok(metrics.size > 0, `${where}: no rows`);
  for (const metric of metrics) {
    const mine = rows.filter((row) => row.metric === metric);
    assert.equal(mine.length, series.length, `${where} ${metric}: one row per series day expected`);
    const velocities = [];
    for (const [index, row] of mine.entries()) {
      const label = `${where} ${metric} ${row.date}`;
      assert.equal(row.date, series[index].date, `${label}: date order`);
      assert.ok(equalDecimal(scaled(row.value), scaled(series[index][metric])), `${label}: value`);
      const velocity = index === 0 ? null : sub(scaled(series[index][metric]), scaled(series[index - 1][metric]));
      velocities.push(velocity);
      const acceleration = index < 2 ? null : sub(velocity, velocities[index - 1]);
      for (const [name, wanted] of [
        ["velocity", velocity],
        ["acceleration", acceleration],
      ]) {
        if (wanted === null) assert.equal(row[name], null, `${label}: ${name} must be null`);
        else assert.ok(equalDecimal(scaled(row[name]), wanted), `${label}: ${name}`);
      }
    }
  }
}

function checkRevisionStability(rows, revisions, facts, where) {
  for (const row of rows) {
    const mine = revisions.filter((revision) => revision.ad_account_external_id === row.ad_account_external_id);
    const adjustment = sumDecimals(mine.map((r) => abs(sub(scaled(r.new_spend_usd), scaled(r.old_spend_usd)))));
    assert.ok(equalDecimal(scaled(row.adjustment_abs_usd), adjustment), `${where}: adjustment_abs_usd`);
    const spend = sumDecimals(facts.map((fact) => scaled(fact.spend_usd)));
    assert.ok(equalDecimal(scaled(row.spend_7d_usd), spend), `${where}: spend_7d_usd`);
    const share = divideToScale4(multiply(adjustment, scaled("100")), spend);
    assert.ok(!share.midpoint, `${where}: sits on a rounding midpoint`);
    const stability = sub(scaled("100"), share);
    const clamped = stability.n < 0n ? scaled("0") : stability;
    assert.ok(equalDecimal(scaled(row.revision_stability), clamped), `${where}: revision_stability`);
  }
}

function checkSpendRevisions(revisions, before, after, where) {
  const sumByDay = (facts) => {
    const byDay = new Map();
    for (const fact of facts) {
      byDay.set(fact.reporting_date, add(byDay.get(fact.reporting_date) ?? scaled("0"), scaled(fact.spend_usd)));
    }
    return byDay;
  };
  const oldDays = sumByDay(before);
  const newDays = sumByDay(after);
  const changed = [...newDays].filter(([day, total]) => oldDays.has(day) && !equalDecimal(oldDays.get(day), total));
  assert.equal(revisions.length, changed.length, `${where}: one revision per changed reporting date`);
  for (const [day, total] of changed) {
    const row = revisions.find((revision) => revision.reporting_date === day);
    assert.ok(row, `${where}: no revision for ${day}`);
    assert.ok(equalDecimal(scaled(row.old_spend_usd), oldDays.get(day)), `${where} ${day}: old_spend_usd`);
    assert.ok(equalDecimal(scaled(row.new_spend_usd), total), `${where} ${day}: new_spend_usd`);
  }
}

function checkCohort(rows, report, context, where) {
  assert.equal(rows.length, report.rows.length, `${where}: row count differs from the Adjust report`);
  const missing = (value) => value === undefined || value === null;
  for (const src of report.rows) {
    const label = `${where} ${src.day} ${src.campaign_id_network}`;
    const campaign = context.campaigns.find((item) => item.external_id === src.campaign_id_network);
    assert.ok(campaign, `${label}: campaign is not in context.json`);
    const row = rows.find((r) => r.install_date === src.day && r.campaign_external_id === src.campaign_id_network);
    assert.ok(row, `${label}: no expected cohort row`);
    assert.equal(row.app_bundle_id, campaign.app_bundle_id, `${label}: app_bundle_id`);
    assert.equal(row.os, campaign.os, `${label}: os`);
    assert.equal(row.is_skan, false, `${label}: is_skan`);
    assert.equal(row.creative_external_id, null, `${label}: creative_external_id`);
    for (const [column, field] of [
      ["attributed_installs", "installs"],
      ["mmp_clicks", "clicks"],
      ["mmp_impressions", "impressions"],
    ]) {
      const expected = missing(src[field]) ? null : Number(src[field]);
      assert.equal(row[column], expected, `${label}: ${column} (absent or null in the source is Pending)`);
    }
    for (const [column, prefix] of Object.entries(REV_PREFIX)) {
      assert.deepEqual(Object.keys(row[column]), D_KEYS, `${label}: ${column} keys`);
      for (const key of D_KEYS) {
        const value = src[`${prefix}_${key}`];
        if (missing(value)) assert.equal(row[column][key], null, `${label}: ${column}.${key} must be Pending`);
        else assert.ok(equalDecimal(scaled(row[column][key]), scaled(value)), `${label}: ${column}.${key}`);
      }
    }
  }
}

function checkSkan(rows, report, context, where) {
  const groups = new Map();
  for (const src of report.rows) {
    const key = `${src.day}|${src.campaign_id_network}`;
    const group = groups.get(key) ?? { installs: 0, values: {}, revenue: scaled("0") };
    group.installs += Number(src.skad_installs);
    group.values[src.conversion_value] = (group.values[src.conversion_value] ?? 0) + Number(src.skad_installs);
    group.revenue = add(group.revenue, scaled(src.skad_revenue));
    groups.set(key, group);
  }
  assert.equal(rows.length, groups.size, `${where}: one row per (postback day, campaign)`);
  for (const row of rows) {
    const key = `${row.postback_date}|${row.campaign_external_id}`;
    const group = groups.get(key);
    assert.ok(group, `${where} ${key}: no SKAN source rows`);
    const campaign = context.campaigns.find((item) => item.external_id === row.campaign_external_id);
    assert.equal(row.app_bundle_id, campaign.app_bundle_id, `${where} ${key}: app_bundle_id`);
    assert.equal(row.installs, group.installs, `${where} ${key}: installs`);
    assert.deepEqual(row.conversion_values, group.values, `${where} ${key}: conversion_values`);
    assert.ok(equalDecimal(scaled(row.revenue_estimated), group.revenue), `${where} ${key}: revenue_estimated`);
    assert.equal(row.estimated, true, `${where} ${key}: SKAN rows are flagged estimated`);
  }
}

function gatesOf(input, thresholds) {
  return {
    g1_days: input.active_days >= thresholds.winner_min_days,
    g2_spend: atLeast(input.spend_usd, thresholds.winner_min_spend_usd),
    g3_installs: input.installs >= thresholds.winner_min_installs,
    g4_trust:
      atLeast(input.coverage, thresholds.min_coverage) &&
      atLeast(input.data_trust, thresholds.min_data_trust) &&
      !input.has_pending,
    g5_stability: atLeast(input.good_time_ratio, thresholds.min_good_time_ratio),
  };
}

function fatigueSignals(series) {
  const none = { negative3: false, nonNegative3: false, spendNotDecreasing: false };
  if (!series || series.length < 5) return none;
  const values = series.map((day) => scaled(day.roas_d7));
  const velocity = values.slice(1).map((value, index) => sub(value, values[index]));
  const acceleration = velocity.slice(1).map((value, index) => sub(value, velocity[index]));
  const last = acceleration.slice(-3);
  const days = series.slice(-4);
  return {
    negative3: last.every((value) => value.n < 0n),
    nonNegative3: last.every((value) => value.n >= 0n),
    spendNotDecreasing: days.every((day, index) => index === 0 || atLeast(day.spend_usd, days[index - 1].spend_usd)),
  };
}

function labelOf({ previous, gates, score, formula, peerSize, platformOnly, signals }) {
  if (peerSize < formula.peer_group_min_size) return "learning";
  const all = Object.values(gates).every(Boolean);
  const cap = (label) => (platformOnly && label === "winner" ? "candidate" : label);
  const good = score !== null && atLeast(score, formula.thresholds.good_score);
  if (previous === "winner" && signals.negative3 && signals.spendNotDecreasing) return "fatigued";
  if (previous === "fatigued") {
    if (all && signals.nonNegative3) return cap("winner");
    if (score !== null && !good) return "underperform";
    return "fatigued";
  }
  if (!gates.g1_days || !gates.g2_spend || !gates.g3_installs) return "learning";
  if (all) return cap("winner");
  return good ? "candidate" : "underperform";
}

function checkEvaluations(rows, inputs, formula, series, where) {
  assert.ok(inputs && formula, `${where}: evaluation cases need evaluation_inputs.json and formula_version.json`);
  assert.equal(rows.length, inputs.subjects.length, `${where}: one row per subject`);
  const signals = fatigueSignals(series);
  for (const [index, row] of rows.entries()) {
    const label = `${where} row ${index} (${row.subject_external_id})`;
    const subject = inputs.subjects.find((item) => item.external_id === row.subject_external_id);
    assert.ok(subject, `${label}: subject is not in evaluation_inputs.json`);
    assert.equal(row.peer_size, inputs.peer_size, `${label}: peer_size`);
    assert.equal(row.platform_only, inputs.platform_only, `${label}: platform_only`);
    assert.deepEqual(row.gates, gatesOf(subject.gate_inputs, formula.thresholds), `${label}: gates`);
    if (row.score === null) {
      assert.equal(row.component_scores, null, `${label}: no Score means no component scores`);
      assert.equal(row.effective_weights, null, `${label}: no Score means no effective weights`);
    } else if (subject.score !== undefined) {
      assert.ok(equalDecimal(scaled(row.score), scaled(subject.score)), `${label}: score is carried from the input`);
    } else {
      checkScore(row, subject, formula, label);
    }
    const labelWanted = labelOf({
      previous: subject.previous_label,
      gates: row.gates,
      score: row.score,
      formula,
      peerSize: row.peer_size,
      platformOnly: row.platform_only,
      signals,
    });
    assert.equal(row.label, labelWanted, `${label}: Label`);
  }
}

function checkScore(row, subject, formula, label) {
  let weightTotal = scaled("0");
  let scoreTotal = scaled("0");
  for (const [component, weight] of Object.entries(row.effective_weights)) {
    const value = row.component_scores[component];
    assert.ok(value !== null && value !== undefined, `${label}: weight for missing component ${component}`);
    weightTotal = add(weightTotal, scaled(weight));
    scoreTotal = add(scoreTotal, multiply(scaled(weight), scaled(value)));
  }
  assert.ok(equalDecimal(weightTotal, scaled("1")), `${label}: effective weights do not sum to 1`);
  assert.ok(equalDecimal(scoreTotal, scaled(row.score)), `${label}: score is not sum(w x S)`);
  if (row.platform_only) checkPlatformOnly(row, subject, formula, label);
  else checkPercentileCarry(row, subject, formula, label);
}

function checkPercentileCarry(row, subject, formula, label) {
  for (const key of Object.keys(formula.weights)) {
    assert.ok(
      equalDecimal(scaled(row.component_scores[key]), scaled(subject.percentiles[key])),
      `${label}: component ${key} is the Peer Group percentile`,
    );
    assert.ok(equalDecimal(scaled(row.effective_weights[key]), scaled(formula.weights[key])), `${label}: weight`);
  }
}

function checkPlatformOnly(row, subject, formula, label) {
  const present = Object.keys(row.component_scores).filter((key) => row.component_scores[key] !== null);
  const dropped = Object.keys(formula.weights).filter((key) => !present.includes(key));
  assert.deepEqual([...dropped].sort(), ["ret", "rev"], `${label}: platform-only drops exactly rev and ret`);
  const freed = sumDecimals(dropped.map((key) => scaled(formula.weights[key])));
  const share = divideToScale4(freed, scaled(String(present.length)));
  assert.ok(!share.midpoint, `${label}: weight share sits on a rounding midpoint`);
  for (const key of present) {
    const wanted = add(scaled(formula.weights[key]), share);
    assert.ok(equalDecimal(scaled(row.effective_weights[key]), wanted), `${label}: effective weight of ${key}`);
  }
  const parts = ["link_ctr", "hook_rate", "ct_cvr"].map((key) => subject.percentiles[key]).filter((v) => v !== null);
  const mean = sumDecimals(parts.map(scaled));
  const conv = multiply(scaled(row.component_scores.conv), scaled(String(parts.length)));
  assert.ok(equalDecimal(conv, mean), `${label}: S_conv is not the mean of the available percentiles`);
  assert.ok(
    equalDecimal(scaled(row.component_scores.acq), scaled(subject.percentiles.platform_cpi)),
    `${label}: S_acq is the Platform CPI percentile`,
  );
  assert.notEqual(row.label, "winner", `${label}: platform-only Label is capped at candidate`);
}

function checkStep(slug, caseDir, step) {
  const where = `${slug}/${step}`;
  const expected = (file) => stepJson(caseDir, "expected", step, file);
  const input = (file) => stepJson(caseDir, "input", step, file);
  const facts = expected("fact_delivery_hourly.json");
  if (facts) checkFactRows(facts, input("context.json"), `${where}/fact_delivery_hourly.json`);
  const agg = expected("agg_app_hourly_spend.json");
  if (agg) {
    assert.ok(facts, `${where}: a rollup needs the fact rows it was built from`);
    checkAggregate(facts, agg, `${where}/agg_app_hourly_spend.json`);
  }
  if (expected("cost_export_daily.json")) {
    assert.ok(agg, `${where}: cost_export_daily needs agg_app_hourly_spend`);
    checkCostExport(expected("cost_export_daily.json"), agg, `${where}/cost_export_daily.json`);
  }
  if (expected("derived_metrics.json")) checkDerived(expected("derived_metrics.json"), `${where}/derived_metrics`);
  if (expected("velocity_acceleration.json")) {
    checkVelocity(expected("velocity_acceleration.json"), input("daily_series.json"), `${where}/velocity`);
  }
  if (expected("revision_stability.json")) {
    const revisions = expected("spend_revisions.json");
    checkRevisionStability(expected("revision_stability.json"), revisions, facts, `${where}/revision_stability`);
  }
  if (expected("spend_revisions.json") && facts) {
    const steps = stepsOf(join(caseDir, "expected"));
    const previous = steps[steps.indexOf(step) - 1];
    const before =
      previous === undefined ? [] : (stepJson(caseDir, "expected", previous, "fact_delivery_hourly.json") ?? []);
    checkSpendRevisions(expected("spend_revisions.json"), before, facts, `${where}/spend_revisions`);
  }
  if (expected("fact_cohort_daily.json")) {
    checkCohort(expected("fact_cohort_daily.json"), input("adjust_report.json"), input("context.json"), where);
  }
  if (expected("fact_skan_daily.json")) {
    checkSkan(expected("fact_skan_daily.json"), input("adjust_skan_report.json"), input("context.json"), where);
  }
  if (expected("evaluations.json")) {
    const evaluations = expected("evaluations.json");
    checkEvaluations(
      evaluations,
      input("evaluation_inputs.json"),
      input("formula_version.json"),
      input("daily_series.json"),
      `${where}/evaluations`,
    );
  }
}

describe("golden fixtures", () => {
  const slugs = caseSlugs();

  it("has a root README", () => {
    assert.ok(existsSync(join(root, "README.md")), "README.md is missing");
  });

  it(`has at least ${MIN_CASES} cases`, () => {
    assert.ok(slugs.length >= MIN_CASES, `found ${slugs.length} cases`);
  });

  it("covers every required scenario", () => {
    for (const slug of REQUIRED_CASES) assert.ok(slugs.includes(slug), `missing case ${slug}`);
  });

  it("documents only cases that exist", () => {
    const documented = [...readme().matchAll(/^### (\S+)\s*$/gm)].map((match) => match[1]);
    for (const slug of documented) assert.ok(slugs.includes(slug), `README documents unknown case ${slug}`);
  });

  for (const slug of slugs) {
    const caseDir = join(root, slug);
    describe(slug, () => {
      it("has matching input and expected layouts with known file names", () => {
        const input = layout(join(caseDir, "input"));
        const expected = layout(join(caseDir, "expected"));
        assert.deepEqual([...input.keys()], [...expected.keys()], "input and expected step layouts differ");
        for (const [step, files] of [...input, ...expected]) assert.ok(files.length > 0, `empty step ${step}`);
        for (const { file } of allJson(join(caseDir, "input")))
          assert.ok(KNOWN_INPUT.has(file), `unknown input ${file}`);
        for (const { file } of allJson(join(caseDir, "expected"))) {
          assert.ok(KNOWN_EXPECTED.has(file), `unknown expected ${file}`);
        }
      });

      it("is explained in the README with a hand calculation", () => {
        const section = readmeSection(slug);
        assert.ok(section !== null, `README has no "### ${slug}" section`);
        assert.ok(section.includes("Hand calculation"), "section has no Hand calculation part");
        const names = new Set(allJson(join(caseDir, "expected")).map(({ file }) => file.replace(/\.json$/, "")));
        for (const name of names) assert.ok(section.includes(name), `section does not explain expected/${name}`);
      });

      it("uses only decimal strings and synthetic identifiers", () => {
        const files = [...allJson(join(caseDir, "input")), ...allJson(join(caseDir, "expected"))];
        for (const { step, file, path } of files) checkStrings(readJson(path), `${slug}/${step}/${file}`);
        for (const { step, file, path } of allJson(join(caseDir, "expected"))) {
          checkDecimalKeys(readJson(path), `${slug}/${step}/${file}`);
        }
      });

      it("keeps every expected value consistent with its inputs", () => {
        for (const step of stepsOf(join(caseDir, "expected"))) checkStep(slug, caseDir, step);
        checkHourMapping(slug, caseDir);
      });
    });
  }
});
