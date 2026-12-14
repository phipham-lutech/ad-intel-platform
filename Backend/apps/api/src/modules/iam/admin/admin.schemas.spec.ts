import { decodeUserCursor, encodeUserCursor, overridesSchema, roleCodeFromName } from "./admin.schemas";

describe("roleCodeFromName", () => {
  it.each([
    ["Analyst", "analyst"],
    ["Quản lý Đối tác", "quan_ly_doi_tac"],
    ["  Ops -- Lead  ", "ops_lead"],
    ["2nd line", "role_2nd_line"],
    ["???", "role"],
  ])("turns %j into %j", (name, code) => {
    expect(roleCodeFromName(name)).toBe(code);
  });

  it("always satisfies the roles.code constraint", () => {
    for (const name of ["Ünïcode", "a b c", "9", "-x-", "ĐĐ"]) {
      expect(roleCodeFromName(name)).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});

describe("user cursor", () => {
  it("round-trips an email", () => {
    expect(decodeUserCursor(encodeUserCursor("a.b@lutech.vn"))).toBe("a.b@lutech.vn");
  });

  it("rejects an empty or non-lowercase cursor", () => {
    expect(() => decodeUserCursor("")).toThrow();
    expect(() => decodeUserCursor(Buffer.from("A@B.vn").toString("base64url"))).toThrow();
  });
});

describe("overridesSchema", () => {
  it("sorts permissions in catalog order and drops duplicates", () => {
    const parsed = overridesSchema.parse({
      grant: ["audit.view", "users.view", "audit.view"],
      revoke: [],
    });
    expect(parsed.grant).toEqual(["users.view", "audit.view"]);
  });

  it("refuses a key that is both granted and revoked", () => {
    expect(overridesSchema.safeParse({ grant: ["users.view"], revoke: ["users.view"] }).success).toBe(false);
  });
});
