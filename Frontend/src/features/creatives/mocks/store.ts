import { ATTRIBUTE_NAMES, buildAttributeRows, isTrusted } from "../attributes";

import { NOT_APPLICABLE, reportFor, totalsFor } from "./delivery";
import { buildSeed, toMetric, uuid } from "./seed";

import type { Schemas } from "../../../api/client";
import type { DateWindow } from "../../../components/filters";
import type { CreativeDetail, CreativePage, CreativeRow, CreativeSummary, DailyReport } from "../contract";
import type { CreativeRecord } from "./seed";

type Row = CreativeRow;
type Detail = CreativeDetail;
type Sort = Schemas["CreativeSort"];

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 200;
const SORT_KEYS: readonly Sort[] = ["spend", "ipm", "hook_rate", "score", "name"];
const LABELS: readonly Schemas["Label"][] = ["winner", "candidate", "learning", "fatigued", "underperform"];

export class MockHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const platformsOf = (record: CreativeRecord): string[] => [...new Set(record.media.map((media) => media.platform))];

const hasDelivery = (record: CreativeRecord): boolean => record.profile.spend > 0;

const toRow = (record: CreativeRecord, window?: DateWindow): Row => {
  const totals = totalsFor(record.profile, window);
  return {
    id: record.id,
    display_name: record.displayName,
    kind: record.kind,
    thumbnail_url: record.thumbnailUrl,
    platforms: platformsOf(record),
    spend: record.spend,
    ipm: toMetric(record.ipm),
    hook_rate: record.kind === "video" ? toMetric(record.hookRate) : NOT_APPLICABLE,
    score: record.score,
    label: record.label,
    platform_only: record.platformOnly,
    attributes: record.attributes.map(({ attribute, value, source, confidence }) => ({
      attribute,
      value,
      source,
      confidence,
    })),
    impressions: totals.impressions,
    ctr: totals.ctr,
    cpm: totals.cpm,
    platform_installs: totals.platform_installs,
    platform_cpi: totals.platform_cpi,
    campaign_count: record.campaigns.length,
    first_delivery_date: hasDelivery(record) ? record.profile.firstDelivery : null,
    last_delivery_date: hasDelivery(record) ? record.profile.lastDelivery : null,
  };
};

const previewOf = (record: CreativeRecord): string | null => {
  const meta = record.media.find((media) => media.platform === "meta");
  return meta === undefined ? null : `https://fb.me/adpreview-${meta.external_ref}`;
};

const toDetail = (record: CreativeRecord, window?: DateWindow): Detail => ({
  ...toRow(record, window),
  attributes: record.attributes,
  cohort_curve: [],
  evaluations: record.evaluations,
  latest_recommendation: null,
  platform_media: record.media,
  preview_url: previewOf(record),
  velocity: [],
  last_synced_at: record.profile.syncedAt,
  delivery: totalsFor(record.profile, window),
  campaigns: record.campaigns,
  ads: record.ads,
  ai_analysis: record.aiAnalysis,
});

const sortValue = (record: CreativeRecord, key: Sort): string | number | null => {
  switch (key) {
    case "name":
      return record.displayName;
    case "spend":
      return Number(record.spend);
    case "ipm":
      return record.ipm === null ? null : Number(record.ipm);
    case "hook_rate":
      return record.hookRate === null ? null : Number(record.hookRate);
    case "score":
      return record.score === null ? null : Number(record.score);
  }
};

const compare = (left: string | number, right: string | number): number =>
  typeof left === "string" || typeof right === "string" ? String(left).localeCompare(String(right)) : left - right;

const known = <T extends string>(values: readonly T[], raw: string | null): T | null =>
  values.find((value) => value === raw) ?? null;

const effectiveValue = (record: CreativeRecord, name: string): string | null =>
  buildAttributeRows(record.attributes).find((row) => row.name === name)?.current?.value ?? null;

const hasNoTrustedAttributes = (record: CreativeRecord): boolean => !record.attributes.some(isTrusted);

const decodeCursor = (cursor: string | null): number => {
  if (!cursor) return 0;
  const offset = Number.parseInt(atob(cursor), 10);
  return Number.isFinite(offset) && offset >= 0 ? offset : 0;
};

const matches = (value: string, wanted: string | null): boolean =>
  wanted === null || wanted === "all" || value === wanted;

const inScope = (record: CreativeRecord, params: URLSearchParams): boolean => {
  const platform = params.get("platform");
  return (
    matches(record.appId, params.get("app_id")) &&
    matches(record.os, params.get("os")) &&
    (platform === null || platform === "all" || platformsOf(record).includes(platform))
  );
};

export interface CreativeStore {
  list: (params: URLSearchParams) => CreativePage;
  summary: (params: URLSearchParams) => CreativeSummary;
  get: (id: string, window?: DateWindow) => Detail;
  daily: (id: string, window: DateWindow) => DailyReport;
  updateAttributes: (id: string, update: Schemas["AttributeAssignment"][]) => Detail;
  merge: (request: Schemas["CreativeMergeRequest"]) => Detail;
  split: (id: string, platformMediaIds: string[]) => Detail;
}

