import { matchAdjustTokens, type UnmappedApp } from "./token-match";

import type { AdjustAppListing } from "./apps";

const GAME: UnmappedApp = { appId: "app-game", storeId: "com.example.game", os: "android" };
const IOS_BY_NUMBER: UnmappedApp = { appId: "app-ios-number", storeId: "6756290492", os: "ios" };
const IOS_BY_BUNDLE: UnmappedApp = { appId: "app-ios-bundle", storeId: "com.example.ios", os: "ios" };

function listing(appToken: string, stores: AdjustAppListing["stores"]): AdjustAppListing {
  return { appToken, name: appToken, stores };
}

const ANDROID_GAME = listing("tokgame", [{ os: "android", storeId: "com.example.game", bundleId: "com.example.game" }]);
const IOS_APP = listing("tokios", [{ os: "ios", storeId: "6756290492", bundleId: "com.example.ios" }]);

describe("matchAdjustTokens", () => {
  it("matches on Store ID and OS", () => {
    expect(matchAdjustTokens([GAME], [ANDROID_GAME, IOS_APP], new Set())).toEqual({
      matched: [{ appId: "app-game", appToken: "tokgame" }],
      ambiguous: [],
      missing: [],
    });
  });

  it("matches an iOS App by its App Store number or by its bundle id", () => {
    expect(matchAdjustTokens([IOS_BY_NUMBER], [IOS_APP], new Set()).matched).toEqual([
      { appId: "app-ios-number", appToken: "tokios" },
    ]);
    expect(matchAdjustTokens([IOS_BY_BUNDLE], [IOS_APP], new Set()).matched).toEqual([
      { appId: "app-ios-bundle", appToken: "tokios" },
    ]);
  });

  it("does not match across OS", () => {
    const iosTwin: UnmappedApp = { ...GAME, appId: "app-game-ios", os: "ios" };
    expect(matchAdjustTokens([iosTwin], [ANDROID_GAME], new Set())).toEqual({
      matched: [],
      ambiguous: [],
      missing: ["app-game-ios"],
    });
  });

  it("leaves a Store ID that several Adjust apps share to an admin", () => {
    const twin = listing("tokgame2", ANDROID_GAME.stores);
    expect(matchAdjustTokens([GAME], [ANDROID_GAME, twin], new Set())).toEqual({
      matched: [],
      ambiguous: [{ appId: "app-game", appTokens: ["tokgame", "tokgame2"] }],
      missing: [],
    });
  });

  it("does not offer a token another App already holds", () => {
    const twin = listing("tokgame2", ANDROID_GAME.stores);
    expect(matchAdjustTokens([GAME], [ANDROID_GAME, twin], new Set(["tokgame2"])).matched).toEqual([
      { appId: "app-game", appToken: "tokgame" },
    ]);
    expect(matchAdjustTokens([GAME], [ANDROID_GAME], new Set(["tokgame"])).missing).toEqual(["app-game"]);
  });

  it("gives no token when two Apps reach the same one", () => {
    expect(matchAdjustTokens([IOS_BY_NUMBER, IOS_BY_BUNDLE], [IOS_APP], new Set())).toEqual({
      matched: [],
      ambiguous: [
        { appId: "app-ios-number", appTokens: ["tokios"] },
        { appId: "app-ios-bundle", appTokens: ["tokios"] },
      ],
      missing: [],
    });
  });
});
