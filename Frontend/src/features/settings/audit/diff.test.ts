import { describe, expect, it } from "vitest";

import { diffRecords } from "./diff";

describe("diffRecords", () => {
  it("lists only changed keys, sorted, with null for a missing side", () => {
    const rows = diffRecords(
      { grant: [], note: "same", gone: 1 },
      { grant: ["insights.review"], note: "same", added: true },
    );
    expect(rows).toEqual([
      { key: "added", before: null, after: "true" },
      { key: "gone", before: "1", after: null },
      { key: "grant", before: "[]", after: '["insights.review"]' },
    ]);
  });

  it("treats a null record as empty", () => {
    expect(diffRecords(null, { name: "x" })).toEqual([{ key: "name", before: null, after: "x" }]);
    expect(diffRecords(null, null)).toEqual([]);
  });
});
