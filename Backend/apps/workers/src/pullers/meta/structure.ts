import { paginate, type GraphGetter, type MetaCredential } from "@adintel/platform-clients";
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

// The hierarchy Campaign, ad set, Ad with the Platform Media of each Ad, in one payload so that data-core upserts it
// together. The ad sets are there because the app a Campaign promotes is read from them.
export async function fetchStructurePayload(
  graph: GraphGetter,
  input: StructureFetchInput,
): Promise<StructureFetchResult> {
  const campaigns = await readEdge(graph, input, "campaigns", CAMPAIGN_FIELDS);
  const adsets = await readEdge(graph, input, "adsets", AD_SET_FIELDS);
  const ads = await readEdge(graph, input, "ads", AD_FIELDS);
  return {
    counts: { campaigns: campaigns.length, adsets: adsets.length, ads: ads.length },
    payload: { campaigns, adsets, ads },
  };
}
