import { SqlLlmStore } from "./sql-store";

import type { SqlExecutor } from "./sql-store";

interface Call {
  readonly text: string;
  readonly params: readonly unknown[];
}

function executor(rows: Record<string, unknown>[]): SqlExecutor & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    query: (text, params) => {
      calls.push({ text, params });
      return Promise.resolve({ rows });
    },
  };
}

describe("SqlLlmStore", () => {
  it("record chèn đủ cột và trả id", async () => {
    const db = executor([{ id: "11111111-1111-1111-1111-111111111111" }]);
    const id = await new SqlLlmStore(db).record({
      purpose: "INSIGHT_DRAFT",
      provider: "openai",
      model: "m",
      promptVersion: "v1",
      evidencePackHash: null,
      inputTokens: 1,
      outputTokens: 2,
      costUsd: "0.000100",
      latencyMs: 5,
      attempts: 2,
    });
    expect(id).toBe("11111111-1111-1111-1111-111111111111");
    expect(db.calls[0]?.text).toContain("INSERT INTO ai_runs");
    expect(db.calls[0]?.params).toEqual(["INSIGHT_DRAFT", "openai", "m", "v1", null, 1, 2, "0.000100", 5, 2]);
  });

  it("spentUsdSince và dailyLimitUsd đọc chuỗi decimal", async () => {
    const store = new SqlLlmStore(executor([{ spent: "1.250000", daily_limit: "5.0000" }]));
    expect(await store.spentUsdSince("INSIGHT_DRAFT", new Date("2026-12-13T17:00:00.000Z"))).toBe("1.250000");
    expect(await store.dailyLimitUsd("INSIGHT_DRAFT")).toBe("5.0000");
  });

  it("dailyLimitUsd trả null khi không có dòng", async () => {
    expect(await new SqlLlmStore(executor([])).dailyLimitUsd("INSIGHT_DRAFT")).toBeNull();
  });
});
