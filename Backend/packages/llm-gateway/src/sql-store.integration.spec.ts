import { Pool } from "pg";

import { SqlLlmStore } from "./sql-store";

const url = process.env.LLM_GATEWAY_TEST_DATABASE_URL;
const suite = url === undefined ? describe.skip : describe;

suite("SqlLlmStore trên Postgres thật (cần LLM_GATEWAY_TEST_DATABASE_URL đã áp migration)", () => {
  const pool = new Pool({ connectionString: url ?? "" });
  const store = new SqlLlmStore(pool);

  afterAll(async () => {
    await pool.query("DELETE FROM ai_runs WHERE prompt_version = 'it-llm-gateway'");
    await pool.query("DELETE FROM ai_budgets WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    await pool.end();
  });

  it("ghi ai_runs, cộng chi tiêu theo purpose từ mốc, đọc ngân sách, đánh dấu verifier", async () => {
    await pool.query(
      `INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('CREATIVE_ATTRIBUTES', 2.5)
       ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = 2.5`,
    );
    const base = {
      purpose: "CREATIVE_ATTRIBUTES",
      provider: "gemini",
      model: "gemini-2.5-flash",
      promptVersion: "it-llm-gateway",
      evidencePackHash: null,
      inputTokens: 10,
      outputTokens: 5,
      latencyMs: 12,
    } as const;
    const first = await store.record({ ...base, costUsd: "0.250000", attempts: 1 });
    await store.record({ ...base, costUsd: "0.125000", attempts: 2 });
    const spent = await store.spentUsdSince("CREATIVE_ATTRIBUTES", new Date(Date.now() - 60_000));
    expect(Number(spent)).toBeGreaterThanOrEqual(0.375);
    expect(Number(await store.spentUsdSince("CREATIVE_ATTRIBUTES", new Date(Date.now() + 60_000)))).toBe(0);
    expect(Number(await store.dailyLimitUsd("CREATIVE_ATTRIBUTES"))).toBe(2.5);
    await store.markVerifierResult(first, "rejected");
    const row = await pool.query("SELECT verifier_result, attempts FROM ai_runs WHERE id = $1", [first]);
    expect(row.rows[0]).toEqual({ verifier_result: "rejected", attempts: 1 });
  });
});
