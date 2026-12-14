import { parseAdjustApps } from "./apps";
import { AdjustPlatformError } from "./errors";

function store(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    store_type: "google_play",
    store_id: "com.example.game",
    bundle_id: "com.example.game",
    configured: true,
    platform: "android",
    default_store: true,
    app_state: "unknown",
    ...overrides,
  };
}

describe("parseAdjustApps", () => {
  it("keeps the app token, the name and only the configured Android and iOS stores", () => {
    const apps = parseAdjustApps({
      apps: [
        {
          id: "tokandroid01",
          name: "Example Game",
          default_store_app_id: "com.example.game",
          stores: {
            google_play: store({}),
            amazon: store({ store_type: "amazon", store_id: "amazon_tokandroid01", configured: false }),
            steam_pc: store({ store_type: "steam_pc", store_id: "steam_pc_x", platform: "windows" }),
          },
        },
        {
          id: "tokios000001",
          name: "Example iOS",
          stores: {
            app_store: store({
              store_type: "app_store",
              store_id: "6756290492",
              bundle_id: "com.example.ios",
              platform: "ios",
            }),
          },
        },
      ],
    });
    expect(apps).toEqual([
      {
        appToken: "tokandroid01",
        name: "Example Game",
        stores: [{ os: "android", storeId: "com.example.game", bundleId: "com.example.game" }],
      },
      {
        appToken: "tokios000001",
        name: "Example iOS",
        stores: [{ os: "ios", storeId: "6756290492", bundleId: "com.example.ios" }],
      },
    ]);
  });

  it("keeps an app with no configured store, with no store to match", () => {
    expect(parseAdjustApps({ apps: [{ id: "tok", name: "Draft", default_store_app_id: null, stores: {} }] })).toEqual([
      { appToken: "tok", name: "Draft", stores: [] },
    ]);
  });

  it("skips an entry without a token and a store without a store id", () => {
    const apps = parseAdjustApps({
      apps: [
        { name: "no token", stores: {} },
        { id: "tok", name: "Partial", stores: { google_play: store({ store_id: "" }), other: "junk" } },
      ],
    });
    expect(apps).toEqual([{ appToken: "tok", name: "Partial", stores: [] }]);
  });

  it("rejects a body without the apps list", () => {
    expect(() => parseAdjustApps([])).toThrow(AdjustPlatformError);
    expect(() => parseAdjustApps({ apps: "x" })).toThrow(AdjustPlatformError);
  });
});
