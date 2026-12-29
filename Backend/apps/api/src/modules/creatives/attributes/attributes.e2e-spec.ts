import { createAttributesTestApp } from "./testing/attributes-test-app";
import { AnalyticsReadCache } from "../../analytics/analytics-read.cache";

import type { AttributesTestApp } from "./testing/attributes-test-app";

const OPERATOR = "00000000-0000-4000-8000-0000000000a1";
const VIEWER = "00000000-0000-4000-8000-0000000000a2";
const ADMIN = "00000000-0000-4000-8000-0000000000a3";
const SCOPED = "00000000-0000-4000-8000-0000000000a4";
const CREATIVE = "c1000000-0000-4000-8000-000000000001";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_APP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

interface Body {
  code?: string;
  params?: Record<string, unknown>;
  attributes?: { attribute: string; value: string; source: string }[];
  items?: { version: number; status: string; id: string }[];
  id?: string;
  matched?: boolean;
  version?: number;
  status?: string;
}

describe("Creative Attribute routes", () => {
  let t: AttributesTestApp;
  let operator: Record<string, string>;
  let viewer: Record<string, string>;
  let admin: Record<string, string>;
  let scoped: Record<string, string>;

  beforeAll(async () => {
    t = await createAttributesTestApp();
    operator = await t.addUser(OPERATOR, { roleCode: "operator", allApps: true });
    viewer = await t.addUser(VIEWER, { roleCode: "viewer", allApps: true });
    admin = await t.addUser(ADMIN, { roleCode: "admin", allApps: true });
    scoped = await t.addUser(SCOPED, { roleCode: "operator", appIds: [OTHER_APP] });
    t.store.addCreative({ id: CREATIVE, displayName: "BS_UGC_question_9x16", adAccountIds: [ACCOUNT], appIds: [APP] });
  });

  afterAll(async () => {
    await t.app.close();
  });

  const put = (headers: Record<string, string>, attributes: unknown[]): Promise<{ status: number; body: unknown }> =>
    t.request("PUT", `/creatives/${CREATIVE}/attributes`, { headers, payload: { attributes } });

  describe("GET /creatives/:id", () => {
    it("returns the Creative detail to a viewer with creatives.view", async () => {
      const response = await t.request("GET", `/creatives/${CREATIVE}`, { headers: viewer });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: CREATIVE, display_name: "BS_UGC_question_9x16" });
    });

    it("hides a creative outside the App Scope", async () => {
      const response = await t.request("GET", `/creatives/${CREATIVE}`, { headers: scoped });
      expect(response.status).toBe(404);
      expect((response.body as Body).code).toBe("CREATIVE_NOT_FOUND");
    });

    it("answers 404 for an unknown or malformed id", async () => {
      const unknown = await t.request("GET", "/creatives/c1000000-0000-4000-8000-0000000000ff", { headers: viewer });
      expect(unknown.status).toBe(404);
      expect((unknown.body as Body).code).toBe("CREATIVE_NOT_FOUND");
      expect((await t.request("GET", "/creatives/not-a-uuid", { headers: viewer })).status).toBe(404);
    });

    it("refuses a caller without a session", async () => {
      const response = await t.request("GET", `/creatives/${CREATIVE}`);
      expect([401, 403]).toContain(response.status);
    });
  });

  describe("PUT /creatives/:id/attributes", () => {
    it("lets the Creative list show the change at once", async () => {
      const read = jest.fn(() => Promise.resolve("rows"));
      const list = () => t.app.get(AnalyticsReadCache, { strict: false }).load("creative-list", {}, read);
      await list();
      expect((await put(operator, [{ attribute: "format", value: "ugc" }])).status).toBe(200);
      await list();
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("lets an operator set manual attributes and returns them as effective", async () => {
      const response = await put(operator, [{ attribute: "format", value: "motion" }]);
      const body = response.body as Body;
      expect(response.status).toBe(200);
      expect(body.attributes).toEqual([
        { attribute: "format", value: "motion", source: "manual", confidence: "1.000" },
      ]);
    });

    it("records before and after in the audit log", async () => {
      await put(operator, [{ attribute: "hook_seconds", value: "3" }]);
      const entry = t.audit.entries.at(-1);
      expect(entry).toMatchObject({
        action: "PUT /api/v1/creatives/{id}/attributes",
        entityType: "creatives",
        entityId: CREATIVE,
        permission: "creatives.edit_attributes",
        actorUserId: OPERATOR,
      });
      expect(JSON.stringify(entry?.before)).toContain('"format"');
      expect(JSON.stringify(entry?.after)).toContain('"hook_seconds"');
    });

    it("refuses a viewer without creatives.edit_attributes", async () => {
      const response = await put(viewer, [{ attribute: "format", value: "ugc" }]);
      expect(response.status).toBe(403);
      expect((response.body as Body).code).toBe("PERMISSION_DENIED");
    });

    it("refuses a caller without a session", async () => {
      const response = await put({}, [{ attribute: "format", value: "ugc" }]);
      expect([401, 403]).toContain(response.status);
    });

    it("hides a creative outside the App Scope", async () => {
      const response = await put(scoped, [{ attribute: "format", value: "ugc" }]);
      expect(response.status).toBe(404);
      expect((response.body as Body).code).toBe("CREATIVE_NOT_FOUND");
    });

    it("answers 400 with a code for values outside the catalog and writes nothing", async () => {
      const before = t.store.attributes.length;
      const response = await put(operator, [
        { attribute: "concept", value: "before_after" },
        { attribute: "format", value: "mystery" },
      ]);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "ATTRIBUTE_VALUE_NOT_IN_CATALOG",
        params: { attribute: "format", value: "mystery" },
      });
      expect(t.store.attributes).toHaveLength(before);
    });
  });

  describe("naming conventions", () => {
    beforeAll(() => {
      t.store.adAccounts.add(ACCOUNT);
    });

    const spec = { ad_account_id: ACCOUNT, separator: "_", fields: [{ attribute: "format", position: 1 }] };

    it("needs connections.manage and a recent step-up to create a version", async () => {
      expect((await t.request("POST", "/naming-conventions", { headers: operator, payload: spec })).status).toBe(403);
      const noStepUp = await t.request("POST", "/naming-conventions", { headers: admin, payload: spec });
      expect(noStepUp.status).toBe(401);
      expect((noStepUp.body as Body).code).toBe("STEP_UP_REQUIRED");
      const sessionId = (admin.cookie ?? "").replace("adintel_session=", "");
      await t.stepUp.grant(sessionId, new Date(Date.now() + 60_000));
      const read = jest.fn(() => Promise.resolve("rows"));
      const list = () => t.app.get(AnalyticsReadCache, { strict: false }).load("creative-list", {}, read);
      await list();
      const created = await t.request("POST", "/naming-conventions", { headers: admin, payload: spec });
      expect(created.status).toBe(201);
      await list();
      expect(read).toHaveBeenCalledTimes(2);
      expect(created.body).toMatchObject({ ad_account_id: ACCOUNT, version: 1, status: "active", separator: "_" });
    });

    it("lists versions to a user with connections.view and previews a name", async () => {
      const sessionId = (admin.cookie ?? "").replace("adintel_session=", "");
      await t.stepUp.grant(sessionId, new Date(Date.now() + 60_000));
      const second = await t.request("POST", "/naming-conventions", {
        headers: admin,
        payload: { ...spec, fields: [{ attribute: "hook_type", position: 2 }] },
      });
      const created = second.body as Body;
      expect(created.version).toBe(2);
      const listed = await t.request("GET", `/naming-conventions?ad_account_id=${ACCOUNT}`, { headers: admin });
      expect((listed.body as Body).items?.map((item) => [item.version, item.status])).toEqual([
        [2, "active"],
        [1, "retired"],
      ]);
      expect((await t.request("GET", "/naming-conventions", { headers: viewer })).status).toBe(403);
      const preview = await t.request("POST", `/naming-conventions/${created.id ?? ""}/preview`, {
        headers: admin,
        payload: { name: "BS_UGC_question_9x16" },
      });
      expect(preview.status).toBe(200);
      expect(preview.body).toEqual({ matched: true, attributes: { hook_type: "question" } });
    });

    it("rejects an invalid convention with a code", async () => {
      const sessionId = (admin.cookie ?? "").replace("adintel_session=", "");
      await t.stepUp.grant(sessionId, new Date(Date.now() + 60_000));
      const response = await t.request("POST", "/naming-conventions", {
        headers: admin,
        payload: { ...spec, fields: [{ attribute: "color", position: 0 }] },
      });
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "NAMING_CONVENTION_INVALID",
        params: { issue: "UNKNOWN_ATTRIBUTE", field: 0 },
      });
    });
  });
});
