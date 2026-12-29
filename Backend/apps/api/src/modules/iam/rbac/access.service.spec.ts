import { PERMISSION_KEYS } from "@adintel/shared";

import { AccessService } from "./access.service";
import { MemoryAccessCache } from "./testing/memory-access-cache";
import { MemoryAccessRepository } from "./testing/memory-access-repository";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";

describe("AccessService", () => {
  let repository: MemoryAccessRepository;
  let service: AccessService;

  beforeEach(() => {
    repository = new MemoryAccessRepository();
    service = new AccessService(repository, new MemoryAccessCache());
  });

  it("gives a viewer only what the viewer role holds", async () => {
    repository.addUser("viewer", { roleCode: "viewer" });
    expect(await service.effectivePermissions("viewer")).toEqual([
      "overview.view",
      "campaigns.view",
      "creatives.view",
      "insights.view",
    ]);
  });

  it("adds a grant on top of the role (operator + formulas.manage)", async () => {
    repository.addUser("op", { roleCode: "operator", grants: ["formulas.manage"] });
    const permissions = await service.effectivePermissions("op");
    expect(permissions).toContain("formulas.manage");
    expect(permissions).toContain("insights.review");
  });

  it("removes a revoke from the role (admin - users.update)", async () => {
    repository.addUser("admin", { roleCode: "admin", revokes: ["users.update"] });
    const permissions = await service.effectivePermissions("admin");
    expect(permissions).not.toContain("users.update");
    expect(permissions).toContain("users.view");
    expect(permissions).toHaveLength(PERMISSION_KEYS.length - 1);
  });

  it("gives a System Admin every permission and every App, whatever the overrides say", async () => {
    repository.addUser("root", { roleCode: "system_admin", revokes: ["overview.view"], allApps: false });
    expect(await service.effectivePermissions("root")).toEqual([...PERMISSION_KEYS]);
    const context = await service.accessFor("root");
    expect(context?.isSystemAdmin).toBe(true);
    expect(context?.appScope.isAll).toBe(true);
  });

  it("returns nothing for an unknown or disabled user", async () => {
    repository.addUser("off", { roleCode: "admin", status: "disabled" });
    expect(await service.effectivePermissions("off")).toEqual([]);
    expect(await service.effectivePermissions("nobody")).toEqual([]);
    expect(await service.accessFor("off")).toBeNull();
  });

  it("carries the App Scope on the access context", async () => {
    repository.addUser("bj", { roleCode: "viewer", appIds: [BJ] });
    repository.addUser("all", { roleCode: "viewer", allApps: true });
    const bj = await service.accessFor("bj");
    expect(bj?.appScope.allows(BJ)).toBe(true);
    expect(bj?.appScope.allows(SM)).toBe(false);
    expect((await service.accessFor("all"))?.appScope.isAll).toBe(true);
  });

  it("reads the repository once per user until invalidated", async () => {
    repository.addUser("op", { roleCode: "operator" });
    await service.accessFor("op");
    await service.accessFor("op");
    await service.effectivePermissions("op");
    expect(repository.loads).toBe(1);
  });

  it("serves the old permissions until the user is invalidated, then the new ones", async () => {
    repository.addUser("op", { roleCode: "operator" });
    expect(await service.effectivePermissions("op")).not.toContain("formulas.manage");
    repository.addUser("op", { roleCode: "operator", grants: ["formulas.manage"] });
    expect(await service.effectivePermissions("op")).not.toContain("formulas.manage");
    await service.invalidateUser("op");
    expect(await service.effectivePermissions("op")).toContain("formulas.manage");
  });

  it("picks up a changed role for every user after invalidateAllUsers", async () => {
    repository.addUser("a", { roleCode: "viewer" });
    repository.addUser("b", { roleCode: "viewer" });
    await service.effectivePermissions("a");
    await service.effectivePermissions("b");
    repository.roles.set("viewer", ["overview.view"]);
    await service.invalidateAllUsers();
    expect(await service.effectivePermissions("a")).toEqual(["overview.view"]);
    expect(await service.effectivePermissions("b")).toEqual(["overview.view"]);
  });

  it("knows what a context can do", async () => {
    repository.addUser("viewer", { roleCode: "viewer" });
    const access = await service.accessFor("viewer");
    expect(access?.can("overview.view")).toBe(true);
    expect(access?.can("connections.manage")).toBe(false);
    expect(access?.canAny(["connections.manage", "campaigns.view"])).toBe(true);
    expect(access?.canAny(["connections.manage"])).toBe(false);
  });
});
