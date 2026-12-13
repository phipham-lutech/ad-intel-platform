import { AppScope } from "./app-scope";
import { scopedQuery } from "./scoped-query";

import type { Queryable } from "./scoped-query";
import type { QueryResultRow } from "pg";

const BJ = "11111111-1111-4111-8111-111111111111";
const SM = "22222222-2222-4222-8222-222222222222";

interface Call {
  text: string;
  values: unknown[];
}

function recorder(rows: QueryResultRow[] = []): { db: Queryable; calls: Call[] } {
  const calls: Call[] = [];
  const db: Queryable = {
    query: (text: string, values: unknown[]) => {
      calls.push({ text, values });
      return Promise.resolve({ rows: rows as never[] });
    },
  };
  return { db, calls };
}

describe("scopedQuery", () => {
  it("replaces the placeholder with the scope filter after the caller's own parameters", async () => {
    const { db, calls } = recorder([{ id: "c1" }]);
    const rows = await scopedQuery<{ id: string }>(
      db,
      AppScope.only([SM, BJ]),
      "c.app_id",
      "SELECT c.id FROM campaigns c WHERE {app_scope} AND c.status = $1 ORDER BY c.name",
      ["active"],
    );
    expect(rows).toEqual([{ id: "c1" }]);
    expect(calls).toEqual([
      {
        text: "SELECT c.id FROM campaigns c WHERE c.app_id = ANY($2::uuid[]) AND c.status = $1 ORDER BY c.name",
        values: ["active", [BJ, SM]],
      },
    ]);
  });

  it("adds no parameter for an all-Apps scope", async () => {
    const { db, calls } = recorder();
    await scopedQuery(db, AppScope.all(), "app_id", "SELECT id FROM campaigns WHERE {app_scope}");
    expect(calls).toEqual([{ text: "SELECT id FROM campaigns WHERE TRUE", values: [] }]);
  });

  it("matches nothing for an empty scope", async () => {
    const { db, calls } = recorder();
    await scopedQuery(db, AppScope.only([]), "app_id", "SELECT id FROM campaigns WHERE {app_scope}");
    expect(calls[0]?.text).toBe("SELECT id FROM campaigns WHERE FALSE");
  });

  it("refuses a query that does not apply the scope, before touching the database", async () => {
    const { db, calls } = recorder();
    await expect(scopedQuery(db, AppScope.all(), "app_id", "SELECT id FROM campaigns")).rejects.toThrow(
      /\{app_scope\}/,
    );
    expect(calls).toEqual([]);
  });

  it("refuses a query that names the placeholder twice", async () => {
    const { db } = recorder();
    const text = "SELECT 1 FROM a WHERE {app_scope} UNION SELECT 1 FROM b WHERE {app_scope}";
    await expect(scopedQuery(db, AppScope.all(), "app_id", text)).rejects.toThrow(/exactly once/);
  });
});
