import { AppScope } from "./app-scope";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";

describe("AppScope", () => {
  it("all covers every App, including a Campaign that has no App yet", () => {
    const scope = AppScope.all();
    expect(scope.isAll).toBe(true);
    expect(scope.allows(BJ)).toBe(true);
    expect(scope.allows(null)).toBe(true);
  });

  it("only covers the assigned Apps and never an unmapped record", () => {
    const scope = AppScope.only([BJ]);
    expect(scope.isAll).toBe(false);
    expect(scope.allows(BJ)).toBe(true);
    expect(scope.allows(SM)).toBe(false);
    expect(scope.allows(null)).toBe(false);
    expect(scope.allows(undefined)).toBe(false);
  });

  it("an empty assignment sees nothing", () => {
    const scope = AppScope.only([]);
    expect(scope.allows(BJ)).toBe(false);
    expect(scope.appIds).toEqual([]);
  });

  it("exposes the assigned App ids sorted and without duplicates", () => {
    expect(AppScope.only([SM, BJ, SM]).appIds).toEqual([BJ, SM]);
  });

  it("filters rows in memory by their App", () => {
    const rows = [
      { id: 1, appId: BJ },
      { id: 2, appId: SM },
      { id: 3, appId: null },
    ];
    expect(AppScope.only([BJ]).filter(rows, (row) => row.appId)).toEqual([{ id: 1, appId: BJ }]);
    expect(AppScope.all().filter(rows, (row) => row.appId)).toHaveLength(3);
  });

  describe("toSql", () => {
    it("allows everything for an all-Apps scope without binding parameters", () => {
      expect(AppScope.all().toSql("c.app_id")).toEqual({ clause: "TRUE", params: [] });
    });

    it("binds the assigned Apps as one uuid array parameter", () => {
      expect(AppScope.only([SM, BJ]).toSql("c.app_id", 3)).toEqual({
        clause: "c.app_id = ANY($3::uuid[])",
        params: [[BJ, SM]],
      });
    });

    it("matches nothing for an empty assignment", () => {
      expect(AppScope.only([]).toSql("app_id")).toEqual({ clause: "FALSE", params: [] });
    });

    it("refuses a column that is not a plain identifier, so it cannot carry SQL", () => {
      expect(() => AppScope.all().toSql("app_id; DROP TABLE users")).toThrow(/column/);
      expect(() => AppScope.only([BJ]).toSql("1 OR 1=1")).toThrow(/column/);
    });

    it("refuses a placeholder position below 1", () => {
      expect(() => AppScope.only([BJ]).toSql("app_id", 0)).toThrow(/position/);
    });
  });
});
