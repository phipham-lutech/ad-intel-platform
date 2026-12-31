import { createConnectionsTestApp } from "../testing/connections-test-app";
import { account } from "../testing/scripted-connectors";

import type { ConnectionsTestApp } from "../testing/connections-test-app";

interface Page {
  items: {
    id: string;
    external_id: string;
    platform: string;
    is_tracked: boolean;
    credential_id: string | null;
    platform_status: string;
    platform_status_reason: string | null;
  }[];
  next_cursor: string | null;
  total: number;
}

describe("ad accounts", () => {
  let t: ConnectionsTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createConnectionsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin" });
    await t.stepUp(admin);
    t.connectors.meta.script = { accounts: [account("act_1", "A"), account("act_2", "B"), account("act_3", "C")] };
    t.connectors.tiktok.script = { accounts: [account("7001", "T")] };
    await t.request("POST", "/credentials", {
      headers: admin,
      payload: {
        provider: "meta",
        kind: "system_user_token",
        label: "Meta",
        secret: { access_token: "t", app_id: "1", app_secret: "s" },
      },
    });
    await t.request("POST", "/credentials", {
      headers: admin,
      payload: {
        provider: "tiktok",
        kind: "auth_code",
        label: "TT",
        secret: { app_id: "1", app_secret: "s", auth_code: "c" },
      },
    });
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("lists the accounts the credentials discovered, untracked by default", async () => {
    const response = await t.request("GET", "/ad-accounts", { headers: admin });

    const page = response.body as Page;
    expect(response.status).toBe(200);
    expect(page.items.map((item) => item.external_id).sort()).toEqual(["7001", "act_1", "act_2", "act_3"]);
    expect(page.items.every((item) => !item.is_tracked && item.credential_id !== null)).toBe(true);
    expect(page.next_cursor).toBeNull();
  });

  it("filters by platform and tracking state and pages with an opaque cursor", async () => {
    const meta = (await t.request("GET", "/ad-accounts?platform=meta&limit=2", { headers: admin })).body as Page;
    expect(meta.items).toHaveLength(2);
    expect(meta.next_cursor).not.toBeNull();

    const rest = (
      await t.request("GET", `/ad-accounts?platform=meta&limit=2&cursor=${meta.next_cursor ?? ""}`, { headers: admin })
    ).body as Page;
    expect(rest.items).toHaveLength(1);
    expect(rest.next_cursor).toBeNull();

    const first = meta.items[0];
    await t.request("PATCH", `/ad-accounts/${first?.id ?? ""}`, { headers: admin, payload: { is_tracked: true } });
    const tracked = (await t.request("GET", "/ad-accounts?is_tracked=true", { headers: admin })).body as Page;
    expect(tracked.items.map((item) => item.id)).toEqual([first?.id]);
  });

  it("searches by name, platform id (with or without dashes) and credential label, and reports the total", async () => {
    t.connectors.meta.script = { accounts: [account("act_1", "Alpha"), account("act_2", "Beta")] };
    t.connectors.tiktok.script = { accounts: [account("7001", "Alpha TikTok")] };
    await t.request("POST", "/credentials", {
      headers: admin,
      payload: {
        provider: "tiktok",
        kind: "auth_code",
        label: "Studio",
        secret: { app_id: "1", app_secret: "s", auth_code: "c2" },
      },
    });
    const find = async (q: string): Promise<Page> =>
      (await t.request("GET", `/ad-accounts?q=${encodeURIComponent(q)}&limit=1`, { headers: admin })).body as Page;

    const byName = await find("alpha");
    const byId = await find("7001");
    const byCredential = await find("Meta");
    const none = await find("zzz");

    expect(byName.total).toBeGreaterThanOrEqual(1);
    expect(byName.items).toHaveLength(1);
    expect(byId.total).toBeGreaterThanOrEqual(1);
    expect(byCredential.total).toBeGreaterThanOrEqual(1);
    expect(none).toMatchObject({ items: [], total: 0 });
  });

  it("tracks every account matching a filter, and only those", async () => {
    const before = (await t.request("GET", "/ad-accounts", { headers: admin })).body as Page;

    const result = await t.request("POST", "/ad-accounts/tracking", {
      headers: admin,
      payload: { is_tracked: true, platform: "meta" },
    });
    const again = await t.request("POST", "/ad-accounts/tracking", {
      headers: admin,
      payload: { is_tracked: true, platform: "meta" },
    });
    const tracked = (await t.request("GET", "/ad-accounts?is_tracked=true", { headers: admin })).body as Page;
    const bad = await t.request("POST", "/ad-accounts/tracking", { headers: admin, payload: { platform: "meta" } });

    expect(before.total).toBe(4);
    expect(result).toEqual({ status: 200, body: { updated: 3 } });
    expect(again.body).toEqual({ updated: 0 });
    expect(tracked.items.map((item) => item.platform)).toEqual(["meta", "meta", "meta"]);
    expect(bad.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "is_tracked" } });
  });

  it("does not track an account the platform reports inactive when tracking everything", async () => {
    const meta = [...t.store.credentials.values()].find((row) => row.provider === "meta");
    t.connectors.meta.script = {
      accounts: [
        account("act_1", "A"),
        account("act_2", "B"),
        { ...account("act_3", "C"), status: "inactive", statusReason: "META_ACCOUNT_STATUS_2" },
      ],
    };
    await t.request("PUT", `/credentials/${meta?.id ?? ""}`, {
      headers: admin,
      payload: {
        provider: "meta",
        kind: "system_user_token",
        label: "Meta",
        secret: { access_token: "t2", app_id: "1", app_secret: "s" },
      },
    });

    const result = await t.request("POST", "/ad-accounts/tracking", {
      headers: admin,
      payload: { is_tracked: true, platform: "meta" },
    });
    const list = (await t.request("GET", "/ad-accounts?platform=meta", { headers: admin })).body as Page;

    expect(result.body).toEqual({ updated: 2 });
    const inactive = list.items.find((item) => item.external_id === "act_3");
    expect(inactive).toMatchObject({
      is_tracked: false,
      platform_status: "inactive",
      platform_status_reason: "META_ACCOUNT_STATUS_2",
    });
  });

  it("sums up every account by platform status and tracking state, whatever the list shows", async () => {
    const [one, two, three] = [...t.store.accounts.values()];
    if (one === undefined || two === undefined || three === undefined) throw new Error("accounts not seeded");
    t.store.accounts.set(one.id, { ...one, platformStatus: "active", isTracked: true });
    t.store.accounts.set(two.id, { ...two, platformStatus: "inactive", isTracked: true });
    t.store.accounts.set(three.id, { ...three, platformStatus: "active" });
    const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });
    const stranger = await t.addUser("stranger", { roleCode: "viewer" });

    const summary = await t.request("GET", "/ad-accounts/summary", { headers: viewer });
    const refused = await t.request("GET", "/ad-accounts/summary", { headers: stranger });

    expect(summary).toEqual({ status: 200, body: { total: 4, active: 2, inactive: 1, unknown: 1, tracked: 2 } });
    expect(refused.status).toBe(403);
  });

  it("refuses a bulk change from a reader", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });

    const write = await t.request("POST", "/ad-accounts/tracking", { headers: viewer, payload: { is_tracked: true } });

    expect(write.status).toBe(403);
  });

  it("tracks and untracks an account and refuses bad input", async () => {
    const id = ([...t.store.accounts.values()][0] ?? { id: "" }).id;

    const tracked = await t.request("PATCH", `/ad-accounts/${id}`, { headers: admin, payload: { is_tracked: true } });
    const untracked = await t.request("PATCH", `/ad-accounts/${id}`, {
      headers: admin,
      payload: { is_tracked: false },
    });
    const badBody = await t.request("PATCH", `/ad-accounts/${id}`, { headers: admin, payload: { is_tracked: "yes" } });
    const missing = await t.request("PATCH", "/ad-accounts/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21", {
      headers: admin,
      payload: { is_tracked: true },
    });
    const badCursor = await t.request("GET", "/ad-accounts?cursor=%25%25", { headers: admin });

    expect(tracked.body).toMatchObject({ id, is_tracked: true });
    expect(untracked.body).toMatchObject({ id, is_tracked: false });
    expect(badBody.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "is_tracked" } });
    expect(missing).toEqual({ status: 404, body: { code: "AD_ACCOUNT_NOT_FOUND" } });
    expect(badCursor.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "cursor" } });
  });

  it("lets a reader with connections.view read but not change tracking", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });
    const id = ([...t.store.accounts.values()][0] ?? { id: "" }).id;

    const read = await t.request("GET", "/ad-accounts", { headers: viewer });
    const write = await t.request("PATCH", `/ad-accounts/${id}`, { headers: viewer, payload: { is_tracked: true } });

    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
  });
});
