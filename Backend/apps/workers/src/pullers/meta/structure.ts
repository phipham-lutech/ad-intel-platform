import {
  GraphApiError,
  paginate,
  silentLogger,
  type ClientLogger,
  type GraphGetter,
  type MetaCredential,
} from "@adintel/platform-clients";
import { z } from "zod";

import { AD_FIELDS, AD_SET_FIELDS, CAMPAIGN_FIELDS } from "./fields";
import { accountPath } from "./graph-path";

import type { TierParams } from "./job-data";

export type StructureRow = Record<string, unknown>;

export interface StructurePayload {
  campaigns: StructureRow[];
  adsets: StructureRow[];
  ads: StructureRow[];
}

export interface StructureFetchInput {
  accountId: string;
  params: TierParams;
  credential: MetaCredential;
  // Campaigns that delivery created as placeholders and that no structure payload has listed yet
  unlistedCampaigns?: readonly string[];
  logger?: ClientLogger;
}

export interface StructureFetchResult {
  counts: { campaigns: number; adsets: number; ads: number };
  payload: StructurePayload;
}

const rowSchema = z.record(z.string(), z.unknown());

function byId(left: StructureRow, right: StructureRow): number {
  const a = typeof left.id === "string" ? left.id : "";
  const b = typeof right.id === "string" ? right.id : "";
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

// UNVERIFIED(SPK-003): the default status filter of /campaigns, /adsets and /ads may hide archived or deleted objects
// that still have delivery
async function readEdge(
  graph: GraphGetter,
  input: StructureFetchInput,
  edge: string,
  fields: readonly string[],
): Promise<StructureRow[]> {
  const rows = await paginate(graph, {
    path: `${accountPath(input.accountId)}/${edge}`,
    fields,
    item: rowSchema,
    credential: input.credential,
    maxPages: input.params.maxPages,
    limit: input.params.pageLimit,
    onTruncate: "throw",
  });
  return rows.toSorted(byId);
}

export const MAX_UNLISTED_CAMPAIGNS = 50;

// Every effective_status of the campaigns edge filter but DELETED, which Meta documents as an error in an edge filter.
const LISTED_AND_ARCHIVED = JSON.stringify([
  "ACTIVE",
  "PAUSED",
  "ARCHIVED",
  "IN_PROCESS",
  "WITH_ISSUES",
  "CAMPAIGN_PAUSED",
  "ADSET_PAUSED",
  "PENDING_REVIEW",
  "DISAPPROVED",
  "PREAPPROVED",
  "PENDING_BILLING_INFO",
]);

interface UnlistedRows {
  campaigns: StructureRow[];
  adsets: StructureRow[];
  ads: StructureRow[];
}

async function readChildren(
  graph: GraphGetter,
  input: StructureFetchInput,
  campaignId: string,
  edge: "adsets" | "ads",
  fields: readonly string[],
): Promise<StructureRow[]> {
  return paginate(
    graph,
    {
      path: `${campaignId}/${edge}`,
      fields,
      item: rowSchema,
      credential: input.credential,
      maxPages: input.params.maxPages,
      limit: input.params.pageLimit,
      params: { effective_status: LISTED_AND_ARCHIVED },
    },
    input.logger,
  );
}

// An edge read without a status filter leaves out archived and deleted objects, yet Meta serves either by its id
// (Marketing API, "Storing and retrieving ad objects"). A Campaign that delivered and was archived later would stay a
// nameless placeholder without an App, so it is read by id, with its ad sets and Ads, archived ones included. Meta
// does not list the children of a deleted Campaign: it gets its name and status, and its App stays for a person.
async function readUnlisted(graph: GraphGetter, input: StructureFetchInput, ids: readonly string[]) {
  const rows: UnlistedRows = { campaigns: [], adsets: [], ads: [] };
  const logger = input.logger ?? silentLogger;
  for (const id of ids) {
    try {
      const campaign = rowSchema.parse(
        await graph.get<unknown>(id, { fields: CAMPAIGN_FIELDS.join(",") }, input.credential),
      );
      rows.campaigns.push(campaign);
      rows.adsets.push(...(await readChildren(graph, input, id, "adsets", AD_SET_FIELDS)));
      rows.ads.push(...(await readChildren(graph, input, id, "ads", AD_FIELDS)));
    } catch (error) {
      if (!(error instanceof GraphApiError) || error.kind !== "PERMANENT") {
        throw error;
      }
      logger.warn(`meta structure: Campaign ${id} cannot be read by id: ${error.message}`);
    }
  }
  return rows;
}

function merged(listed: StructureRow[], extra: StructureRow[]): StructureRow[] {
  const seen = new Set(listed.map((row) => row.id));
  return [...listed, ...extra.filter((row) => !seen.has(row.id))].toSorted(byId);
}

// The hierarchy Campaign, ad set, Ad with the Platform Media of each Ad, in one payload so that data-core upserts it
// together. The ad sets are there because the app a Campaign promotes is read from them.
export async function fetchStructurePayload(
  graph: GraphGetter,
  input: StructureFetchInput,
): Promise<StructureFetchResult> {
  const listedCampaigns = await readEdge(graph, input, "campaigns", CAMPAIGN_FIELDS);
  const listedAdsets = await readEdge(graph, input, "adsets", AD_SET_FIELDS);
  const listedAds = await readEdge(graph, input, "ads", AD_FIELDS);
  const listedIds = new Set(listedCampaigns.map((row) => row.id));
  const unlisted = (input.unlistedCampaigns ?? [])
    .filter((id) => !listedIds.has(id))
    .toSorted()
    .slice(0, MAX_UNLISTED_CAMPAIGNS);
  const extra = await readUnlisted(graph, input, unlisted);
  const campaigns = merged(listedCampaigns, extra.campaigns);
  const adsets = merged(listedAdsets, extra.adsets);
  const ads = merged(listedAds, extra.ads);
  return {
    counts: { campaigns: campaigns.length, adsets: adsets.length, ads: ads.length },
    payload: { campaigns, adsets, ads },
  };
}
