import { Controller, Get, Post } from "@nestjs/common";

import { Authenticated, Public, RequirePermission } from "./access.decorators";
import { AccessService } from "./access.service";
import { CurrentAccess } from "./current-access";
import { MemoryAccessRepository } from "./testing/memory-access-repository";
import { createRbacTestApp } from "./testing/rbac-test-app";
import { ADMIN_REPOSITORY } from "../admin/admin.types";
import { MemoryAdminRepository } from "../admin/testing/memory-admin-repository";

import type { AccessContext } from "./access-context";
import type { RbacTestApp } from "./testing/rbac-test-app";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";
const SOME_UUID = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

@Controller("fixture")
class FixtureController {
  @Public()
  @Get("open")
  open(): { ok: true } {
    return { ok: true };
  }

  @Authenticated()
  @Get("whoami")
  whoami(@CurrentAccess() access: AccessContext): { userId: string; all: boolean; appIds: readonly string[] } {
    return { userId: access.userId, all: access.appScope.isAll, appIds: access.appScope.appIds };
  }

  @RequirePermission("campaigns.view")
  @Get("campaigns")
  campaigns(): { ok: true } {
    return { ok: true };
  }

  @RequirePermission("connections.manage")
  @Post("connections")
  manage(): { ok: true } {
    return { ok: true };
  }

  @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
  @Post("recommendations")
  recommend(): { ok: true } {
    return { ok: true };
  }

  @Get("undeclared")
  undeclared(): { ok: true } {
    return { ok: true };
  }
}

describe("global access guard", () => {
  let t: RbacTestApp;

  beforeEach(async () => {
    t = await createRbacTestApp({ controllers: [FixtureController] });
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("lets a public route through without a session", async () => {
    expect(await t.request("GET", "/fixture/open")).toEqual({ status: 200, body: { ok: true } });
  });

  it("blocks a route that declares nothing, for everyone", async () => {
    const admin = await t.addUser("admin", { roleCode: "admin" });
    const anonymous = await t.request("GET", "/fixture/undeclared");
    const signedIn = await t.request("GET", "/fixture/undeclared", { headers: admin });
    expect(anonymous).toEqual({ status: 403, body: { code: "PERMISSION_DENIED", params: { permissions: [] } } });
    expect(signedIn.status).toBe(403);
    expect(signedIn.body).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("asks an anonymous caller of an authenticated or permission route to sign in", async () => {
    expect(await t.request("GET", "/fixture/whoami")).toEqual({ status: 401, body: { code: "UNAUTHENTICATED" } });
    expect(await t.request("GET", "/fixture/campaigns")).toEqual({ status: 401, body: { code: "UNAUTHENTICATED" } });
    const forged = await t.request("GET", "/fixture/campaigns", { headers: { cookie: "adintel_session=forged" } });
    expect(forged.status).toBe(401);
  });

  it("keeps CSRF in front of the permission check", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    const withoutCsrf = await t.request("POST", "/fixture/connections", { headers: { cookie: viewer.cookie ?? "" } });
    expect(withoutCsrf).toEqual({ status: 403, body: { code: "CSRF_INVALID" } });
  });

  it("allows an authenticated route to any signed-in user", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer", appIds: [SM, BJ] });
    expect(await t.request("GET", "/fixture/whoami", { headers: viewer })).toEqual({
      status: 200,
      body: { userId: "viewer", all: false, appIds: [BJ, SM] },
    });
  });

  it("answers 403 PERMISSION_DENIED naming the missing permission", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    expect(await t.request("GET", "/fixture/campaigns", { headers: viewer })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(await t.request("POST", "/fixture/connections", { headers: viewer })).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["connections.manage"] } },
    });
  });

  it("applies role union grant minus revoke", async () => {
    const operator = await t.addUser("operator", { roleCode: "operator" });
    const granted = await t.addUser("granted", { roleCode: "operator", grants: ["connections.manage"] });
    const revoked = await t.addUser("revoked", { roleCode: "admin", revokes: ["connections.manage"] });
    expect((await t.request("POST", "/fixture/connections", { headers: operator })).status).toBe(403);
    expect((await t.request("POST", "/fixture/connections", { headers: granted })).status).toBe(201);
    expect((await t.request("POST", "/fixture/connections", { headers: revoked })).status).toBe(403);
  });

  it("accepts any one of several declared permissions", async () => {
    const operator = await t.addUser("operator", { roleCode: "operator" });
    const campaignOnly = await t.addUser("c", { roleCode: "viewer", grants: ["campaigns.request_recommendation"] });
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    expect((await t.request("POST", "/fixture/recommendations", { headers: operator })).status).toBe(201);
    expect((await t.request("POST", "/fixture/recommendations", { headers: campaignOnly })).status).toBe(201);
    const denied = await t.request("POST", "/fixture/recommendations", { headers: viewer });
    expect(denied).toEqual({
      status: 403,
      body: {
        code: "PERMISSION_DENIED",
        params: { permissions: ["campaigns.request_recommendation", "creatives.request_recommendation"] },
      },
    });
  });

  it("holds back a user who must enrol in 2FA before any permission is checked", async () => {
    const pending = await t.addUser("pending", { roleCode: "admin", mustEnrolTwoFactor: true });
    expect(await t.request("GET", "/fixture/campaigns", { headers: pending })).toEqual({
      status: 403,
      body: { code: "TWO_FACTOR_REQUIRED" },
    });
    expect((await t.request("GET", "/auth/me", { headers: pending })).status).toBe(200);
  });

  it("stops serving a disabled user at once, even with a live session", async () => {
    const admin = await t.addUser("admin", { roleCode: "admin" });
    expect((await t.request("GET", "/fixture/campaigns", { headers: admin })).status).toBe(200);
    t.repository.addUser("admin", { roleCode: "admin", status: "disabled" });
    await t.app.get(AccessService).invalidateUser("admin");
    expect(await t.request("GET", "/fixture/campaigns", { headers: admin })).toEqual({
      status: 401,
      body: { code: "UNAUTHENTICATED" },
    });
  });

  it("serves cached permissions until the user is invalidated", async () => {
    const operator = await t.addUser("operator", { roleCode: "operator" });
    expect((await t.request("POST", "/fixture/connections", { headers: operator })).status).toBe(403);
    t.repository.addUser("operator", { roleCode: "operator", grants: ["connections.manage"] });
    expect((await t.request("POST", "/fixture/connections", { headers: operator })).status).toBe(403);
    await t.app.get(AccessService).invalidateUser("operator");
    expect((await t.request("POST", "/fixture/connections", { headers: operator })).status).toBe(201);
  });

  it("reads the database at most once per user across requests", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    for (let index = 0; index < 3; index += 1) await t.request("GET", "/fixture/campaigns", { headers: viewer });
    expect(t.repository.loads).toBe(1);
  });
});

