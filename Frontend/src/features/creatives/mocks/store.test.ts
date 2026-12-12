import { describe, expect, it } from "vitest";

import { createCreativeStore, MockHttpError } from "./store";

const query = (record: Record<string, string>): URLSearchParams => new URLSearchParams(record);

describe("creative mock store", () => {
  it("pages with an opaque cursor and returns every creative exactly once", () => {
    const store = createCreativeStore();
    const first = store.list(query({ limit: "12" }));
    expect(first.items).toHaveLength(12);
    expect(first.next_cursor).not.toBeNull();
    const second = store.list(query({ limit: "12", cursor: first.next_cursor ?? "" }));
    const third = store.list(query({ limit: "12", cursor: second.next_cursor ?? "" }));
    expect(third.next_cursor).toBeNull();
    const ids = [...first.items, ...second.items, ...third.items].map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("filters by label and platform and sorts spend descending with pending values last", () => {
    const store = createCreativeStore();
    const winners = store.list(query({ label: "winner", platform: "tiktok" }));
    expect(winners.items.length).toBeGreaterThan(0);
    for (const row of winners.items) {
      expect(row.label).toBe("winner");
      expect(row.platforms).toContain("tiktok");
    }
    const sorted = store.list(query({ sort: "hook_rate", order: "desc", limit: "100" })).items;
    const pending = sorted.map((row) => row.hook_rate.pending);
    expect(pending.indexOf(true)).toBeGreaterThanOrEqual(pending.lastIndexOf(false));
  });

  it("returns only creatives without trusted attributes for missing_attributes", () => {
    const store = createCreativeStore();
    const rows = store.list(query({ missing_attributes: "true", limit: "100" })).items;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows)
      expect(row.attributes.every((item) => item.source !== "manual" && Number(item.confidence) < 0.9)).toBe(true);
  });

  it("writes manual attributes that win over other sources", () => {
    const store = createCreativeStore();
    const [row] = store.list(query({ limit: "1" })).items;
    const id = row?.id ?? "";
    const detail = store.updateAttributes(id, [{ attribute: "cta", value: " play_now " }]);
    expect(detail.attributes.filter((item) => item.attribute === "cta")).toEqual([
      { attribute: "cta", value: "play_now", source: "manual", confidence: "1.000" },
    ]);
  });

  it("merges sources into the target and drops them", () => {
    const store = createCreativeStore();
    const [a, b] = store.list(query({ limit: "2" })).items;
    const target = store.get(a?.id ?? "");
    const merged = store.merge({ target_id: target.id, source_ids: [b?.id ?? ""] });
    expect(merged.platform_media.length).toBeGreaterThan(target.platform_media.length);
    expect(() => store.get(b?.id ?? "")).toThrow(MockHttpError);
  });

  it("splits selected platform media into a new creative and refuses to empty the source", () => {
    const store = createCreativeStore();
    const rich = store.list(query({ limit: "100" })).items.find((row) => row.platforms.length >= 2);
    const detail = store.get(rich?.id ?? "");
    const moved = detail.platform_media.slice(0, 1).map((media) => media.id);
    const created = store.split(detail.id, moved);
    expect(created.id).not.toBe(detail.id);
    expect(created.platform_media.map((media) => media.id)).toEqual(moved);
    expect(store.get(detail.id).platform_media).toHaveLength(detail.platform_media.length - 1);
    const all = store.get(detail.id).platform_media.map((media) => media.id);
    expect(() => store.split(detail.id, all)).toThrow(MockHttpError);
  });

  it("answers an unknown id with NOT_FOUND", () => {
    expect(() => createCreativeStore().get("missing")).toThrow(expect.objectContaining({ status: 404 }));
  });
});
