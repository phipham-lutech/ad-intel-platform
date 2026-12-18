import { THUMBNAIL_MAX_THOUSANDTHS, applyConfidencePolicy, bandOf, confidenceThousandths } from "./policy";

import type { BasisRule, ModelAttribute } from "./policy";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

const catalog: AttributeCatalog = {
  format: ["ugc", "motion", "gameplay"],
  hook_type: ["question", "shock"],
  cta: ["install_now"],
};

describe("bandOf", () => {
  it.each([
    [1000, "applied"],
    [900, "applied"],
    [899, "queued"],
    [700, "queued"],
    [699, "discarded"],
    [0, "discarded"],
  ] as const)("puts %i thousandths in the %s band", (thousandths, band) => {
    expect(bandOf(thousandths)).toBe(band);
  });
});

describe("confidenceThousandths", () => {
  it("rounds to the three decimals the column keeps", () => {
    expect(confidenceThousandths(0.8995)).toBe(900);
    expect(confidenceThousandths(0.6994)).toBe(699);
  });

  it.each([-0.1, 1.01, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s", (value) => {
    expect(confidenceThousandths(value)).toBeNull();
  });
});

const VIDEO: BasisRule = { basis: "video_facts", renderedFacts: "@100 ms scene: a man slaps a man", durationMs: 1000 };
const EVIDENCE = [{ at_ms: 100, quote: "a man slaps a man" }];

function m(attribute: CreativeAttribute, value: string, confidence: number): ModelAttribute {
  return { attribute, value, confidence, evidence: EVIDENCE };
}

function row(attribute: CreativeAttribute, value: string, confidence: string) {
  return { attribute, value, confidence, basis: "video_facts", evidence: EVIDENCE };
}

describe("applyConfidencePolicy", () => {
  const wanted = ["format", "hook_type", "hook_seconds"] as const;

  it("applies at 0.9, queues from 0.7 to below 0.9 and drops below 0.7", () => {
    const result = applyConfidencePolicy(
      [m("format", "ugc", 0.9), m("hook_type", "question", 0.7), m("hook_seconds", "2", 0.69)],
      wanted,
      catalog,
      VIDEO,
    );
    expect(result.applied).toBe(1);
    expect(result.queued).toBe(1);
    expect(result.discarded).toBe(1);
    expect(result.rows).toEqual([row("format", "ugc", "0.900"), row("hook_type", "question", "0.700")]);
  });

  it("drops a value outside the admin catalog, an attribute that was not asked and a repeated attribute", () => {
    const result = applyConfidencePolicy(
      [
        m("format", "hologram", 0.99),
        m("cta", "install_now", 0.99),
        m("hook_type", "shock", 0.95),
        m("hook_type", "question", 0.95),
      ],
      wanted,
      catalog,
      VIDEO,
    );
    expect(result.rows).toEqual([row("hook_type", "shock", "0.950")]);
    expect(result.discarded).toBe(3);
  });

  it("writes the catalog spelling of a value", () => {
    const result = applyConfidencePolicy([m("format", "  UGC ", 0.95)], wanted, catalog, VIDEO);
    expect(result.rows[0]?.value).toBe("ugc");
  });

  it("accepts a plain decimal hook_seconds and rejects text around the number", () => {
    const result = applyConfidencePolicy(
      [m("hook_seconds", "2.5", 0.92), m("format", "ugc", 0.92)],
      ["hook_seconds"],
      catalog,
      VIDEO,
    );
    expect(result.rows).toEqual([row("hook_seconds", "2.5", "0.920")]);
    const text = applyConfidencePolicy([m("hook_seconds", "2s", 0.95)], wanted, catalog, VIDEO);
    expect(text.rows).toEqual([]);
  });

  it("drops an answer whose confidence is outside 0 to 1", () => {
    const result = applyConfidencePolicy([m("format", "ugc", 90)], wanted, catalog, VIDEO);
    expect(result.rows).toEqual([]);
    expect(result.discarded).toBe(1);
  });
});

describe("applyConfidencePolicy with a thumbnail basis", () => {
  it("caps a kept value at 0.5, counts it as queued and still drops a guess below 0.7", () => {
    expect(THUMBNAIL_MAX_THOUSANDTHS).toBe(500);
    const result = applyConfidencePolicy(
      [
        { attribute: "format", value: "ugc", confidence: 0.98, evidence: [{ at_ms: 5, quote: "selfie video" }] },
        { attribute: "hook_type", value: "shock", confidence: 0.69, evidence: [] },
      ],
      ["format", "hook_type"],
      catalog,
      { basis: "thumbnail" },
    );
    expect(result).toEqual({
      rows: [
        {
          attribute: "format",
          value: "ugc",
          confidence: "0.500",
          basis: "thumbnail",
          evidence: [{ at_ms: null, quote: "selfie video" }],
        },
      ],
      applied: 0,
      queued: 1,
      discarded: 1,
    });
  });
});

describe("applyConfidencePolicy with a video facts basis", () => {
  it("drops a confident value whose evidence is not in the facts", () => {
    const result = applyConfidencePolicy(
      [{ attribute: "format", value: "ugc", confidence: 0.99, evidence: [{ at_ms: 100, quote: "a woman cries" }] }],
      ["format"],
      catalog,
      VIDEO,
    );
    expect(result).toMatchObject({ rows: [], applied: 0, discarded: 1 });
  });
});
