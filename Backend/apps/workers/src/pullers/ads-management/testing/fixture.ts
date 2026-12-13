import { enrichmentCreativesV1 } from "@adintel/contracts";

import type { EnrichmentCreative, EnrichmentCreativesPage } from "../client";

const SHA = "a".repeat(64);

const NAMING_NONE = {
  app_code: null,
  project: null,
  concept: null,
  execution: null,
  hook: null,
  naming_type: null,
  market: null,
  language: null,
  date_raw: null,
  naming_ratio: null,
  seq: null,
};

export function creative(index: number, updatedAt: string, overrides: Partial<EnrichmentCreative> = {}) {
  const suffix = index.toString(16).padStart(12, "0");
  return enrichmentCreativesV1.EnrichmentCreative.parse({
    asset_id: `00000000-0000-4000-8000-${suffix}`,
    sha256: SHA,
    original_name: `HOOKA_Spring_Concept${String(index)}_v1_9x16.mp4`,
    mime_type: "video/mp4",
    updated_at: updatedAt,
    naming: { ...NAMING_NONE, app_code: "HOOKA", project: "Spring", market: "VN" },
    media: { width: 1080, height: 1920, aspect_ratio: "9:16", orientation: "PORTRAIT", duration_ms: 15000 },
    analysis: {
      summary: "A short product demo with on-screen text.",
      visual_style: ["ugc"],
      detected_hooks: ["question"],
      language: "vi",
      has_text: true,
      confidence: 0.87,
    },
    platform_refs: [{ platform: "META", ad_account_external_id: "act_123", external_ref: "video_77" }],
    ad_refs: [{ platform: "META", ad_account_external_id: "act_123", external_ad_id: "ad_9" }],
    ...overrides,
  });
}

export function page(items: EnrichmentCreative[], nextCursor: string | null = null): EnrichmentCreativesPage {
  return enrichmentCreativesV1.EnrichmentCreativesPage.parse({ schema_version: 1, items, next_cursor: nextCursor });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
