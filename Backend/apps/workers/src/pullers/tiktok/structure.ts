import { TiktokPlatformError } from "@adintel/platform-clients";

import { listPages } from "./paging";

import type { TiktokRead } from "./ports";

// UNVERIFIED(SPK-003): page_size 1000 accepted by the list paths below, except smart_plus/ad/get/ (code 40002: at most
// 100), which fails every Smart+ ad read of an advertiser
export const STRUCTURE_PAGE_SIZE = 1_000;
export const SMART_PLUS_AD_PAGE_SIZE = 100;
// UNVERIFIED(SPK-003): file/video/ad/info and file/image/ad/info accept at most 100 ids per request; stay below
export const MEDIA_INFO_BATCH = 50;
// UNVERIFIED(SPK-003): file/image/ad/info answers 40001 for the whole batch when one image is not readable with the
// token of the advertiser (seen with tos-* ids). A thumbnail is a nicety, so a batch that fails is halved to keep the
// readable ones, and a single unreadable id is left out. Each halving costs two requests; this caps them per kind.
export const MEDIA_INFO_MAX_SPLITS = 20;
const TIKTOK_MEDIA_DENIED_CODE = 40001;

type Row = Record<string, unknown>;

interface ListSource {
  section: string;
  path: string;
  idField: string;
  pageSize?: number;
}

// campaign/adgroup/ad are the classic objects; the smart_plus paths read the Smart+ objects the publisher in
// ads-management creates (their ad id is smart_plus_ad_id).
// UNVERIFIED(SPK-003): structure list paths, id fields and the default fields each list returns
const LIST_SOURCES: readonly ListSource[] = [
  { section: "campaigns", path: "campaign/get/", idField: "campaign_id" },
  { section: "adgroups", path: "adgroup/get/", idField: "adgroup_id" },
  { section: "ads", path: "ad/get/", idField: "ad_id" },
  { section: "smart_plus_campaigns", path: "smart_plus/campaign/get/", idField: "campaign_id" },
  { section: "smart_plus_adgroups", path: "smart_plus/adgroup/get/", idField: "adgroup_id" },
  {
    section: "smart_plus_ads",
    path: "smart_plus/ad/get/",
    idField: "smart_plus_ad_id",
    pageSize: SMART_PLUS_AD_PAGE_SIZE,
  },
];

function asRow(value: unknown): Row | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Row) : null;
}

function idText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : typeof value === "number" ? String(value) : null;
}

function compareIds(left: string, right: string): number {
  return left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
}

async function collectList(read: TiktokRead, advertiserId: string, source: ListSource): Promise<Row[]> {
  const byId = new Map<string, Row>();
  const pageSize = source.pageSize ?? STRUCTURE_PAGE_SIZE;
  for await (const page of listPages(read, source.path, { advertiser_id: advertiserId }, pageSize)) {
    for (const row of page) {
      const id = idText(row[source.idField]);
      if (id !== null) {
        byId.set(id, row);
      }
    }
  }
  return [...byId.entries()].sort(([left], [right]) => compareIds(left, right)).map(([, row]) => row);
}

interface MediaRefs {
  videos: Set<string>;
  images: Set<string>;
}

function addStrings(target: Set<string>, values: unknown): void {
  for (const value of Array.isArray(values) ? (values as unknown[]) : [values]) {
    const text = idText(value);
    if (text !== null) {
      target.add(text);
    }
  }
}

// Classic ads name their media in video_id and image_ids. Smart+ ads name it in creative_list[].creative_info:
// video_info.video_id and image_info[].web_uri (the cover image id).
// UNVERIFIED(SPK-003): where an ad names its media
function addMediaOf(ad: Row, refs: MediaRefs): void {
  addStrings(refs.videos, ad.video_id);
  addStrings(refs.images, ad.image_ids);
  const creatives = Array.isArray(ad.creative_list) ? (ad.creative_list as unknown[]) : [];
  for (const creative of creatives) {
    const info = asRow(asRow(creative)?.creative_info);
    addStrings(refs.videos, asRow(info?.video_info)?.video_id);
    const images = Array.isArray(info?.image_info) ? (info.image_info as unknown[]) : [];
    for (const image of images) {
      addStrings(refs.images, asRow(image)?.web_uri);
    }
  }
}

interface SplitBudget {
  left: number;
}

