import { mapMeasure } from "./report.mapper";

import type {
  AnalyticsAttributePerformance,
  AnalyticsCreativeCost,
  AnalyticsWinningPattern,
  InternalAttributeFigures,
  InternalCostCreative,
  InternalHookSpread,
  Plain,
} from "./analytics.types";
import type {
  AttributeFigures,
  AttributePerformance,
  AttributePerformanceScope,
  CreativeCost,
  CreativeCostItem,
  HookSpread,
  WinningPattern,
} from "../../openapi/contract/creative-intelligence.dto";

// Renames and wraps only: every figure, share and quartile is the string data-core sent (ADR 0001).

export interface WinningPatternHeader {
  appId: string;
  platform: string | null;
  from: string;
  to: string;
  minSpend: string;
}

function mapFigures(figures: InternalAttributeFigures): Plain<AttributeFigures> {
  return {
    creatives: figures.creatives,
    spend_usd: figures.spend_usd,
    spend_share: figures.spend_share,
    impressions: figures.impressions,
    ctr: mapMeasure(figures.ctr),
    cpm: mapMeasure(figures.cpm),
    attributed_installs: mapMeasure(figures.attributed_installs),
    cpi: mapMeasure(figures.cpi),
    ipm: mapMeasure(figures.ipm),
    roas: mapMeasure(figures.roas),
    roas_coverage: mapMeasure(figures.roas_coverage),
    hook_rate: figures.hook_rate === null ? null : mapMeasure(figures.hook_rate),
  };
}

export function mapAttributePerformance(
  answer: AnalyticsAttributePerformance,
  scope: Plain<AttributePerformanceScope>,
): Plain<AttributePerformance> {
  return {
    scope,
    total: mapFigures(answer.total),
    items: answer.rows.map((row) => ({ attribute: row.attribute, value: row.value, ...mapFigures(row) })),
  };
}

function mapSpread(spread: InternalHookSpread): Plain<HookSpread> {
  return { creatives: spread.creatives, p25: spread.p25, median: spread.median, p75: spread.p75 };
}

export function mapWinningPattern(
  answer: AnalyticsWinningPattern,
  header: WinningPatternHeader,
): Plain<WinningPattern> {
  return {
    app_id: header.appId,
    status: answer.status,
    reason: answer.reason,
    ranking: answer.ranking,
    platform: header.platform,
    from: header.from,
    to: header.to,
    min_spend: header.minSpend,
    candidates: answer.candidates,
    top_n: answer.top_n,
    attributes: answer.attributes.map((attribute) => ({
      attribute: attribute.attribute,
      typical: attribute.typical,
      values: attribute.values.map((value) => ({
        value: value.value,
        top_count: value.top_count,
        all_count: value.all_count,
        top_share: value.top_share,
        all_share: value.all_share,
        index: value.index,
        spend_usd: value.spend_usd,
        roas: mapMeasure(value.roas),
      })),
    })),
    hook_timing: { top: mapSpread(answer.hook_timing.top), all: mapSpread(answer.hook_timing.all) },
    top_creatives: answer.top_creatives.map((creative) => ({
      id: creative.creative_id,
      display_name: creative.display_name,
      thumbnail_url: creative.thumbnail_url,
      metric: creative.metric,
      spend_usd: creative.spend_usd,
      roas: mapMeasure(creative.roas),
    })),
  };
}

export interface CreativeCostHeader {
  appId: string;
  from: string;
  to: string;
  minSpend: string;
}

function mapCostCreative(creative: InternalCostCreative): Plain<CreativeCostItem> {
  return {
    id: creative.creative_id,
    display_name: creative.display_name,
    thumbnail_url: creative.thumbnail_url,
    spend_usd: creative.spend_usd,
    platform_installs: mapMeasure(creative.installs),
    platform_cpi: mapMeasure(creative.cpi),
  };
}

// The installs come from the Ad Platform: the names say so, since "cpi" elsewhere in the api is Adjust's.
export function mapCreativeCost(answer: AnalyticsCreativeCost, header: CreativeCostHeader): Plain<CreativeCost> {
  return {
    app_id: header.appId,
    platform: answer.platform_code,
    platforms: answer.platforms.map((entry) => ({ platform: entry.platform_code, spend_usd: entry.spend_usd })),
    from: header.from,
    to: header.to,
    min_spend: header.minSpend,
    min_creatives: answer.min_creatives,
    total: {
      spend_usd: answer.total.spend_usd,
      platform_installs: mapMeasure(answer.total.installs),
      platform_cpi: mapMeasure(answer.total.cpi),
      creatives: answer.total.creatives,
      compared: answer.total.compared,
    },
    coverage: answer.coverage.map((entry) => ({ attribute: entry.attribute, labelled: entry.labelled })),
    groups: answer.groups.map((group) => ({
      attribute: group.attribute,
      value: group.value,
      creatives: group.creatives,
      cheaper: group.cheaper,
      spend_usd: group.spend_usd,
      platform_installs: mapMeasure(group.installs),
      platform_cpi: mapMeasure(group.cpi),
      ratio: group.ratio,
      verdict: group.verdict,
      samples: group.samples.map(mapCostCreative),
    })),
    creatives: answer.creatives.map(mapCostCreative),
  };
}
