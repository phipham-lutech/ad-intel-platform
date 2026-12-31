import { delay, http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../api/client";
import { APPS } from "../../app/mocks/fixtures";
import { uuid } from "../creatives/mocks/seed";

import { BASE_CPI, BASE_CPM, BASE_CTR, BASE_ROAS, CATALOG } from "./catalog";
import { ATTRIBUTE_ORDER, DEFAULT_MIN_SPEND, UNKNOWN_VALUE } from "./model";

import type { Schemas } from "../../api/client";
import type { ValueSpec } from "./catalog";
import type {
  AttributeFigures,
  AttributePerformance,
  CreativeCost,
  CreativeCostGroup,
  CreativeCostItem,
  RankingMetric,
  WinningAttribute,
  WinningPattern,
} from "./model";
import type { HttpHandler } from "msw";

type Metric = Schemas["Metric"];
type Os = Schemas["Os"];

const ROOT = `*${API_BASE_PATH}`;
const MAX_DELAY_MS = 3000;
const DAY_MS = 86_400_000;
const BASE_SPEND_30D = 52_000;
const SPEND_PER_CREATIVE = 520;
const MIN_CANDIDATES = 8;
const APP_FACTORS = [1, 0.55, 0.3];
const OS_FACTORS: Record<Os, number> = { android: 0.62, ios: 0.38 };
const PLATFORM_FACTORS: Record<string, number> = { meta: 0.5, tiktok: 0.3, google: 0.2 };
const READY_CANDIDATES = [16, 12];
const RANKINGS: readonly RankingMetric[] = ["roas", "spend", "ipm", "ctr", "hook_rate"];
// The thinnest App stands for a new one: only the ad name gives values, and Adjust has sent no Cohort yet.
const NEW_APP_INDEX = 2;
const NAMED_ATTRIBUTES: readonly string[] = ["format", "aspect_ratio"];
const COST_ONLY_LABEL = "aspect_ratio";
const COST_MIN_CREATIVES = 5;
const COST_CREATIVES = 12;
const VERDICTS: readonly CreativeCostGroup["verdict"][] = ["cheaper", "similar", "pricier", "too_few"];
const TYPICAL_INDEX = 1.2;
const TYPICAL_COUNT = 2;
const SWATCHES = ["#2f5ec4", "#0e9384", "#7a5af8", "#a14a07", "#11743a", "#b42318", "#475467", "#4d8bf3"];
const NAME_CONCEPTS = ["billionaire", "revenge", "romance", "werewolf", "rebirth", "cliffhanger"];

const fixed = (value: number, digits = 4): string => value.toFixed(digits);

const metric = (value: number | null): Metric =>
  value === null || !Number.isFinite(value) ? { pending: true, value: null } : { pending: false, value: fixed(value) };

const specsOf = (attribute: string, appIndex: number | null): readonly ValueSpec[] => {
  const specs = CATALOG[attribute] ?? [];
  if (appIndex !== NEW_APP_INDEX) return specs;
  if (!NAMED_ATTRIBUTES.includes(attribute)) return [[UNKNOWN_VALUE, 1, 1, 0]];
  return specs.map(([value, creatives, spend]) => [value, creatives, spend, 0]);
};

const jitter = (key: string): number => {
  let hash = 7;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) % 1009;
  return hash / 1009;
};

const distribute = (total: number, weights: readonly number[]): number[] => {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((weight) => (total * weight) / sum);
  const counts = exact.map(Math.floor);
  const left = total - counts.reduce((acc, count) => acc + count, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of order.slice(0, left)) counts[index] = (counts[index] ?? 0) + 1;
  return counts;
};

interface Scope {
  appIndex: number | null;
  os: Os | null;
  platform: string | null;
  days: number;
}

const daysBetween = (from: string | null, to: string | null): number => {
  const start = Date.parse(`${from ?? ""}T00:00:00Z`);
  const end = Date.parse(`${to ?? ""}T00:00:00Z`);
  return Number.isNaN(start) || Number.isNaN(end) || end < start ? 30 : Math.round((end - start) / DAY_MS) + 1;
};

const scopeSpend = (scope: Scope): number => {
  const app = scope.appIndex === null ? APP_FACTORS.reduce((a, b) => a + b, 0) : (APP_FACTORS[scope.appIndex] ?? 0);
  const os = scope.os === null ? 1 : OS_FACTORS[scope.os];
  const platform = scope.platform === null ? 1 : (PLATFORM_FACTORS[scope.platform] ?? 0.1);
  return BASE_SPEND_30D * app * os * platform * (scope.days / 30);
};

