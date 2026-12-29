import { describe, expect, it } from "vitest";

import { roleName } from "./roleName";

describe("roleName", () => {
  it("names the built-in roles and keeps the code of any other role", () => {
    expect(roleName("system_admin")).toBe("System Admin");
    expect(roleName("branch_admin")).toBe("Branch Admin");
    expect(roleName("ua_lead")).toBe("ua_lead");
  });
});
