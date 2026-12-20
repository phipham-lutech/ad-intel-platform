import { createOperationsTestApp } from "../data-health/testing/operations-test-app";

import type { OperationsTestApp } from "../data-health/testing/operations-test-app";

const WEIGHTS = { rev: "0.35", acq: "0.20", conv: "0.15", ret: "0.10", stab: "0.10", trust: "0.10" };
const THRESHOLDS = {
  winner_min_days_android: 7,
  winner_min_days_ios: 10,
  winner_min_spend_usd: "2500",
  winner_min_installs: 400,
  min_coverage: "90",
  min_data_trust: "82",
  min_good_time_ratio: "68",
  good_score: "70",
};
const UNKNOWN_ID = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

interface FormulaBody {
  id: string;
  app_id: string;
  os: string;
  weights: Record<string, string>;
  thresholds: Record<string, string | number>;
  status: string;
  created_by: string | null;
  activated_at: string | null;
}

describe("formula versions API", () => {
  let t: OperationsTestApp;
  let admin: Record<string, string>;
  let appId: string;

  const body = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    app_id: appId,
    os: "android",
    weights: WEIGHTS,
    thresholds: THRESHOLDS,
    ...overrides,
  });

  beforeEach(async () => {
    t = await createOperationsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin", allApps: true });
    appId = t.formulas.addApp("Bubble Shooter", "android").id;
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("create a draft", () => {
    it("stores a draft owned by the caller and writes an audit record without step-up", async () => {
      const response = await t.request("POST", "/formula-versions", { headers: admin, payload: body() });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        app_id: appId,
        os: "android",
        weights: WEIGHTS,
        thresholds: THRESHOLDS,
        status: "draft",
        created_by: "admin",
        activated_at: null,
      });
      expect(t.formulas.formulas).toHaveLength(1);
      expect(t.audit.entries.find((entry) => entry.action === "POST /api/v1/formula-versions")).toMatchObject({
        entityType: "formulas",
        before: null,
        after: { status: "draft" },
      });
    });

    it("refuses weights that do not sum to 1, a negative weight and an unknown key", async () => {
      const send = (weights: Record<string, unknown>) =>
        t.request("POST", "/formula-versions", { headers: admin, payload: body({ weights }) });

      expect((await send({ ...WEIGHTS, rev: "0.40" })).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "weights" },
      });
      expect((await send({ ...WEIGHTS, rev: "-0.35", acq: "0.90" })).status).toBe(400);
      expect((await send({ ...WEIGHTS, extra: "0" })).status).toBe(400);
      expect((await send({ ...WEIGHTS, rev: 0.35 })).status).toBe(400);
      expect(t.formulas.formulas).toHaveLength(0);
    });

    it("accepts weights within the same 0.0001 tolerance the database check allows", async () => {
      const weights = { rev: "0.3334", acq: "0.3333", conv: "0.3333", ret: "0", stab: "0", trust: "0.00005" };

      const response = await t.request("POST", "/formula-versions", { headers: admin, payload: body({ weights }) });

      expect(response.status).toBe(201);
    });

    it("refuses a threshold out of range, a missing threshold and a count sent as text", async () => {
      const send = (thresholds: Record<string, unknown>) =>
        t.request("POST", "/formula-versions", { headers: admin, payload: body({ thresholds }) });
      const incomplete = { ...THRESHOLDS, good_score: undefined };

      expect((await send({ ...THRESHOLDS, min_coverage: "101" })).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "thresholds.min_coverage" },
      });
      expect((await send(incomplete)).body).toEqual({
        code: "VALIDATION_FAILED",
        params: { field: "thresholds.good_score" },
      });
      expect((await send({ ...THRESHOLDS, winner_min_installs: "400" })).status).toBe(400);
      expect((await send({ ...THRESHOLDS, winner_min_days_android: 0 })).status).toBe(400);
      expect((await send({ ...THRESHOLDS, winner_min_spend_usd: "-1" })).status).toBe(400);
    });

    it("needs an OS, and the OS must be the App's OS", async () => {
      const send = (overrides: Record<string, unknown>) =>
        t.request("POST", "/formula-versions", { headers: admin, payload: body(overrides) });

      expect((await send({ os: null })).body).toEqual({ code: "VALIDATION_FAILED", params: { field: "os" } });
      expect((await send({ os: "ios" })).body).toEqual({ code: "VALIDATION_FAILED", params: { field: "os" } });
      expect(await send({ app_id: UNKNOWN_ID })).toEqual({ status: 404, body: { code: "APP_NOT_FOUND" } });
    });

    it("stores the default of an OS when no App is given", async () => {
      const response = await t.request("POST", "/formula-versions", {
        headers: admin,
        payload: body({ app_id: null, os: "ios" }),
      });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({ app_id: null, os: "ios", status: "draft" });
    });

    it("keeps the default of an OS from a caller whose App Scope is limited", async () => {
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [appId] });

      const response = await t.request("POST", "/formula-versions", {
        headers: scoped,
        payload: body({ app_id: null }),
      });

      expect(response).toEqual({ status: 404, body: { code: "APP_NOT_FOUND" } });
    });

    it("hides an App outside the caller's App Scope", async () => {
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [] });

      const response = await t.request("POST", "/formula-versions", { headers: scoped, payload: body() });

      expect(response).toEqual({ status: 404, body: { code: "APP_NOT_FOUND" } });
    });
  });

  describe("activate", () => {
    it("answers 401 STEP_UP_REQUIRED without a recent step-up and changes nothing", async () => {
      const draft = t.formulas.addFormula(appId, "android", "draft");

      const response = await t.request("POST", `/formula-versions/${draft.id}/activate`, { headers: admin });

      expect(response).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
      expect(t.formulas.formulas[0]?.status).toBe("draft");
      expect(t.audit.entries).toHaveLength(0);
    });

    it("activates the draft, retires the previous active version and audits both states", async () => {
      const previous = t.formulas.addFormula(appId, "android", "active");
      const draft = t.formulas.addFormula(appId, "android", "draft");
      const otherOs = t.formulas.addFormula(appId, "ios", "active");
      await t.stepUp(admin);

      const response = await t.request("POST", `/formula-versions/${draft.id}/activate`, { headers: admin });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: draft.id, status: "active" });
      expect((response.body as FormulaBody).activated_at).not.toBeNull();
      const status = (id: string): string | undefined => t.formulas.formulas.find((row) => row.id === id)?.status;
      expect(status(previous.id)).toBe("retired");
      expect(status(draft.id)).toBe("active");
      expect(status(otherOs.id)).toBe("active");
      expect(t.formulas.locks).toEqual([appId]);
      expect(t.audit.entries.find((entry) => entry.entityId === draft.id)).toMatchObject({
        action: "POST /api/v1/formula-versions/{id}/activate",
        permission: "formulas.manage",
        before: { status: "draft" },
        after: { status: "active" },
      });
    });

    it("replaces only the default of the same OS, never an App's own version", async () => {
      const ownVersion = t.formulas.addFormula(appId, "android", "active");
      const iosDefault = t.formulas.addFormula(null, "ios", "active");
      const previous = t.formulas.addFormula(null, "android", "active");
      const draft = t.formulas.addFormula(null, "android", "draft");
      await t.stepUp(admin);

      const response = await t.request("POST", `/formula-versions/${draft.id}/activate`, { headers: admin });

      expect(response.status).toBe(200);
      const status = (id: string): string | undefined => t.formulas.formulas.find((row) => row.id === id)?.status;
      expect(status(previous.id)).toBe("retired");
      expect(status(draft.id)).toBe("active");
      expect(status(ownVersion.id)).toBe("active");
      expect(status(iosDefault.id)).toBe("active");
      expect(t.formulas.locks).toEqual(["default:android"]);
    });

    it("refuses a version that is already active or retired", async () => {
      const active = t.formulas.addFormula(appId, "android", "active");
      const retired = t.formulas.addFormula(appId, "android", "retired");
      await t.stepUp(admin);

      const again = await t.request("POST", `/formula-versions/${active.id}/activate`, { headers: admin });
      const old = await t.request("POST", `/formula-versions/${retired.id}/activate`, { headers: admin });

      expect(again).toEqual({
        status: 409,
        body: { code: "FORMULA_VERSION_NOT_DRAFT", params: { status: "active" } },
      });
      expect((old.body as { params: unknown }).params).toEqual({ status: "retired" });
    });

    it("answers 404 for an unknown version or one outside the App Scope, and 400 for a malformed id", async () => {
      const other = t.formulas.addApp("Other");
      const draft = t.formulas.addFormula(other.id, "android", "draft");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [appId] });
      await t.stepUp(admin);
      await t.stepUp(scoped);

      const unknown = await t.request("POST", `/formula-versions/${UNKNOWN_ID}/activate`, { headers: admin });
      const hidden = await t.request("POST", `/formula-versions/${draft.id}/activate`, { headers: scoped });
      const malformed = await t.request("POST", "/formula-versions/nope/activate", { headers: admin });

      expect(unknown).toEqual({ status: 404, body: { code: "FORMULA_VERSION_NOT_FOUND" } });
      expect(hidden).toEqual({ status: 404, body: { code: "FORMULA_VERSION_NOT_FOUND" } });
      expect(malformed.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "id" } });
      expect(t.formulas.formulas[0]?.status).toBe("draft");
    });

    it("needs formulas.manage before step-up is even looked at", async () => {
      const operator = await t.addUser("operator", { roleCode: "operator" });
      const draft = t.formulas.addFormula(appId, "android", "draft");

      const response = await t.request("POST", `/formula-versions/${draft.id}/activate`, { headers: operator });

      expect(response).toEqual({
        status: 403,
        body: { code: "PERMISSION_DENIED", params: { permissions: ["formulas.manage"] } },
      });
    });
  });

  describe("list", () => {
    it("fills a threshold a stored version lacks with the Evaluation default and keeps counts numeric", async () => {
      t.formulas.addFormula(appId, "android", "active", { thresholds: { good_score: "75" } });

      const response = await t.request("GET", "/formula-versions", { headers: admin });

      const [item] = (response.body as { items: FormulaBody[] }).items;
      expect(item?.thresholds).toEqual({ ...THRESHOLDS, good_score: "75" });
      expect(item?.status).toBe("active");
    });

    it("lists only the Apps in the caller's App Scope and needs formulas.view", async () => {
      const other = t.formulas.addApp("Other");
      t.formulas.addFormula(appId, "android", "active");
      t.formulas.addFormula(other.id, "android", "active");
      const scoped = await t.addUser("scoped", { roleCode: "admin", appIds: [appId] });
      const operator = await t.addUser("operator", { roleCode: "operator" });

      const mine = await t.request("GET", "/formula-versions", { headers: scoped });
      const denied = await t.request("GET", "/formula-versions", { headers: operator });

      expect((mine.body as { items: FormulaBody[] }).items.map((item) => item.app_id)).toEqual([appId]);
      expect(denied.status).toBe(403);
    });
  });
});
