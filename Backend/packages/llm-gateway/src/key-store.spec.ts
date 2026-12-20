import { SqlLlmKeyStore } from "./key-store";

import type { SqlExecutor } from "./sql-store";

function keyRow(provider: string): Record<string, unknown> {
  return {
    id: "key-1",
    label: "Test",
    provider,
    status: "active",
    cooldown_until: null,
    rpm_limit: 60,
    tpm_limit: 1_000_000,
    rpd_limit: 1500,
    minute_requests: 0,
    minute_tokens: 0,
    used_today: 0,
    last_used_at: null,
  };
}

function storeReturning(rows: readonly Record<string, unknown>[]): SqlLlmKeyStore {
  const executor: SqlExecutor = { query: () => Promise.resolve({ rows }) };
  return new SqlLlmKeyStore(executor, (stored) => stored);
}

describe("SqlLlmKeyStore.loadKeys", () => {
  it.each(["gemini", "gemini_gateway", "openai", "anthropic"])("loads a %s key", async (provider) => {
    const keys = await storeReturning([keyRow(provider)]).loadKeys([provider as never], new Date());
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ id: "key-1", provider, rpmLimit: 60, tpmLimit: 1_000_000, rpdLimit: 1500 });
  });

  it("skips a row with an unknown provider or an unknown status", async () => {
    const store = storeReturning([keyRow("other"), { ...keyRow("gemini"), status: "inactive" }]);
    await expect(store.loadKeys(["gemini"], new Date())).resolves.toEqual([]);
  });
});
