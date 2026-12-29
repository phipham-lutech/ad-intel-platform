import { describe, expect, it } from "vitest";

import account from "../../locales/vi/account.json";

import { AVATAR_FILE_IDS, AVATAR_THEMES, avatarIdsOf, avatarUrl, themeOf } from "./avatars";

describe("avatar catalog", () => {
  it("has one picture and one Vietnamese name per id", () => {
    const ids = AVATAR_THEMES.flatMap(avatarIdsOf).sort();
    expect(ids).toHaveLength(100);
    expect([...AVATAR_FILE_IDS].sort()).toEqual(ids);
    expect(Object.keys(account.avatar.name).sort()).toEqual(ids);
  });

  it("falls back for no avatar and for an id this build does not know", () => {
    expect(avatarUrl(null)).toBeUndefined();
    expect(avatarUrl("space-rover")).toBeUndefined();
    expect(themeOf("space-rover")).toBe("work");
    expect(themeOf("plant-cherry-blossom")).toBe("plant");
  });
});
