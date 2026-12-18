import { enrichmentCreativesV1 } from "@adintel/contracts";
import { VIDEO_FACTS_STATUSES, videoFactsSchema, type VideoFacts, type VideoFactsStatus } from "@adintel/shared";
import { z } from "zod";

// Contract enrichment-creatives.v2 (docs/specs/2026-12-19-ads-management-video-facts-contract.md §2-3): every v1 field
// plus the video facts of the asset. The envelope is checked here; `video_facts` itself is checked per item, so one
// malformed analysis never rejects the page around it.
export const INVALID_FACTS_ERROR = "invalid_facts";

const MAX_ISSUES_REPORTED = 3;

export interface VideoFactsFields {
  video_facts_status: VideoFactsStatus;
  video_facts_error: string | null;
  video_facts: VideoFacts | null;
}

// A v1 item carries no video facts fields; a v2 item carries all three, already validated.
export type EnrichmentCreative = enrichmentCreativesV1.EnrichmentCreative & Partial<VideoFactsFields>;

export interface EnrichmentCreativesPage {
  schema_version: 1 | 2;
  items: EnrichmentCreative[];
  next_cursor: string | null;
}

const EnrichmentCreativeV2 = enrichmentCreativesV1.EnrichmentCreative.extend({
  video_facts_status: z.enum(VIDEO_FACTS_STATUSES),
  video_facts_error: z.string().min(1).max(64).nullable(),
  video_facts: z.record(z.string(), z.unknown()).nullable(),
});

const EnrichmentCreativesPageV2 = z.strictObject({
  schema_version: z.literal(2),
  items: z.array(EnrichmentCreativeV2).max(500),
  next_cursor: enrichmentCreativesV1.EnrichmentCreativesPage.shape.next_cursor,
});

export type FeedParse = { ok: true; page: EnrichmentCreativesPage } | { ok: false; contract: string; paths: string[] };

function issuePaths(error: z.ZodError): string[] {
  return error.issues.slice(0, MAX_ISSUES_REPORTED).map((issue) => issue.path.map(String).join(".") || "(root)");
}

// Only paths are reported, never values: facts carry transcripts and on-screen text.
export function readVideoFacts(
  assetId: string,
  status: VideoFactsStatus,
  error: string | null,
  facts: unknown,
  warn: (message: string) => void,
): VideoFactsFields {
  if (status !== "ready") {
    return { video_facts_status: status, video_facts_error: error, video_facts: null };
  }
  const parsed = videoFactsSchema.safeParse(facts);
  if (parsed.success) {
    return { video_facts_status: "ready", video_facts_error: null, video_facts: parsed.data };
  }
  warn(`enrichment-sync: asset ${assetId} has invalid video_facts at ${issuePaths(parsed.error).join(", ")}`);
  return { video_facts_status: "failed", video_facts_error: INVALID_FACTS_ERROR, video_facts: null };
}

function versionOf(body: unknown): unknown {
  return typeof body === "object" && body !== null && "schema_version" in body ? body.schema_version : undefined;
}

export function parseFeedPage(body: unknown, warn: (message: string) => void): FeedParse {
  if (versionOf(body) === 2) {
    const parsed = EnrichmentCreativesPageV2.safeParse(body);
    if (!parsed.success) return { ok: false, contract: "enrichment-creatives.v2", paths: issuePaths(parsed.error) };
    const items = parsed.data.items.map(({ video_facts_status, video_facts_error, video_facts, ...item }) => ({
      ...item,
      ...readVideoFacts(item.asset_id, video_facts_status, video_facts_error, video_facts, warn),
    }));
    return { ok: true, page: { schema_version: 2, items, next_cursor: parsed.data.next_cursor } };
  }
  const parsed = enrichmentCreativesV1.EnrichmentCreativesPage.safeParse(body);
  if (!parsed.success) return { ok: false, contract: "enrichment-creatives.v1", paths: issuePaths(parsed.error) };
  return { ok: true, page: parsed.data };
}
