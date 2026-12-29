import { describe, expect, it } from "vitest";

import { activeKeyFor, NAV_GROUPS, permissionsFor, toAppPath, visibleGroups } from "./nav";

describe("activeKeyFor", () => {
  it.each([
    ["/", "overview"],
    ["/campaigns", "campaigns"],
    ["/campaigns/c1", "campaigns"],
    ["/creatives/cr2", "creatives"],
    ["/insights", "insights"],
    ["/health", "health"],
    ["/settings", "settings"],
    ["/settings/users", "settings"],
  ])("maps %s to %s", (path, key) => {
    expect(activeKeyFor(path)).toBe(key);
  });

  it("does not match by plain prefix and returns an empty key for unlisted pages", () => {
    expect(activeKeyFor("/campaigns-archive")).toBe("");
    expect(activeKeyFor("/dev/components")).toBe("");
  });
});

describe("nav definitions", () => {
  it("has unique keys and unique paths", () => {
    const all = NAV_GROUPS.flatMap((group) => group.items);
    expect(new Set(all.map((n) => n.key)).size).toBe(all.length);
    expect(new Set(all.map((n) => n.to)).size).toBe(all.length);
  });

  it("keeps settings in the last group", () => {
    expect(NAV_GROUPS.at(-1)?.items.map((item) => item.key)).toEqual(["settings"]);
  });

  it("falls back to the root for an unknown path", () => {
    expect(toAppPath("/nope")).toBe("/");
    expect(toAppPath("/health")).toBe("/health");
  });
});

describe("nav by permission", () => {
  const keysFor = (...held: string[]): string[] =>
    visibleGroups((keys) => keys.some((key) => held.includes(key))).flatMap((group) =>
      group.items.map((item) => item.key),
    );

  it("keeps only the pages the User may open and drops empty groups", () => {
    expect(keysFor("campaigns.view", "data_health.view")).toEqual(["campaigns", "health"]);
    expect(keysFor()).toEqual([]);
  });

  it("shows Settings when any of its sections is open", () => {
    expect(keysFor("audit.view")).toEqual(["settings"]);
  });

  it("asks for the permission of the settings section, not of Settings as a whole", () => {
    expect(permissionsFor("/settings/users")).toEqual(["users.view"]);
    expect(permissionsFor("/settings/roles")).toEqual(["roles.view"]);
    expect(permissionsFor("/campaigns/c1")).toEqual(["campaigns.view"]);
    expect(permissionsFor("/profile")).toBeNull();
  });
});