interface Raw {
  creatives: number;
  spend: number;
  impressions: number;
  clicks: number;
  coveredSpend: number;
  revenue: number;
  installs: number;
  hookViews: number;
}

const rawOf = (attribute: string, spec: ValueSpec, creatives: number, spend: number, hasHook: boolean): Raw => {
  const [value, , , roasMultiplier] = spec;
  const wobble = jitter(`${attribute}:${value}`);
  const cpm = BASE_CPM * (0.85 + wobble * 0.3);
  const impressions = Math.round((spend / cpm) * 1000);
  const covered = roasMultiplier === 0 ? 0 : value === UNKNOWN_VALUE ? 0.55 : 0.9;
  const coveredSpend = spend * covered;
  const cpi = BASE_CPI / (0.7 + 0.3 * roasMultiplier || 1);
  return {
    creatives,
    spend,
    impressions,
    clicks: impressions * BASE_CTR * (0.8 + wobble * 0.4),
    coveredSpend,
    revenue: coveredSpend * BASE_ROAS * roasMultiplier,
    installs: coveredSpend / cpi,
    hookViews: hasHook ? impressions * (0.2 + 0.12 * (roasMultiplier - 0.6) + wobble * 0.04) : 0,
  };
};

const sumRaw = (rows: readonly Raw[]): Raw =>
  rows.reduce<Raw>(
    (acc, row) => ({
      creatives: acc.creatives + row.creatives,
      spend: acc.spend + row.spend,
      impressions: acc.impressions + row.impressions,
      clicks: acc.clicks + row.clicks,
      coveredSpend: acc.coveredSpend + row.coveredSpend,
      revenue: acc.revenue + row.revenue,
      installs: acc.installs + row.installs,
      hookViews: acc.hookViews + row.hookViews,
    }),
    { creatives: 0, spend: 0, impressions: 0, clicks: 0, coveredSpend: 0, revenue: 0, installs: 0, hookViews: 0 },
  );

const figuresOf = (raw: Raw, total: number, withHook: boolean): AttributeFigures => {
  const covered = raw.coveredSpend > 0;
  return {
    creatives: raw.creatives,
    spend_usd: fixed(raw.spend, 2),
    spend_share: total > 0 ? fixed(raw.spend / total) : null,
    impressions: raw.impressions,
    ctr: metric(raw.impressions > 0 ? raw.clicks / raw.impressions : null),
    cpm: metric(raw.impressions > 0 ? (raw.spend / raw.impressions) * 1000 : null),
    attributed_installs: covered ? { pending: false, value: fixed(Math.round(raw.installs), 0) } : metric(null),
    cpi: metric(covered && raw.installs > 0 ? raw.coveredSpend / raw.installs : null),
    ipm: metric(raw.impressions > 0 && covered ? (raw.installs / raw.impressions) * 1000 : null),
    roas: metric(covered ? raw.revenue / raw.coveredSpend : null),
    roas_coverage: metric(raw.spend > 0 ? raw.coveredSpend / raw.spend : null),
    hook_rate: withHook ? metric(raw.impressions > 0 ? (raw.hookViews / raw.impressions) * 100 : null) : null,
  };
};

export const buildPerformance = (params: URLSearchParams): AttributePerformance => {
  const appId = params.get("app_id");
  const appIndex = appId === null ? null : APPS.findIndex((app) => app.id === appId);
  const os = params.get("os") === "ios" || params.get("os") === "android" ? (params.get("os") as Os) : null;
  const platform = params.get("platform");
  const only = params.get("attribute");
  const scope: Scope = { appIndex, os, platform, days: daysBetween(params.get("from"), params.get("to")) };
  const spend = appIndex === -1 ? 0 : scopeSpend(scope);
  const creatives = Math.round(spend / SPEND_PER_CREATIVE);
  const withHook = platform !== null;
  const echo = {
    app_id: appId,
    attribute: only,
    cohort_age: (params.get("cohort_age") ?? "d7") as Schemas["CohortAge"],
    from: params.get("from") ?? "",
    os,
    platform,
    to: params.get("to") ?? "",
  };

  const grouped = ATTRIBUTE_ORDER.filter((name) => only === null || only === name).map((attribute) => {
    const specs = specsOf(attribute, appIndex);
    const counts = distribute(
      creatives,
      specs.map((spec) => spec[1]),
    );
    const spends = distribute(
      Math.round(spend * 100),
      specs.map((spec) => spec[2]),
    );
    return specs.map((spec, index) => ({
      attribute,
      value: spec[0],
      raw: rawOf(attribute, spec, counts[index] ?? 0, (spends[index] ?? 0) / 100, withHook),
    }));
  });
  const rows = grouped
    .flat()
    .filter((row) => row.raw.creatives > 0)
    .map((row) => ({ attribute: row.attribute, value: row.value, ...figuresOf(row.raw, spend, withHook) }));
  const basis = (grouped.find((group) => group.length > 0) ?? []).map((row) => row.raw);
  return { scope: echo, total: figuresOf(sumRaw(basis), spend, withHook), items: rows };
};