async function readMediaBatch(
  read: TiktokRead,
  advertiserId: string,
  path: string,
  param: string,
  ids: readonly string[],
  budget: SplitBudget,
): Promise<unknown[]> {
  try {
    const data = asRow(await read(path, { advertiser_id: advertiserId, [param]: JSON.stringify(ids) }));
    return Array.isArray(data?.list) ? (data.list as unknown[]) : [];
  } catch (error) {
    const denied = error instanceof TiktokPlatformError && error.tiktokCode === TIKTOK_MEDIA_DENIED_CODE;
    if (!denied) {
      throw error;
    }
    if (ids.length === 1 || budget.left <= 0) {
      return [];
    }
    budget.left -= 1;
    const middle = Math.ceil(ids.length / 2);
    const first = await readMediaBatch(read, advertiserId, path, param, ids.slice(0, middle), budget);
    const second = await readMediaBatch(read, advertiserId, path, param, ids.slice(middle), budget);
    return [...first, ...second];
  }
}

// UNVERIFIED(SPK-003): video_cover_url and image_url stay reachable long enough to download for pHash
async function collectMedia(
  read: TiktokRead,
  advertiserId: string,
  path: string,
  param: string,
  idField: string,
  ids: ReadonlySet<string>,
): Promise<Row[]> {
  const sorted = [...ids].sort(compareIds);
  const byId = new Map<string, Row>();
  const budget: SplitBudget = { left: MEDIA_INFO_MAX_SPLITS };
  for (let start = 0; start < sorted.length; start += MEDIA_INFO_BATCH) {
    const batch = sorted.slice(start, start + MEDIA_INFO_BATCH);
    for (const item of await readMediaBatch(read, advertiserId, path, param, batch, budget)) {
      const row = asRow(item);
      const id = idText(row?.[idField]);
      if (row && id !== null) {
        byId.set(id, row);
      }
    }
  }
  return [...byId.entries()].sort(([left], [right]) => compareIds(left, right)).map(([, row]) => row);
}

// Each campaign with the distinct apps its ad groups promote, as `ad_group_apps`. TikTok names the app on the ad group
// and leaves it off most campaigns, and a large snapshot is split by section, so data-core may read a campaign without
// its ad groups. The classic ad group list holds the Smart+ ones too, and is the only one with the store link.
function withAdGroupApps(campaigns: readonly Row[], adGroups: readonly Row[]): Row[] {
  const byCampaign = new Map<string, Map<string, Row>>();
  for (const adGroup of adGroups) {
    const campaignId = idText(adGroup.campaign_id);
    const appId = idText(adGroup.app_id);
    const url = idText(adGroup.app_download_url);
    if (campaignId === null || (appId === null && url === null)) {
      continue;
    }
    const apps = byCampaign.get(campaignId) ?? new Map<string, Row>();
    apps.set(JSON.stringify([appId, url]), { app_id: appId, app_download_url: url });
    byCampaign.set(campaignId, apps);
  }
  return campaigns.map((campaign) => {
    const apps = byCampaign.get(idText(campaign.campaign_id) ?? "");
    if (!apps) {
      return campaign;
    }
    const sorted = [...apps.entries()].sort(([left], [right]) => compareIds(left, right));
    return { ...campaign, ad_group_apps: sorted.map(([, app]) => app) };
  });
}

// One snapshot of the Campaign, Ad Group and Ad objects of an advertiser with the thumbnail of every video and image
// the ads use (FR-ING-02). Rows are sorted by id so an unchanged account hashes to the same SHA-256.
export async function collectStructure(read: TiktokRead, advertiserId: string): Promise<string> {
  return JSON.stringify(await collectStructureSnapshot(read, advertiserId));
}

export async function collectStructureSnapshot(
  read: TiktokRead,
  advertiserId: string,
): Promise<Record<string, unknown>> {
  const sections: Record<string, Row[]> = {};
  for (const source of LIST_SOURCES) {
    sections[source.section] = await collectList(read, advertiserId, source);
  }
  sections.campaigns = withAdGroupApps(sections.campaigns ?? [], sections.adgroups ?? []);
  const refs: MediaRefs = { videos: new Set(), images: new Set() };
  for (const ad of [...(sections.ads ?? []), ...(sections.smart_plus_ads ?? [])]) {
    addMediaOf(ad, refs);
  }
  const videos = await collectMedia(read, advertiserId, "file/video/ad/info/", "video_ids", "video_id", refs.videos);
  const images = await collectMedia(read, advertiserId, "file/image/ad/info/", "image_ids", "image_id", refs.images);
  return { advertiser_id: advertiserId, ...sections, videos, images };
}
