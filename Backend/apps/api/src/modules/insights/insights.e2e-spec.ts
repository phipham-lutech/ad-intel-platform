import { APP_BJ, APP_SM, createInsightsTestApp } from "./testing/insights-test-app";

import type { InsightsTestApp } from "./testing/insights-test-app";

const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999";

interface InsightBody {
  id: string;
  status: string;
  scope: { app_id: string | null; os: string | null; platform: string | null };
  statement_code: string;
  params: Record<string, unknown>;
  evidence_lift_ids: string[];
  ai_text_vi: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

interface PageBody {
  items: InsightBody[];
  next_cursor: string | null;
}

describe("GET /insights and PATCH /insights/:id", () => {
  let t: InsightsTestApp;
  let operator: Record<string, string>;
  let viewer: Record<string, string>;

  beforeEach(async () => {
    t = await createInsightsTestApp();
    operator = await t.addUser("operator", { roleCode: "operator", allApps: true });
    viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("listing", () => {
    it("returns the Insight with its scope, statement, params, evidence ids and text, newest first", async () => {
      const older = t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" } });
      const newer = t.store.add({ scope: { appId: APP_BJ, os: "ios", platform: "tiktok" } });
      const response = await t.request("GET", "/insights", { headers: viewer });
      const body = response.body as PageBody;
      expect(response.status).toBe(200);
      expect(body.items.map((item) => item.id)).toEqual([newer.id, older.id]);
      expect(body.items[1]).toEqual({
        id: older.id,
        status: "proposed",
        scope: { app_id: APP_BJ, os: "android", platform: "meta" },
        statement_code: "ATTRIBUTE_VALUE_OUTPERFORMS",
        params: older.params,
        evidence_lift_ids: older.evidenceLiftIds,
        ai_text_vi: older.aiTextVi,
        reviewed_by: null,
        reviewed_at: null,
        created_at: older.createdAt.toISOString(),
      });
      expect(body.next_cursor).toBeNull();
    });

    it("filters by status and by App", async () => {
      t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" }, status: "confirmed" });
      const proposedSm = t.store.add({ scope: { appId: APP_SM, os: "android", platform: "meta" } });
      t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" } });
      const byStatus = await t.request("GET", "/insights?status=confirmed", { headers: viewer });
      expect((byStatus.body as PageBody).items.map((item) => item.status)).toEqual(["confirmed"]);
      const byApp = await t.request("GET", `/insights?app_id=${APP_SM}`, { headers: viewer });
      expect((byApp.body as PageBody).items.map((item) => item.id)).toEqual([proposedSm.id]);
    });

    it("pages with an opaque cursor and never repeats or skips a row", async () => {
      const ids = Array.from(
        { length: 5 },
        () => t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" } }).id,
      );
      const first = (await t.request("GET", "/insights?limit=2", { headers: viewer })).body as PageBody;
      expect(first.items.map((item) => item.id)).toEqual([ids[4], ids[3]]);
      expect(first.next_cursor).not.toBeNull();
      const second = (
        await t.request("GET", `/insights?limit=2&cursor=${first.next_cursor ?? ""}`, { headers: viewer })
      ).body as PageBody;
      expect(second.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
      const third = (
        await t.request("GET", `/insights?limit=2&cursor=${second.next_cursor ?? ""}`, { headers: viewer })
      ).body as PageBody;
      expect(third.items.map((item) => item.id)).toEqual([ids[0]]);
      expect(third.next_cursor).toBeNull();
    });

    it("rejects a cursor, a status or a limit it cannot read", async () => {
      for (const query of ["cursor=not-a-cursor", "status=deleted", "limit=0", "limit=500", "app_id=nope"]) {
        const response = await t.request("GET", `/insights?${query}`, { headers: viewer });
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
      }
    });

    it("shows only the Insights of the Apps the user is assigned", async () => {
      const bj = t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" } });
      t.store.add({ scope: { appId: APP_SM, os: "android", platform: "meta" } });
      const onlyBj = await t.addUser("bj", { roleCode: "viewer", appIds: [APP_BJ] });
      const response = await t.request("GET", "/insights", { headers: onlyBj });
      expect((response.body as PageBody).items.map((item) => item.id)).toEqual([bj.id]);
      const other = await t.request("GET", `/insights?app_id=${APP_SM}`, { headers: onlyBj });
      expect((other.body as PageBody).items).toEqual([]);
    });

    it("needs the insights.view permission and a session", async () => {
      const nobody = await t.addUser("nobody", { roleCode: "viewer", revokes: ["insights.view"], allApps: true });
      expect((await t.request("GET", "/insights", { headers: nobody })).status).toBe(403);
      expect((await t.request("GET", "/insights")).status).toBe(401);
    });
  });

  describe("confirming", () => {
    it("records who confirmed and when, and writes an audit row", async () => {
      const insight = t.store.add({ scope: { appId: APP_BJ, os: "android", platform: "meta" } });
      const response = await t.request("PATCH", `/insights/${insight.id}`, {
        headers: operator,
        payload: { status: "confirmed" },
      });
      const body = response.body as InsightBody;
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ id: insight.id, status: "confirmed", reviewed_by: "operator" });
      expect(Number.isNaN(Date.parse(body.reviewed_at ?? ""))).toBe(false);
      expect(t.store.insights.get(insight.id)).toMatchObject({ status: "confirmed", reviewedBy: "operator" });
      expect(t.audit.entries).toHaveLength(1);
      expect(t.audit.entries[0]).toMatchObject({
        actorUserId: "operator",
        action: "PATCH /api/v1/insights/{id}",
        entityType: "insights",
        entityId: insight.id,
        permission: "insights.review",
        before: { status: "proposed" },
        after: { status: "confirmed", reviewed_by: "operator" },
      });
    });

    it("refuses to confirm an Insight that is already confirmed or retired", async () => {
      const confirmed = t.store.add({ status: "confirmed", reviewedBy: "operator", reviewedAt: new Date() });
      const retired = t.store.add({ status: "retired" });
      for (const insight of [confirmed, retired]) {
        const response = await t.request("PATCH", `/insights/${insight.id}`, {
          headers: operator,
          payload: { status: "confirmed" },
        });
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ code: "INSIGHT_NOT_REVIEWABLE", params: { status: insight.status } });
      }
      expect(t.audit.entries).toHaveLength(0);
    });
  });

  describe("retiring", () => {
    it("retires a proposed or a confirmed Insight, recording the reviewer and the audit row", async () => {
      const proposed = t.store.add();
      const confirmed = t.store.add({ status: "confirmed", reviewedBy: "someone", reviewedAt: new Date() });
      for (const insight of [proposed, confirmed]) {
        const response = await t.request("PATCH", `/insights/${insight.id}`, {
          headers: operator,
          payload: { status: "retired" },
        });
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ status: "retired", reviewed_by: "operator" });
      }
      expect(t.audit.entries.map((entry) => entry.before)).toEqual([{ status: "proposed" }, { status: "confirmed" }]);
      expect(t.audit.entries.every((entry) => (entry.after as { status: string }).status === "retired")).toBe(true);
    });

    it("refuses to retire an Insight that is already retired", async () => {
      const retired = t.store.add({ status: "retired" });
      const response = await t.request("PATCH", `/insights/${retired.id}`, {
        headers: operator,
        payload: { status: "retired" },
      });
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ code: "INSIGHT_NOT_REVIEWABLE" });
    });
  });

  describe("access", () => {
    it("needs the insights.review permission", async () => {
      const insight = t.store.add();
      const response = await t.request("PATCH", `/insights/${insight.id}`, {
        headers: viewer,
        payload: { status: "confirmed" },
      });
      expect(response.status).toBe(403);
      expect(t.store.insights.get(insight.id)?.status).toBe("proposed");
      expect(t.audit.entries).toHaveLength(0);
    });

    it("reports an Insight of another App as missing", async () => {
      const insight = t.store.add({ scope: { appId: APP_SM, os: "android", platform: "meta" } });
      const onlyBj = await t.addUser("bj", { roleCode: "operator", appIds: [APP_BJ] });
      const response = await t.request("PATCH", `/insights/${insight.id}`, {
        headers: onlyBj,
        payload: { status: "confirmed" },
      });
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: "INSIGHT_NOT_FOUND" });
      expect(t.store.insights.get(insight.id)?.status).toBe("proposed");
    });

    it("reports an unknown id as missing and a malformed one or body as invalid", async () => {
      const missing = await t.request("PATCH", `/insights/${UNKNOWN_ID}`, {
        headers: operator,
        payload: { status: "confirmed" },
      });
      expect(missing.status).toBe(404);
      const insight = t.store.add();
      const badId = await t.request("PATCH", "/insights/not-a-uuid", {
        headers: operator,
        payload: { status: "retired" },
      });
      expect(badId.status).toBe(400);
      for (const payload of [{ status: "proposed" }, { status: "deleted" }, {}]) {
        const response = await t.request("PATCH", `/insights/${insight.id}`, { headers: operator, payload });
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
      }
    });

    it("needs the CSRF header on a review", async () => {
      const insight = t.store.add();
      const { cookie } = operator;
      const response = await t.request("PATCH", `/insights/${insight.id}`, {
        headers: { cookie: cookie ?? "" },
        payload: { status: "confirmed" },
      });
      expect(response.status).toBe(403);
    });
  });
});