const tiltOf = (ranking: RankingMetric, spec: ValueSpec): number => {
  const [value, creatives, spend, roas] = spec;
  switch (ranking) {
    case "roas":
      return roas;
    case "spend":
      return spend / creatives;
    case "ipm":
      return (roas + 0.4 + jitter(`ipm:${value}`)) / 2;
    case "ctr":
      return 0.6 + jitter(`ctr:${value}`);
    case "hook_rate":
      return roas * (0.9 + jitter(`hook:${value}`) * 0.2);
  }
};

const share = (count: number, total: number): string => (total > 0 ? fixed(count / total, 6) : "0");

const patternAttribute = (attribute: string, ranking: RankingMetric, candidates: number, topN: number) => {
  const specs = CATALOG[attribute] ?? [];
  const all = distribute(
    candidates,
    specs.map((spec) => spec[1]),
  );
  const top = distribute(
    topN,
    specs.map((spec, index) => (all[index] ?? 0) * tiltOf(ranking, spec) ** 3),
  );
  const values = specs.map((spec, index) => {
    const topCount = Math.min(top[index] ?? 0, all[index] ?? 0);
    const allCount = all[index] ?? 0;
    const topShare = topN > 0 ? topCount / topN : 0;
    const allShare = candidates > 0 ? allCount / candidates : 0;
    return {
      value: spec[0],
      top_count: topCount,
      all_count: allCount,
      top_share: share(topCount, topN),
      all_share: share(allCount, candidates),
      index: allShare > 0 ? fixed(topShare / allShare, 6) : null,
      spend_usd: fixed(topCount * (1900 + 400 * spec[3]), 2),
      roas: topCount > 0 ? metric(BASE_ROAS * spec[3] * 1.3) : { pending: false, value: null },
    };
  });
  const ranked = values
    .filter(
      (value) =>
        value.value !== UNKNOWN_VALUE && value.top_count >= TYPICAL_COUNT && Number(value.index ?? 0) >= TYPICAL_INDEX,
    )
    .sort((a, b) => Number(b.top_share) - Number(a.top_share));
  const entry: WinningAttribute = { attribute, typical: ranked[0]?.value ?? null, values };
  return entry;
};

const swatchOf = (seed: number, position: number): string | null => {
  if (position % 5 === 4) return null;
  const color = SWATCHES[seed % SWATCHES.length] ?? "#2f5ec4";
  const initials = (NAME_CONCEPTS[seed % NAME_CONCEPTS.length] ?? "dr").slice(0, 2).toUpperCase();
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320" viewBox="0 0 180 320">`,
    `<rect width="180" height="320" fill="${color}"/>`,
    `<text x="90" y="172" font-family="sans-serif" font-size="40" font-weight="600" text-anchor="middle"`,
    ` fill="#ffffff">${initials}</text></svg>`,
  ].join("");
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const creativeNameOf = (seed: number, position: number): string =>
  `DRAMA_${NAME_CONCEPTS[seed % NAME_CONCEPTS.length] ?? "story"}_v${String((position % 4) + 1)}`;

