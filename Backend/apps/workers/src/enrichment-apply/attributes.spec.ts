import { deriveAttributes } from "./attributes";
import { creative } from "../pullers/ads-management/testing/fixture";

import type { AttributeCatalog } from "@adintel/shared";

const CATALOG: AttributeCatalog = {
  format: ["ugc", "static"],
  concept: ["before_after", "tutorial"],
  hook_type: ["question", "shock"],
  opening_visual: ["face", "gameplay"],
  aspect_ratio: ["9x16", "1x1"],
};

const NO_NAMING = {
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

function byAttribute(entries: ReturnType<typeof deriveAttributes>): Record<string, string> {
  return Object.fromEntries(entries.map((entry) => [entry.attribute, `${entry.value}@${entry.confidence}`]));
}

describe("deriveAttributes", () => {
  it("maps media, naming parts and analysis onto catalog values with their confidence", () => {
    const item = creative(1, "2026-12-14T00:00:00Z", {
      naming: { ...NO_NAMING, concept: "Before_After", hook: "shock" },
      analysis: {
        summary: "demo",
        visual_style: ["cartoon", "face"],
        detected_hooks: ["question"],
        language: "vi",
        has_text: true,
        confidence: 0.87,
      },
    });
    expect(byAttribute(deriveAttributes(item, CATALOG))).toEqual({
      aspect_ratio: "9x16@1.000",
      concept: "before_after@0.950",
      hook_type: "shock@0.950",
      opening_visual: "face@0.870",
    });
  });

  it("uses the analysis for hook_type when the file name has no hook", () => {
    const item = creative(1, "2026-12-14T00:00:00Z");
    expect(byAttribute(deriveAttributes(item, CATALOG)).hook_type).toBe("question@0.870");
  });

  it("drops values that are not in the catalog instead of guessing", () => {
    const item = creative(1, "2026-12-14T00:00:00Z", {
      naming: { ...NO_NAMING, concept: "unlisted", hook: "unlisted" },
      analysis: null,
    });
    expect(byAttribute(deriveAttributes(item, CATALOG))).toEqual({ aspect_ratio: "9x16@1.000" });
    expect(deriveAttributes(item, {})).toEqual([]);
  });

  it("falls back to the ratio in the file name and labels an image as static", () => {
    const item = creative(1, "2026-12-14T00:00:00Z", {
      mime_type: "image/png",
      media: { width: null, height: null, aspect_ratio: null, orientation: null, duration_ms: null },
      naming: { ...NO_NAMING, naming_ratio: "1x1" },
      analysis: null,
    });
    expect(byAttribute(deriveAttributes(item, CATALOG))).toEqual({
      aspect_ratio: "1x1@0.950",
      format: "static@1.000",
    });
  });
});
