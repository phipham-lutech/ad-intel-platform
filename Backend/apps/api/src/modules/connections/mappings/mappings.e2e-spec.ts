import { AdjustPlatformError } from "@adintel/platform-clients";

import { AnalyticsReadCache } from "../../analytics/analytics-read.cache";
import { createConnectionsTestApp } from "../testing/connections-test-app";

import type { ConnectionsTestApp } from "../testing/connections-test-app";

describe("adjust mappings and campaign app assignment", () => {
  let t: ConnectionsTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createConnectionsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin", allApps: true });
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("the overview and Campaign list kept for a moment", () => {
    let read: jest.Mock<Promise<string>>;
    const list = () => t.app.get(AnalyticsReadCache, { strict: false }).load("campaign-list", {}, read);

    beforeEach(async () => {
      read = jest.fn(() => Promise.resolve("rows"));
      await list();
      await list();
      expect(read).toHaveBeenCalledTimes(1);
    });

    it("are read again after a Campaign or an Adjust token is mapped", async () => {
      const app = t.store.addApp("Bubble Shooter", "android");
      const campaign = t.store.addCampaign(null, "platform");
      const assigned = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: app.id },
      });
      expect(assigned.status).toBe(200);
      await list();
      expect(read).toHaveBeenCalledTimes(2);

      const token = { adjust_app_token: "abc123def456" };
      const saved = await t.request("PUT", `/adjust-mappings/${app.id}`, { headers: admin, payload: token });
      expect(saved.status).toBe(200);
      await list();
      expect(read).toHaveBeenCalledTimes(3);
    });

    it.each([
      ["POST", "/apps"],
      ["PUT", "/apps/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21"],
      ["PUT", "/apps/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21/revenue-settings"],
    ] as const)("are read again after %s %s, even when it fails", async (method, path) => {
      expect((await t.request(method, path, { headers: admin, payload: {} })).status).toBe(400);
      await list();
      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  describe("adjust mappings", () => {
    it("lists every App with its token, null when none is set, and saves a token per App", async () => {
      const android = t.store.addApp("Bubble Shooter", "android");
      const ios = t.store.addApp("Bubble Shooter", "ios");

      const saved = await t.request("PUT", `/adjust-mappings/${android.id}`, {
        headers: admin,
        payload: { adjust_app_token: "abc123def456" },
      });
      const list = await t.request("GET", "/adjust-mappings", { headers: admin });

      expect(saved.body).toEqual({
        app_id: android.id,
        app_name: "Bubble Shooter",
        os: "android",
        adjust_app_token: "abc123def456",
        adjust_token_source: "manual",
      });
      expect((list.body as { items: unknown[] }).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ app_id: android.id, adjust_app_token: "abc123def456" }),
          expect.objectContaining({ app_id: ios.id, os: "ios", adjust_app_token: null, adjust_token_source: null }),
        ]),
      );
    });

    it("tells the workers an App got a token by hand, and still saves it when that signal fails", async () => {
      const first = t.store.addApp("Bubble Shooter", "android");
      const second = t.store.addApp("Bubble Shooter", "ios");

      await t.request("PUT", `/adjust-mappings/${first.id}`, { headers: admin, payload: { adjust_app_token: "tok1" } });
      t.events.failNext = true;
      const lost = await t.request("PUT", `/adjust-mappings/${second.id}`, {
        headers: admin,
        payload: { adjust_app_token: "tok2" },
      });

      expect(t.events.adjustTokensSet).toEqual([first.id]);
      expect(lost.status).toBe(200);
    });

    it("refuses a token another App already uses, an unknown App and an empty token", async () => {
      const first = t.store.addApp("A");
      const second = t.store.addApp("B");
      await t.request("PUT", `/adjust-mappings/${first.id}`, { headers: admin, payload: { adjust_app_token: "tok" } });

      const duplicate = await t.request("PUT", `/adjust-mappings/${second.id}`, {
        headers: admin,
        payload: { adjust_app_token: "tok" },
      });
      const unknown = await t.request("PUT", "/adjust-mappings/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21", {
        headers: admin,
        payload: { adjust_app_token: "x" },
      });
      const empty = await t.request("PUT", `/adjust-mappings/${second.id}`, {
        headers: admin,
        payload: { adjust_app_token: " " },
      });

      expect(duplicate).toEqual({ status: 409, body: { code: "ADJUST_TOKEN_IN_USE" } });
      expect(unknown).toEqual({ status: 404, body: { code: "APP_NOT_FOUND" } });
      expect(empty.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "adjust_app_token" } });
    });

    it("only shows and changes the Apps in the caller's App Scope", async () => {
      const mine = t.store.addApp("Mine");
      const other = t.store.addApp("Other");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [mine.id] });

      const list = await t.request("GET", "/adjust-mappings", { headers: scoped });
      const write = await t.request("PUT", `/adjust-mappings/${other.id}`, {
        headers: scoped,
        payload: { adjust_app_token: "x" },
      });

      expect((list.body as { items: { app_id: string }[] }).items.map((item) => item.app_id)).toEqual([mine.id]);
      expect(write).toEqual({ status: 404, body: { code: "APP_NOT_FOUND" } });
    });
  });

  describe("sync the Adjust tokens of Apps without one", () => {
    const sync = (headers = admin) => t.request("POST", "/adjust-mappings/sync", { headers });
    const store = (appToken: string, name: string, storeId: string) => ({
      appToken,
      name,
      stores: [{ os: "android" as const, storeId, bundleId: null }],
    });
    const connect = async (): Promise<void> => {
      await t.stepUp(admin);
      const created = await t.request("POST", "/credentials", {
        headers: admin,
        payload: { provider: "adjust", kind: "api_token", label: "Adjust", secret: { api_token: "adjust-token" } },
      });
      expect(created.status).toBe(201);
    };

    it("saves what the Store ID or the Campaign IDs settle, and lists the rest with what it found", async () => {
      await connect();
      const byStore = t.store.addApp("Puzzle", "android", "com.example.puzzle");
      const byCampaign = t.store.addApp("Voice", "android", "com.example.voice");
      const unknown = t.store.addApp("Notes", "android", "com.example.notes");
      const held = t.store.addApp("Held");
      held.adjustToken = "held";
      t.adjustClient.listApps.mockResolvedValue([
        store("tok1", "Puzzle Adjust", "com.example.puzzle"),
        store("tok2", "Voice Adjust", "com.example.typo"),
        store("held", "Held Adjust", "com.example.held"),
      ]);
      t.adjustClient.fetchCampaignInstalls.mockResolvedValue(
        ["c1", "c2", "c3"].map((id) => ({ app_token: "tok2", campaign_id_network: id, installs: "100" })),
      );
      for (const id of ["c1", "c2", "c3"]) t.store.campaignApps.set(id, byCampaign.id);

      const result = await sync();

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        matched: [
          {
            app_id: byStore.id,
            app_name: "Puzzle",
            os: "android",
            adjust_app_token: "tok1",
            adjust_app_name: "Puzzle Adjust",
            same_store_id: true,
            campaign_count: 0,
            install_count: 0,
          },
          {
            app_id: byCampaign.id,
            app_name: "Voice",
            os: "android",
            adjust_app_token: "tok2",
            adjust_app_name: "Voice Adjust",
            same_store_id: false,
            campaign_count: 3,
            install_count: 300,
          },
        ],
        unmatched: [
          { app_id: unknown.id, app_name: "Notes", store_id: "com.example.notes", os: "android", candidates: [] },
        ],
      });
      expect(t.adjustClient.listApps).toHaveBeenCalledWith("adjust-token");
      expect(t.adjustClient.fetchCampaignInstalls).toHaveBeenCalledWith("adjust-token", {
        appTokens: ["tok1", "tok2"],
        fromDay: "2025-12-14",
        toDay: "2026-12-14",
      });
      expect(byCampaign).toMatchObject({ adjustToken: "tok2", adjustTokenSource: "auto" });
      expect([...t.events.adjustTokensSet].sort()).toEqual([byStore.id, byCampaign.id].sort());
    });

    it("asks Adjust nothing when every App has its token", async () => {
      expect(await sync()).toEqual({ status: 200, body: { matched: [], unmatched: [] } });
      expect(t.adjustClient.listApps).not.toHaveBeenCalled();
    });

    it("saves and shows only the Apps in the caller's App Scope", async () => {
      await connect();
      const mine = t.store.addApp("Mine", "android", "com.example.mine");
      const other = t.store.addApp("Other", "android", "com.example.other");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [mine.id] });
      t.adjustClient.listApps.mockResolvedValue([
        store("tok1", "Mine", "com.example.mine"),
        store("tok2", "Other", "com.example.other"),
      ]);

      const { body } = await sync(scoped);

      expect(body).toMatchObject({ matched: [{ app_id: mine.id }], unmatched: [] });
      expect(other.adjustToken).toBeNull();
    });

    it("saves nothing and says why when Adjust cannot be asked", async () => {
      const app = t.store.addApp("Puzzle", "android", "com.example.puzzle");
      expect(await sync()).toEqual({ status: 409, body: { code: "ADJUST_CREDENTIAL_MISSING" } });

      await connect();
      t.adjustClient.listApps.mockResolvedValue([store("tok1", "Puzzle", "com.example.puzzle")]);
      t.adjustClient.fetchCampaignInstalls.mockRejectedValueOnce(new AdjustPlatformError("ADJUST_UNAVAILABLE"));
      expect((await sync()).body).toMatchObject({ code: "PLATFORM_UNAVAILABLE" });
      expect(app.adjustToken).toBeNull();

      t.adjustClient.listApps.mockRejectedValueOnce(new AdjustPlatformError("ADJUST_TOKEN_REJECTED"));
      expect((await sync()).body).toMatchObject({ code: "CREDENTIAL_INVALID" });
    });

    it("refuses a caller who may only view connections", async () => {
      const viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
      expect((await sync(viewer)).status).toBe(403);
    });
  });

  describe("unmapped campaigns", () => {
    const seed = (count: number): void => {
      for (let index = 0; index < count; index += 1) {
        const { id } = t.store.addCampaign(null, "platform");
        t.store.unmappedWithDelivery.push({ id, platform: "meta", name: `C${String(index)}`, adAccountName: "VN 01" });
      }
    };

    it("pages through the Campaigns without an App and says how many there are", async () => {
      seed(3);

      const first = await t.request("GET", "/unmapped-campaigns?limit=2", { headers: admin });
      const page = first.body as { items: unknown[]; next_cursor: string; total: number };
      const second = await t.request("GET", `/unmapped-campaigns?limit=2&cursor=${page.next_cursor}`, {
        headers: admin,
      });

      expect(first.status).toBe(200);
      expect(page.total).toBe(3);
      expect(page.items).toEqual([
        { id: t.store.unmappedWithDelivery[0]?.id, platform: "meta", name: "C0", ad_account_name: "VN 01" },
        expect.objectContaining({ name: "C1" }),
      ]);
      expect(second.body).toEqual({ items: [expect.objectContaining({ name: "C2" })], next_cursor: null, total: 3 });
    });

    it("shows none to a user whose App Scope misses some App, and refuses one without the permission", async () => {
      seed(1);
      const app = t.store.addApp("Mine");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [app.id] });
      const viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });

      const hidden = await t.request("GET", "/unmapped-campaigns", { headers: scoped });
      const refused = await t.request("GET", "/unmapped-campaigns", { headers: viewer });

      expect(hidden).toEqual({ status: 200, body: { items: [], next_cursor: null, total: 0 } });
      expect(refused.status).toBe(403);
    });
  });

  describe("assign an App to a Campaign", () => {
    it("maps an Unmapped Campaign by hand, resolves its alert and publishes mapping.changed", async () => {
      const app = t.store.addApp("Puzzle");
      const campaign = t.store.addCampaign(null, "platform");
      t.store.alerts.push({ kind: "unmapped_campaign", ref: { campaign_id: campaign.id }, status: "open" });

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: app.id },
      });

      expect(response).toEqual({
        status: 200,
        body: { campaign_id: campaign.id, app_id: app.id, app_mapping_source: "manual" },
      });
      expect(t.store.campaigns.get(campaign.id)).toMatchObject({ appId: app.id, source: "manual" });
      expect(t.store.alerts[0]?.status).toBe("resolved");
      expect(t.events.published).toEqual([
        { campaignId: campaign.id, previousAppId: null, appId: app.id, source: "manual" },
      ]);
    });

    it("moves a hand-assigned Campaign to another App and reports the previous App", async () => {
      const first = t.store.addApp("One");
      const second = t.store.addApp("Two");
      const campaign = t.store.addCampaign(first.id, "manual");

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: second.id },
      });

      expect(response.status).toBe(200);
      expect(t.events.published).toEqual([
        { campaignId: campaign.id, previousAppId: first.id, appId: second.id, source: "manual" },
      ]);
    });

    it("publishes nothing when the same App is assigned again", async () => {
      const app = t.store.addApp("One");
      const campaign = t.store.addCampaign(app.id, "manual");

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: app.id },
      });

      expect(response.status).toBe(200);
      expect(t.events.published).toHaveLength(0);
    });

    it("does not override a Campaign the platform mapped", async () => {
      const app = t.store.addApp("One");
      const other = t.store.addApp("Two");
      const campaign = t.store.addCampaign(app.id, "platform");

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: other.id },
      });

      expect(response).toEqual({ status: 409, body: { code: "CAMPAIGN_MAPPED_BY_PLATFORM" } });
      expect(t.store.campaigns.get(campaign.id)).toMatchObject({ appId: app.id, source: "platform" });
    });

    it("answers 404 for an unknown Campaign or App and 400 for a malformed id", async () => {
      const campaign = t.store.addCampaign(null, "platform");
      const missing = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

      const noCampaign = await t.request("PUT", `/campaigns/${missing}/app`, {
        headers: admin,
        payload: { app_id: missing },
      });
      const noApp = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: missing },
      });
      const malformed = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: "nope" },
      });

      expect(noCampaign.body).toEqual({ code: "CAMPAIGN_NOT_FOUND" });
      expect(noApp.body).toEqual({ code: "APP_NOT_FOUND" });
      expect(malformed.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "app_id" } });
    });

    it("hides an Unmapped Campaign from a caller whose scope does not cover every App", async () => {
      const mine = t.store.addApp("Mine");
      const campaign = t.store.addCampaign(null, "platform");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [mine.id] });

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: scoped,
        payload: { app_id: mine.id },
      });

      expect(response).toEqual({ status: 404, body: { code: "CAMPAIGN_NOT_FOUND" } });
    });

    it("rolls back the assignment when mapping.changed cannot be published", async () => {
      const app = t.store.addApp("One");
      const campaign = t.store.addCampaign(null, "platform");
      t.events.failNext = true;

      const response = await t.request("PUT", `/campaigns/${campaign.id}/app`, {
        headers: admin,
        payload: { app_id: app.id },
      });

      expect(response.status).toBe(500);
      expect(t.store.campaigns.get(campaign.id)).toMatchObject({ appId: null, source: "platform" });
    });
  });

  describe("when the platform later reports an app_id", () => {
    it("keeps the manual assignment and raises app_mapping_conflict when the platform disagrees", async () => {
      const manual = t.store.addApp("Manual");
      const platform = t.store.addApp("Platform");
      const campaign = t.store.addCampaign(null, "platform");
      await t.request("PUT", `/campaigns/${campaign.id}/app`, { headers: admin, payload: { app_id: manual.id } });
      t.events.published.length = 0;

      const outcome = await t.campaigns.reconcilePlatformApp(campaign.id, platform.id);
      const again = await t.campaigns.reconcilePlatformApp(campaign.id, platform.id);

      expect(outcome).toBe("conflict_kept_manual");
      expect(again).toBe("conflict_kept_manual");
      expect(t.store.campaigns.get(campaign.id)).toMatchObject({ appId: manual.id, source: "manual" });
      expect(t.store.alerts.filter((alert) => alert.kind === "app_mapping_conflict")).toEqual([
        {
          kind: "app_mapping_conflict",
          ref: { campaign_id: campaign.id, manual_app_id: manual.id, platform_app_id: platform.id },
          status: "open",
        },
      ]);
      expect(t.events.published).toHaveLength(0);
    });

    it("does nothing when the platform agrees with the manual assignment", async () => {
      const app = t.store.addApp("Same");
      const campaign = t.store.addCampaign(app.id, "manual");

      expect(await t.campaigns.reconcilePlatformApp(campaign.id, app.id)).toBe("unchanged");
      expect(t.store.alerts).toHaveLength(0);
    });

    it("applies the platform app to an unmapped or platform-mapped Campaign and publishes the change", async () => {
      const first = t.store.addApp("First");
      const second = t.store.addApp("Second");
      const campaign = t.store.addCampaign(null, "platform");

      expect(await t.campaigns.reconcilePlatformApp(campaign.id, first.id)).toBe("applied");
      expect(await t.campaigns.reconcilePlatformApp(campaign.id, second.id)).toBe("applied");

      expect(t.store.campaigns.get(campaign.id)).toMatchObject({ appId: second.id, source: "platform" });
      expect(t.events.published.map((event) => [event.previousAppId, event.appId, event.source])).toEqual([
        [null, first.id, "platform"],
        [first.id, second.id, "platform"],
      ]);
    });

    it("reports a missing Campaign or an App AdIntel does not know", async () => {
      const campaign = t.store.addCampaign(null, "platform");

      expect(await t.campaigns.reconcilePlatformApp("3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21", null)).toBe(
        "campaign_missing",
      );
      expect(await t.campaigns.reconcilePlatformApp(campaign.id, "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21")).toBe(
        "app_unknown",
      );
      expect(await t.campaigns.reconcilePlatformApp(campaign.id, null)).toBe("unchanged");
    });

    it("clears the conflict alert when an admin assigns the App again", async () => {
      const manual = t.store.addApp("Manual");
      const platform = t.store.addApp("Platform");
      const campaign = t.store.addCampaign(manual.id, "manual");
      await t.campaigns.reconcilePlatformApp(campaign.id, platform.id);

      await t.request("PUT", `/campaigns/${campaign.id}/app`, { headers: admin, payload: { app_id: platform.id } });

      expect(t.store.alerts.every((alert) => alert.status === "resolved")).toBe(true);
    });
  });
});