const topCreativesOf = (appIndex: number, ranking: RankingMetric, topN: number): WinningPattern["top_creatives"] =>
  Array.from({ length: Math.min(topN, 100) }, (_, position) => {
    const seed = appIndex * 7 + position * 3;
    const decay = 1 - position * 0.05;
    const metricValue = {
      roas: fixed(1.9 * decay, 2),
      spend: fixed(6200 * decay, 0),
      ipm: fixed(6.4 * decay, 2),
      ctr: fixed(0.021 * decay, 4),
      hook_rate: fixed(38 * decay, 1),
    }[ranking];
    return {
      id: uuid(1, 1 + (seed % 30)),
      display_name: creativeNameOf(seed, position),
      thumbnail_url: swatchOf(seed, position),
      metric: metricValue,
      spend_usd: fixed(6200 * decay, 2),
      roas: metric(1.9 * decay),
    };
  });

const toRanking = (raw: string | null): RankingMetric => RANKINGS.find((ranking) => ranking === raw) ?? "roas";

export const buildWinningPattern = (appIndex: number, params: URLSearchParams): WinningPattern => {
  const ranking = toRanking(params.get("ranking"));
  const platform = params.get("platform");
  const minSpend = Number(params.get("min_spend") ?? DEFAULT_MIN_SPEND);
  const base = READY_CANDIDATES[appIndex] ?? 5;
  const factor = Math.max(0, 1 - (Math.max(minSpend, DEFAULT_MIN_SPEND) - DEFAULT_MIN_SPEND) / 1000);
  const candidates = Math.round(base * factor);
  const frame = {
    app_id: APPS[appIndex]?.id ?? "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    ranking,
    platform,
    min_spend: String(Number.isFinite(minSpend) ? minSpend : DEFAULT_MIN_SPEND),
  };
  const empty = { creatives: 0, p25: null, median: null, p75: null };
  const insufficient = (reason: NonNullable<WinningPattern["reason"]>, count: number): WinningPattern => ({
    ...frame,
    status: "insufficient",
    reason,
    candidates: count,
    top_n: 0,
    attributes: [],
    hook_timing: { top: empty, all: empty },
    top_creatives: [],
  });
  if (ranking === "hook_rate" && platform === null) return insufficient("hook_rate_needs_one_platform", 0);
  if (candidates < MIN_CANDIDATES) return insufficient("too_few_candidates", candidates);
  const topN = Math.ceil(candidates / 4);
  return {
    ...frame,
    status: "ready",
    reason: null,
    candidates,
    top_n: topN,
    attributes: ATTRIBUTE_ORDER.map((attribute) => patternAttribute(attribute, ranking, candidates, topN)),
    hook_timing: {
      top: { creatives: topN, p25: "0.8", median: "1.3", p75: "1.9" },
      all: { creatives: candidates, p25: "1.2", median: "2.2", p75: "3.4" },
    },
    top_creatives: topCreativesOf(appIndex, ranking, topN),
  };
};

const count = (value: number): Metric => ({ pending: false, value: fixed(Math.round(value), 0) });

const costItem = (seed: number, position: number, cpi: number): CreativeCostItem => {
  const spend = 260 + jitter(`cost:${String(seed)}`) * 900;
  return {
    id: uuid(1, 1 + (seed % 30)),
    display_name: creativeNameOf(seed, position),
    thumbnail_url: swatchOf(seed, position),
    spend_usd: fixed(spend, 2),
    platform_installs: count(spend / cpi),
    platform_cpi: metric(cpi),
  };
};

const verdictOf = (creatives: number, ratio: number): CreativeCostGroup["verdict"] => {
  if (creatives < COST_MIN_CREATIVES) return "too_few";
  if (ratio <= 0.9) return "cheaper";
  return ratio >= 1.1 ? "pricier" : "similar";
};

