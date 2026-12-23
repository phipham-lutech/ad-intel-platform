import { ENRICHMENT_OFF_MESSAGE, buildEnrichmentSyncTick } from "./handler";
import { PgAdsManagementSettingsSource, envAdsManagementSettings } from "./settings-source";
import { jsonResponse, page } from "./testing/fixture";

import type { SqlExecutor } from "./ports";

// Stands in for the AES-GCM cipher: "enc:" + plaintext.
const decrypt = (stored: string): string => {
  if (!stored.startsWith("enc:")) throw new Error("bad tag");
  return stored.slice(4);
};

function credentials(rows: { secret_enc: string; status: string }[][]): SqlExecutor & { calls: number } {
  const executor = {
    calls: 0,
    query: () => {
      const result = rows[Math.min(executor.calls, rows.length - 1)] ?? [];
      executor.calls += 1;
      return Promise.resolve({ rows: result });
    },
  };
  return executor;
}

const secret = (value: unknown) => ({ secret_enc: `enc:${JSON.stringify(value)}`, status: "active" });
const ENV = {
  ADS_MANAGEMENT_ENABLED: "true",
  ADS_MANAGEMENT_URL: "https://env.example.test",
  ADS_MANAGEMENT_API_KEY: "env-key",
};

describe("PgAdsManagementSettingsSource", () => {
  it("prefers the active Settings credential over the env and keeps the env paging", async () => {
    const sql = credentials([[secret({ base_url: "https://am.example.test", api_key: "ui-key" })]]);
    const source = new PgAdsManagementSettingsSource(
      sql,
      decrypt,
      { ...ENV, ADS_MANAGEMENT_PAGE_SIZE: "50" },
      {
        warn: () => undefined,
      },
    );
    expect(await source.current()).toEqual({
      baseUrl: "https://am.example.test",
      apiKey: "ui-key",
      pageSize: 50,
      timeoutMs: 20_000,
      maxPagesPerRun: 100,
    });
  });

  it("falls back to the env connection, and to none without it", async () => {
    const withEnv = new PgAdsManagementSettingsSource(credentials([[]]), decrypt, ENV, { warn: () => undefined });
    expect(await withEnv.current()).toMatchObject({ baseUrl: "https://env.example.test", apiKey: "env-key" });
    const without = new PgAdsManagementSettingsSource(credentials([[]]), decrypt, {}, { warn: () => undefined });
    expect(await without.current()).toBeNull();
  });

  it("is off, env connection included, while the Settings credential is turned off", async () => {
    const off = { ...secret({ base_url: "https://am.example.test", api_key: "ui-key" }), status: "disabled" };
    const source = new PgAdsManagementSettingsSource(credentials([[off]]), decrypt, ENV, { warn: () => undefined });
    expect(await source.current()).toBeNull();
  });

  it("ignores a credential it cannot read, warns once and never logs the secret", async () => {
    const warnings: string[] = [];
    const sql = credentials([
      [{ secret_enc: "garbage-secret", status: "active" }],
      [secret({ base_url: "ftp://x", api_key: "k" })],
    ]);
    const source = new PgAdsManagementSettingsSource(sql, decrypt, {}, { warn: (m) => warnings.push(m) });
    expect(await source.current()).toBeNull();
    expect(await source.current()).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/garbage|ftp/);
  });

  it("reads the credential again on every call, so one added in Settings works without a restart", async () => {
    const sql = credentials([[], [secret({ base_url: "https://am.example.test", api_key: "new" })]]);
    const source = new PgAdsManagementSettingsSource(sql, decrypt, {}, { warn: () => undefined });
    expect(await source.current()).toBeNull();
    expect(await source.current()).toMatchObject({ apiKey: "new" });
  });
});

describe("envAdsManagementSettings", () => {
  it("ignores an enabled env connection without URL or key instead of throwing", () => {
    const warnings: string[] = [];
    expect(envAdsManagementSettings({ ADS_MANAGEMENT_ENABLED: "true" }, { warn: (m) => warnings.push(m) })).toBeNull();
    expect(warnings).toHaveLength(1);
  });
});

describe("buildEnrichmentSyncTick with a settings source", () => {
  function tickWith(settings: Parameters<typeof buildEnrichmentSyncTick>[0]["settings"], warnings: string[]) {
    const fetched: string[] = [];
    const redis = {
      get: () => Promise.resolve(null),
      set: () => Promise.resolve("OK"),
      del: () => Promise.resolve(1),
      pttl: () => Promise.resolve(-2),
      eval: () => Promise.resolve(1),
    };
    const tick = buildEnrichmentSyncTick({
      settings,
      redis: redis as never,
      sql: { query: () => Promise.resolve({ rows: [] }) },
      fetchImpl: (url, init) => {
        fetched.push(`${url} ${new Headers(init?.headers).get("x-api-key") ?? ""}`);
        return Promise.resolve(jsonResponse(page([])));
      },
      logger: { info: () => undefined, warn: (m) => warnings.push(m) },
    });
    return { tick, fetched };
  }

  it("reports disabled and says so once while there is no connection, then syncs once one appears", async () => {
    const warnings: string[] = [];
    let current: { baseUrl: string; apiKey: string } | null = null;
    const settings = {
      current: () =>
        Promise.resolve(current === null ? null : { ...current, pageSize: 10, timeoutMs: 1000, maxPagesPerRun: 1 }),
    };
    const { tick, fetched } = tickWith(settings, warnings);
    expect(await tick()).toEqual({ status: "disabled" });
    expect(await tick()).toEqual({ status: "disabled" });
    expect(warnings).toEqual([ENRICHMENT_OFF_MESSAGE]);

    current = { baseUrl: "https://am.example.test", apiKey: "ui-key" };
    expect(await tick()).toMatchObject({ status: "synced", pages: 1 });
    expect(fetched).toEqual(["https://am.example.test/internal/v1/creatives?limit=10 ui-key"]);

    current = null;
    expect(await tick()).toEqual({ status: "disabled" });
    expect(warnings).toEqual([ENRICHMENT_OFF_MESSAGE, ENRICHMENT_OFF_MESSAGE]);
  });
});
