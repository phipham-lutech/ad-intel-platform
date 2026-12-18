import { videoFactsSchema, type VideoFacts } from "@adintel/shared";

import { VIDEO_FACTS } from "./testing/fakes";
import {
  PACE_FAST_ABOVE_CUTS_PER_10S,
  PACE_SLOW_BELOW_CUTS_PER_10S,
  measuredHookSeconds,
  measuredPace,
  measuredRows,
  paceBucketOf,
  renderVideoFacts,
  thumbnailEvidence,
  validEvidence,
} from "./video-facts";

const facts: VideoFacts = videoFactsSchema.parse(VIDEO_FACTS);

describe("paceBucketOf", () => {
  it("names its thresholds", () => {
    expect([PACE_SLOW_BELOW_CUTS_PER_10S, PACE_FAST_ABOVE_CUTS_PER_10S]).toEqual([2, 4]);
  });

  it.each([
    [0, "slow"],
    [1.99, "slow"],
    [2, "medium"],
    [3.5, "medium"],
    [4, "medium"],
    [4.01, "fast"],
    [12, "fast"],
  ] as const)("reads %f cuts per 10 s as %s", (cuts, bucket) => {
    expect(paceBucketOf(cuts)).toBe(bucket);
  });
});

describe("measured values", () => {
  it("reads the pace from the ffmpeg cuts with the cuts line as evidence", () => {
    expect(measuredPace(facts)).toEqual({
      value: "fast",
      evidence: [{ at_ms: null, quote: "14 cuts, 4.66 cuts per 10 s" }],
    });
  });

  it("rounds the hook moment to seconds and points at it", () => {
    expect(measuredHookSeconds(facts)).toEqual({
      value: "0",
      evidence: [{ at_ms: 400, quote: "hook moment at 400 ms: Sudden slap between two men" }],
    });
    const later = { ...facts, opening: { ...facts.opening, hook_moment_ms: 2600 } };
    expect(measuredHookSeconds(later)?.value).toBe("3");
  });

  it("has no hook_seconds when the facts found no hook moment", () => {
    const none = { ...facts, opening: { ...facts.opening, hook_moment_ms: null, hook_moment_description: null } };
    expect(measuredHookSeconds(none)).toBeNull();
  });

  it("writes measured rows at confidence 1 only for wanted Attributes and active catalog values", () => {
    const rows = measuredRows(facts, ["pace_bucket", "hook_seconds", "format"], { pace_bucket: ["slow", "fast"] });
    expect(rows.map((row) => [row.attribute, row.value, row.confidence, row.basis])).toEqual([
      ["pace_bucket", "fast", "1.000", "video_facts"],
      ["hook_seconds", "0", "1.000", "video_facts"],
    ]);
    expect(measuredRows(facts, ["pace_bucket"], { pace_bucket: ["slow"] })).toEqual([]);
    expect(measuredRows(facts, ["format"], { pace_bucket: ["fast"] })).toEqual([]);
  });
});

describe("renderVideoFacts", () => {
  const rendered = renderVideoFacts(facts);

  it("stamps every fact with its moment and keeps text in its own language", () => {
    expect(rendered).toContain("Video: 30040 ms long, 480x854, language en");
    expect(rendered).toContain("@0-2400 ms scene (medium, office, 3 people): A man in a suit slaps");
    expect(rendered).toContain('@600-2100 ms speech (on_screen): "You will never touch my daughter again."');
    expect(rendered).toContain('@27000 ms call to action (end_card): "Watch now"');
    expect(rendered).toContain("@400 ms hook moment at 400 ms: Sudden slap between two men");
    expect(rendered).toContain("Production: live action from 0 ms, film footage from 0 ms");
    expect(rendered).toContain("Edit (measured): 14 cuts, 4.66 cuts per 10 s, first cut at 2400 ms");
  });
});

describe("validEvidence", () => {
  const rendered = renderVideoFacts(facts);

  it("keeps a quote copied from the facts, whatever its case, quote marks or spacing", () => {
    expect(
      validEvidence([{ at_ms: 600, quote: "  you will NEVER touch   my daughter again " }], rendered, 30040),
    ).toEqual([{ at_ms: 600, quote: "you will NEVER touch my daughter again" }]);
    expect(validEvidence([{ at_ms: 27000, quote: '"Watch now"' }], rendered, 30040)).toHaveLength(1);
  });

  it("drops a quote that is not in the facts, empty, or a moment outside the video", () => {
    expect(validEvidence([{ at_ms: 400, quote: "A woman cries at a wedding" }], rendered, 30040)).toEqual([]);
    expect(validEvidence([{ at_ms: 400, quote: "   " }], rendered, 30040)).toEqual([]);
    expect(validEvidence([{ at_ms: 30041, quote: "Watch now" }], rendered, 30040)).toEqual([]);
    expect(validEvidence([{ at_ms: -1, quote: "Watch now" }], rendered, 30040)).toEqual([]);
    expect(validEvidence([{ at_ms: 1.5, quote: "Watch now" }], rendered, 30040)).toEqual([]);
    expect(validEvidence([{ at_ms: null, quote: "Watch now" }], rendered, 30040)).toEqual([]);
  });

  it("keeps the valid items of a mixed list, at most three", () => {
    const items = [
      { at_ms: 0, quote: "slaps a younger man" },
      { at_ms: 400, quote: "invented" },
      { at_ms: 400, quote: "Sudden slap" },
      { at_ms: 600, quote: "my daughter" },
      { at_ms: 27000, quote: "Watch now" },
    ];
    expect(validEvidence(items, rendered, 30040).map((item) => item.at_ms)).toEqual([0, 400, 600]);
  });
});

describe("thumbnailEvidence", () => {
  it("keeps non-empty notes without a moment", () => {
    expect(
      thumbnailEvidence([
        { at_ms: 1200, quote: " face close-up " },
        { at_ms: null, quote: "" },
      ]),
    ).toEqual([{ at_ms: null, quote: "face close-up" }]);
  });
});