const costGroups = (appIndex: number, compared: number, spend: number): CreativeCostGroup[] =>
  ATTRIBUTE_ORDER.flatMap((attribute, attributeIndex) => {
    const labelled = appIndex !== NEW_APP_INDEX || attribute === COST_ONLY_LABEL;
    const specs = labelled ? (CATALOG[attribute] ?? []) : [];
    const creatives = distribute(
      compared,
      specs.map((spec) => spec[1]),
    );
    const spends = distribute(
      Math.round(spend * 100),
      specs.map((spec) => spec[2]),
    );
    return specs.flatMap(([value, , , roas], index): CreativeCostGroup[] => {
      const n = creatives[index] ?? 0;
      if (value === UNKNOWN_VALUE || n === 0) return [];
      const ratio = 1 / Math.max(0.5, roas === 0 ? 1 : roas);
      const groupSpend = (spends[index] ?? 0) / 100;
      const seed = appIndex * 7 + attributeIndex * 5 + index * 3;
      return [
        {
          attribute,
          value,
          creatives: n,
          cheaper: Math.min(n, Math.max(0, Math.round(n * (1.35 - 0.85 * ratio)))),
          spend_usd: fixed(groupSpend, 2),
          platform_installs: count(groupSpend / (BASE_CPI * ratio)),
          platform_cpi: metric(BASE_CPI * ratio),
          ratio: fixed(ratio, 6),
          verdict: verdictOf(n, ratio),
          samples: Array.from({ length: Math.min(n, 3) }, (_, position) =>
            costItem(seed + position, position, BASE_CPI * ratio * (0.7 + position * 0.08)),
          ),
        },
      ];
    });
  }).sort(
    (a, b) => VERDICTS.indexOf(a.verdict) - VERDICTS.indexOf(b.verdict) || Number(a.ratio ?? 9) - Number(b.ratio ?? 9),
  );

export const buildCreativeCost = (appIndex: number, params: URLSearchParams): CreativeCost => {
  const days = daysBetween(params.get("from"), params.get("to"));
  const spendOn = (platform: string): number => scopeSpend({ appIndex, os: null, platform, days });
  const names = appIndex === NEW_APP_INDEX ? ["meta"] : ["meta", "tiktok"];
  const platform = params.get("platform") ?? "meta";
  const active = names.includes(platform);
  const spend = active ? spendOn(platform) : 0;
  const creatives = Math.round(spend / SPEND_PER_CREATIVE) * 2;
  const compared = Math.round(creatives * 0.7);
  const groups = costGroups(appIndex, compared, spend * 0.98);
  const noFigure: Metric = { pending: false, value: null };
  return {
    app_id: APPS[appIndex]?.id ?? "",
    platform,
    platforms: names.map((name) => ({ platform: name, spend_usd: fixed(spendOn(name), 2) })),
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    min_spend: params.get("min_spend") ?? "20",
    min_creatives: COST_MIN_CREATIVES,
    total: {
      spend_usd: fixed(spend, 2),
      platform_installs: active ? count(spend / BASE_CPI) : noFigure,
      platform_cpi: active ? metric(BASE_CPI) : noFigure,
      creatives,
      compared,
    },
    coverage: ATTRIBUTE_ORDER.map((attribute) => ({
      attribute,
      labelled: groups
        .filter((group) => group.attribute === attribute)
        .reduce((sum, group) => sum + group.creatives, 0),
    })),
    groups,
    creatives: Array.from({ length: Math.min(compared, COST_CREATIVES) }, (_, position) =>
      costItem(appIndex * 7 + position, position, BASE_CPI * (0.42 + position * 0.03)),
    ),
  };
};

const errorBody = (code: string): Schemas["ErrorResponse"] => ({ code, params: {} });

const withControls = async (request: Request): Promise<Response | null> => {
  const wait = Number(request.headers.get("x-mock-delay"));
  if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
  if (request.headers.has("x-mock-error")) return HttpResponse.json(errorBody("MOCK_FORCED_ERROR"), { status: 500 });
  return null;
};

export const attributeIntelHandlers: HttpHandler[] = [
  http.get(`${ROOT}/creative-attributes/performance`, async ({ request }) => {
    const forced = await withControls(request);
    return forced ?? HttpResponse.json(buildPerformance(new URL(request.url).searchParams));
  }),
  http.get(`${ROOT}/apps/:id/winning-pattern`, async ({ request, params }) => {
    const forced = await withControls(request);
    if (forced) return forced;
    const appIndex = APPS.findIndex((app) => app.id === params["id"]);
    if (appIndex === -1) return HttpResponse.json(errorBody("APP_NOT_FOUND"), { status: 404 });
    return HttpResponse.json(buildWinningPattern(appIndex, new URL(request.url).searchParams));
  }),
  http.get(`${ROOT}/apps/:id/creative-cost`, async ({ request, params }) => {
    const forced = await withControls(request);
    if (forced) return forced;
    const appIndex = APPS.findIndex((app) => app.id === params["id"]);
    if (appIndex === -1) return HttpResponse.json(errorBody("APP_NOT_FOUND"), { status: 404 });
    return HttpResponse.json(buildCreativeCost(appIndex, new URL(request.url).searchParams));
  }),
];
