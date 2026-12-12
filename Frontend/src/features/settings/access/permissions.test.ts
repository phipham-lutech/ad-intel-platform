import { describe, expect, it } from "vitest";

import {
  buildMatrix,
  cellStateFor,
  effectivePermissions,
  changedOverrideCount,
  sameOverrides,
  toggleInSet,
  toggleOverride,
} from "./permissions";

import type { PermissionEntry } from "./permissions";

const entry = (feature: string, action: string, sensitive = false): PermissionEntry => ({
  key: `${feature}.${action}`,
  feature,
  action,
  sensitive,
});

describe("effective permissions", () => {
  it("is the role set plus grants minus revokes", () => {
    const base = new Set(["overview.view", "creatives.merge_split"]);
    const result = effectivePermissions(base, { grant: ["insights.review"], revoke: ["creatives.merge_split"] });
    expect([...result].sort()).toEqual(["insights.review", "overview.view"]);
  });

  it("lets revoke win over a grant of the same key", () => {
    const result = effectivePermissions(new Set(), { grant: ["fx.override"], revoke: ["fx.override"] });
    expect(result.size).toBe(0);
  });
});

describe("cell state and toggling", () => {
  const base = new Set(["overview.view"]);

  it("reports on, off, grant and revoke", () => {
    const overrides = { grant: ["fx.override"], revoke: ["overview.view"] };
    expect(cellStateFor("campaigns.view", base, overrides)).toBe("off");
    expect(cellStateFor("fx.override", base, overrides)).toBe("grant");
    expect(cellStateFor("overview.view", base, overrides)).toBe("revoke");
    expect(cellStateFor("overview.view", base, { grant: [], revoke: [] })).toBe("on");
  });

  it("turns a role permission into a revoke and an absent one into a grant", () => {
    expect(toggleOverride("overview.view", base, { grant: [], revoke: [] })).toEqual({
      grant: [],
      revoke: ["overview.view"],
    });
    expect(toggleOverride("fx.override", base, { grant: [], revoke: [] })).toEqual({
      grant: ["fx.override"],
      revoke: [],
    });
  });

  it("clears an existing override when toggled again", () => {
    expect(toggleOverride("fx.override", base, { grant: ["fx.override"], revoke: [] })).toEqual({
      grant: [],
      revoke: [],
    });
    expect(toggleOverride("overview.view", base, { grant: [], revoke: ["overview.view"] })).toEqual({
      grant: [],
      revoke: [],
    });
  });

  it("counts and compares overrides regardless of order", () => {
    const saved = { grant: ["a.b"], revoke: ["c.d"] };
    expect(changedOverrideCount(saved, { grant: ["a.b"], revoke: ["c.d"] })).toBe(0);
    expect(changedOverrideCount({ grant: ["a.b"], revoke: ["c.d", "e.f"] }, saved)).toBe(1);
    expect(changedOverrideCount({ grant: [], revoke: ["a.b"] }, saved)).toBe(2);
    expect(sameOverrides({ grant: ["a.b", "c.d"], revoke: [] }, { grant: ["c.d", "a.b"], revoke: [] })).toBe(true);
    expect(sameOverrides({ grant: ["a.b"], revoke: [] }, { grant: [], revoke: ["a.b"] })).toBe(false);
  });

  it("toggles membership in a set without mutating it", () => {
    const original = new Set(["a"]);
    expect([...toggleInSet("b", original)]).toEqual(["a", "b"]);
    expect([...toggleInSet("a", original)]).toEqual([]);
    expect([...original]).toEqual(["a"]);
  });
});

describe("matrix model", () => {
  it("groups catalog entries by feature and collects distinct actions in first-seen order", () => {
    const model = buildMatrix([
      entry("campaigns", "view"),
      entry("campaigns", "request_recommendation"),
      entry("fx", "view"),
    ]);
    expect(model.actions).toEqual(["view", "request_recommendation"]);
    expect(model.features.map((row) => row.feature)).toEqual(["campaigns", "fx"]);
    expect(model.features[1]?.entries.has("request_recommendation")).toBe(false);
  });
});