describe("access rules on the real routes", () => {
  let t: RbacTestApp;

  beforeEach(async () => {
    const repository = new MemoryAccessRepository();
    t = await createRbacTestApp({
      fullApp: true,
      repository,
      overrides: [{ token: ADMIN_REPOSITORY, value: new MemoryAdminRepository(repository) }],
    });
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("answers a viewer calling a connections.manage route with 403 PERMISSION_DENIED", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    const result = await t.request("PUT", `/adjust-mappings/${SOME_UUID}`, { headers: viewer, payload: {} });
    expect(result).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["connections.manage"] } },
    });
    expect((await t.request("GET", "/insights", { headers: viewer })).status).toBe(501);
  });

  it("lets an operator with a formulas.manage grant create a Formula Version, and nobody else", async () => {
    const plain = await t.addUser("plain", { roleCode: "operator" });
    const granted = await t.addUser("granted", { roleCode: "operator", grants: ["formulas.manage"] });
    expect((await t.request("POST", "/formula-versions", { headers: plain, payload: {} })).status).toBe(403);
    // Past the permission guard the empty body is refused as a validation error instead of reaching the database.
    expect((await t.request("POST", "/formula-versions", { headers: granted, payload: {} })).status).toBe(400);
  });

  it("blocks an admin whose users.manage was revoked, but keeps the rest of the role", async () => {
    const admin = await t.addUser("admin", { roleCode: "admin", revokes: ["users.manage"] });
    const blocked = await t.request("POST", "/users", { headers: admin, payload: {} });
    expect(blocked).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["users.manage"] } },
    });
    expect((await t.request("GET", "/insights", { headers: admin })).status).toBe(501);
  });

  it("reads a User's overrides with users.view but changes them only with users.manage", async () => {
    const reader = await t.addUser("reader", { roleCode: "viewer", grants: ["users.view"] });
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    expect((await t.request("GET", `/users/${SOME_UUID}/overrides`, { headers: viewer })).status).toBe(403);
    expect((await t.request("GET", `/users/${SOME_UUID}/overrides`, { headers: reader })).status).toBe(404);
    expect((await t.request("PUT", `/users/${SOME_UUID}/overrides`, { headers: reader, payload: {} })).status).toBe(
      403,
    );
  });

  it("keeps the health check and login reachable without a session", async () => {
    expect(await t.request("GET", "/healthz")).toEqual({ status: 200, body: { status: "ok" } });
    const login = await t.request("POST", "/auth/login", { payload: {} });
    expect(login.status).toBe(400);
  });

  it("serves the permission catalog from code to users who may view users", async () => {
    const admin = await t.addUser("admin", { roleCode: "admin" });
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    const result = await t.request("GET", "/permissions", { headers: admin });
    expect(result.status).toBe(200);
    const items = (result.body as { items: { key: string; feature: string; action: string; sensitive: boolean }[] })
      .items;
    expect(items).toHaveLength(22);
    expect(items[0]).toEqual({ key: "overview.view", feature: "overview", action: "view", sensitive: false });
    expect(items.find((item) => item.key === "users.manage")?.sensitive).toBe(true);
    expect((await t.request("GET", "/permissions", { headers: viewer })).status).toBe(403);
  });
});
