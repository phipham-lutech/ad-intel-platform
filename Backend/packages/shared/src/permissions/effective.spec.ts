import { PERMISSION_KEYS } from "./catalog";
import { computeEffectivePermissions } from "./effective";

describe("computeEffectivePermissions", () => {
  it("is the role permissions when there are no overrides", () => {
    expect(computeEffectivePermissions({ role: ["overview.view", "campaigns.view"], grants: [], revokes: [] })).toEqual(
      ["overview.view", "campaigns.view"],
    );
  });

  it("adds grants on top of the role", () => {
    expect(computeEffectivePermissions({ role: ["overview.view"], grants: ["formulas.manage"], revokes: [] })).toEqual([
      "overview.view",
      "formulas.manage",
    ]);
  });

  it("removes revokes from the role", () => {
    expect(
      computeEffectivePermissions({ role: ["users.view", "users.update"], grants: [], revokes: ["users.update"] }),
    ).toEqual(["users.view"]);
  });

  it("lets a revoke win over a grant of the same permission", () => {
    expect(computeEffectivePermissions({ role: [], grants: ["fx.override"], revokes: ["fx.override"] })).toEqual([]);
  });

  it("ignores duplicates and keys that are not in the catalog", () => {
    expect(
      computeEffectivePermissions({
        role: ["overview.view", "overview.view", "legacy.thing"],
        grants: ["overview.view", "nope"],
        revokes: ["also.unknown"],
      }),
    ).toEqual(["overview.view"]);
  });

  it("returns keys in catalog order regardless of input order", () => {
    expect(
      computeEffectivePermissions({ role: ["audit.view", "overview.view"], grants: ["fx.view"], revokes: [] }),
    ).toEqual(["overview.view", "fx.view", "audit.view"]);
  });

  it("gives the system level the whole catalog, whatever the role and overrides say", () => {
    expect(
      computeEffectivePermissions({ level: "system", role: [], grants: [], revokes: ["users.view", "fx.override"] }),
    ).toEqual([...PERMISSION_KEYS]);
  });
  it("treats every other level by its role and overrides alone", () => {
    for (const level of ["branch", "leader", "member"] as const) {
      expect(computeEffectivePermissions({ level, role: ["overview.view"], grants: [], revokes: [] })).toEqual([
        "overview.view",
      ]);
    }
  });
});
