import { applyConfidencePolicy, bandOf, confidenceThousandths } from "./policy";

import type { AttributeCatalog } from "@adintel/shared";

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

describe("applyConfidencePolicy", () => {
  const wanted = ["format", "hook_type", "hook_seconds"] as const;

  it("applies at 0.9, queues from 0.7 to below 0.9 and drops below 0.7", () => {
    const result = applyConfidencePolicy(
      [
        { attribute: "format", value: "ugc", confidence: 0.9 },
        { attribute: "hook_type", value: "question", confidence: 0.7 },
        { attribute: "hook_seconds", value: "2", confidence: 0.69 },
      ],
      wanted,
      catalog,
    );
    expect(result.applied).toBe(1);
    expect(result.queued).toBe(1);
    expect(result.discarded).toBe(1);
    expect(result.rows).toEqual([
      { attribute: "format", value: "ugc", confidence: "0.900" },
      { attribute: "hook_type", value: "question", confidence: "0.700" },
    ]);
  });

  it("drops a value outside the admin catalog, an attribute that was not asked and a repeated attribute", () => {
    const result = applyConfidencePolicy(
      [
        { attribute: "format", value: "hologram", confidence: 0.99 },
        { attribute: "cta", value: "install_now", confidence: 0.99 },
        { attribute: "hook_type", value: "shock", confidence: 0.95 },
        { attribute: "hook_type", value: "question", confidence: 0.95 },
      ],
      wanted,
      catalog,
    );
    expect(result.rows).toEqual([{ attribute: "hook_type", value: "shock", confidence: "0.950" }]);
    expect(result.discarded).toBe(3);
  });

  it("writes the catalog spelling of a value", () => {
    const result = applyConfidencePolicy([{ attribute: "format", value: "  UGC ", confidence: 0.95 }], wanted, catalog);
    expect(result.rows[0]?.value).toBe("ugc");
  });

  it("accepts a plain decimal hook_seconds and rejects text around the number", () => {
    const result = applyConfidencePolicy(
      [
        { attribute: "hook_seconds", value: "2.5", confidence: 0.92 },
        { attribute: "format", value: "ugc", confidence: 0.92 },
      ],
      ["hook_seconds"],
      catalog,
    );
    expect(result.rows).toEqual([{ attribute: "hook_seconds", value: "2.5", confidence: "0.920" }]);
    const text = applyConfidencePolicy([{ attribute: "hook_seconds", value: "2s", confidence: 0.95 }], wanted, catalog);
    expect(text.rows).toEqual([]);
  });

  it("drops an answer whose confidence is outside 0 to 1", () => {
    const result = applyConfidencePolicy([{ attribute: "format", value: "ugc", confidence: 90 }], wanted, catalog);
    expect(result.rows).toEqual([]);
    expect(result.discarded).toBe(1);
  });
});