export const createCreativeStore = (seed: CreativeRecord[] = buildSeed()): CreativeStore => {
  let records = seed;
  let nextId = records.length + 1;

  const find = (id: string): CreativeRecord => {
    const record = records.find((candidate) => candidate.id === id);
    if (record === undefined) throw new MockHttpError(404, "NOT_FOUND");
    return record;
  };

  const replace = (next: CreativeRecord): void => {
    records = records.map((record) => (record.id === next.id ? next : record));
  };

  const list = (params: URLSearchParams): CreativePage => {
    const label = known(LABELS, params.get("label"));
    const sortKey = known(SORT_KEYS, params.get("sort"));
    const attribute = params.get("attribute");
    const attributeValue = params.get("attribute_value");
    const text = params.get("q")?.toLowerCase() ?? "";
    const limit = Math.min(Math.max(Number.parseInt(params.get("limit") ?? "", 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
    const filtered = records.filter(
      (record) =>
        inScope(record, params) &&
        (label === null || record.label === label) &&
        record.displayName.toLowerCase().includes(text) &&
        (attribute === null || attribute === "" || effectiveValue(record, attribute) !== null) &&
        (attribute === null || attributeValue === null || effectiveValue(record, attribute) === attributeValue) &&
        (params.get("missing_attributes") !== "true" || hasNoTrustedAttributes(record)),
    );
    const factor = params.get("order") === "asc" ? 1 : -1;
    const sorted =
      sortKey === null
        ? filtered
        : [...filtered].sort((a, b) => {
            const left = sortValue(a, sortKey);
            const right = sortValue(b, sortKey);
            if (left === null && right === null) return 0;
            if (left === null) return 1;
            if (right === null) return -1;
            return compare(left, right) * factor;
          });
    const offset = decodeCursor(params.get("cursor"));
    const next = offset + limit;
    return {
      items: sorted.slice(offset, next).map((record) => toRow(record)),
      next_cursor: next < sorted.length ? btoa(String(next)) : null,
    };
  };

  const summary = (params: URLSearchParams): CreativeSummary => {
    const delivered = records.filter((record) => inScope(record, params) && hasDelivery(record));
    const last = delivered.map((record) => record.profile.lastDelivery).sort();
    return {
      creatives: delivered.length,
      with_ai_attributes: delivered.filter((record) => record.attributes.some((item) => item.source === "ai")).length,
      multi_campaign: delivered.filter((record) => record.campaigns.length > 1).length,
      latest_delivery_date: last.at(-1) ?? null,
    };
  };

  const updateAttributes = (id: string, update: Schemas["AttributeAssignment"][]): Detail => {
    const record = find(id);
    if (
      update.length === 0 ||
      update.some((item) => item.value.trim() === "" || !ATTRIBUTE_NAMES.some((n) => n === item.attribute))
    ) {
      throw new MockHttpError(400, "VALIDATION_FAILED");
    }
    const touched = new Set(update.map((item) => item.attribute));
    const kept = record.attributes.filter((item) => !touched.has(item.attribute));
    const manual = update.map((item): Schemas["CreativeDetailAttribute"] => ({
      attribute: item.attribute,
      value: item.value.trim(),
      source: "manual",
      confidence: "1.000",
      basis: null,
      evidence: null,
    }));
    const next = { ...record, attributes: [...kept, ...manual] };
    replace(next);
    return toDetail(next);
  };

  const merge = (request: Schemas["CreativeMergeRequest"]): Detail => {
    const target = find(request.target_id);
    const sources = request.source_ids.map(find);
    if (sources.length === 0 || request.source_ids.includes(request.target_id)) {
      throw new MockHttpError(400, "VALIDATION_FAILED");
    }
    const spend = sources.reduce((sum, item) => sum + Number(item.spend), Number(target.spend));
    const merged: CreativeRecord = {
      ...target,
      spend: spend.toFixed(4),
      profile: { ...target.profile, spend },
      media: [...target.media, ...sources.flatMap((item) => item.media)],
      campaigns: [...target.campaigns, ...sources.flatMap((item) => item.campaigns)],
      ads: [...target.ads, ...sources.flatMap((item) => item.ads)],
    };
    const removed = new Set(request.source_ids);
    records = records
      .filter((record) => !removed.has(record.id))
      .map((record) => (record.id === merged.id ? merged : record));
    return toDetail(merged);
  };

  const split = (id: string, platformMediaIds: string[]): Detail => {
    const record = find(id);
    const moving = record.media.filter((media) => platformMediaIds.includes(media.id));
    if (moving.length === 0 || moving.length >= record.media.length) throw new MockHttpError(400, "VALIDATION_FAILED");
    const created: CreativeRecord = {
      ...record,
      id: uuid(1, nextId),
      displayName: `${record.displayName}_split`,
      media: moving,
      label: null,
      score: null,
      evaluations: [],
      attributes: [],
      aiAnalysis: null,
    };
    nextId += 1;
    replace({ ...record, media: record.media.filter((media) => !platformMediaIds.includes(media.id)) });
    records = [...records, created];
    return toDetail(created);
  };

  return {
    list,
    summary,
    get: (id, window) => toDetail(find(id), window),
    daily: (id, window) => reportFor(find(id).profile, window),
    updateAttributes,
    merge,
    split,
  };
};
