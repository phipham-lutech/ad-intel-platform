import { describe, expect, it } from "vitest";

import { filterGroupOf, keepFilters, startKeeping } from "./keptFilters";

const APP_X = '{"app":"x"}';
const APP_Y = '{"app":"y"}';

describe("filterGroupOf", () => {
  it.each([
    ["/insights", "insights"],
    ["/creatives", "shared"],
    ["/creatives/c-1", "shared"],
    ["/campaigns", "shared"],
    ["/", "shared"],
    ["/settings/apps", "shared"],
  ])("puts %s in %s", (pathname, group) => {
    expect(filterGroupOf(pathname)).toBe(group);
  });
});

describe("keepFilters", () => {
  it("keeps a change for the group it was made in only", () => {
    const state = keepFilters(startKeeping("insights", "{}"), "insights", APP_X);
    expect(state.kept).toEqual({ insights: APP_X, shared: "{}" });
  });

  it("does not keep filters that came with a link from the other group until they change there", () => {
    const opened = keepFilters(startKeeping("insights", APP_X), "shared", APP_X);
    expect(opened.kept.shared).toBe("{}");
    expect(keepFilters(opened, "shared", APP_Y).kept).toEqual({ insights: APP_X, shared: APP_Y });
  });

  it("returns the same state when nothing changed", () => {
    const state = startKeeping("shared", APP_X);
    expect(keepFilters(state, "shared", APP_X)).toBe(state);
  });
});
