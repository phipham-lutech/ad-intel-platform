import { randomBytes } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";

import { PgTiktokStore, sqlClientOf, tiktokAccessTokenOf, type SqlClient, type SqlRow } from "./pg-store";

interface Call {
  text: string;
  values: readonly unknown[] | undefined;
}

const key = randomBytes(32).toString("base64");
const cipher = new SecretCipher(key);

function fakeSql(rows: SqlRow[] = []): { sql: SqlClient; calls: Call[] } {
  const calls: Call[] = [];
  const sql: SqlClient = {
    query: (text, values) => {
      calls.push({ text, values });
      const answer = text.trimStart().startsWith("SELECT") ? rows : [];
      return Promise.resolve({ rows: answer, rowCount: answer.length });
    },
  };
  return { sql, calls };
}

function row(overrides: SqlRow = {}): SqlRow {
  return {
    ad_account_id: "22222222-2222-4222-8222-222222222222",
    timezone: "America/Los_Angeles",
    is_tracked: true,
    credential_id: "11111111-1111-4111-8111-111111111111",
    credential_status: "active",
    secret_enc: cipher.encrypt(JSON.stringify({ access_token: "long_lived_token", advertiser_ids: ["1"] })),
    ...overrides,
  };
}

describe("tiktokAccessTokenOf", () => {
  it("reads access_token from a JSON secret and takes a bare token as is", () => {
    expect(tiktokAccessTokenOf(JSON.stringify({ access_token: "abc" }))).toBe("abc");
    expect(tiktokAccessTokenOf("  abc123  ")).toBe("abc123");
  });

  it("returns null for a JSON secret without a token and for an empty secret", () => {
    expect(tiktokAccessTokenOf(JSON.stringify({ app_id: "1" }))).toBeNull();
    expect(tiktokAccessTokenOf(JSON.stringify({ access_token: "" }))).toBeNull();
    expect(tiktokAccessTokenOf("   ")).toBeNull();
    expect(tiktokAccessTokenOf("{not json")).toBeNull();
  });
});

describe("PgTiktokStore", () => {
  it("loads a tracked Ad Account by advertiser id and decrypts its access token", async () => {
    const { sql, calls } = fakeSql([row()]);
    const account = await new PgTiktokStore(sql, cipher).find("9900000111001");

    expect(calls[0]?.values).toEqual(["tiktok", "9900000111001"]);
    expect(account).toEqual({
      timezone: "America/Los_Angeles",
      accessToken: "long_lived_token",
      credential: { id: "11111111-1111-4111-8111-111111111111", status: "active" },
    });
  });

  it("returns null for an unknown or untracked Ad Account", async () => {
    expect(await new PgTiktokStore(fakeSql([]).sql, cipher).find("1")).toBeNull();
    expect(await new PgTiktokStore(fakeSql([row({ is_tracked: false })]).sql, cipher).find("1")).toBeNull();
  });

  it("returns no credential for an Ad Account that has none", async () => {
    const bare = row({ credential_id: null, credential_status: null, secret_enc: null });
    const account = await new PgTiktokStore(fakeSql([bare]).sql, cipher).find("1");
    expect(account).toEqual({ timezone: "America/Los_Angeles", accessToken: "", credential: null });
  });

  it("does not decrypt the secret of a credential that is not active", async () => {
    const flagged = row({ credential_status: "error", secret_enc: "v1:broken" });
    const { sql, calls } = fakeSql([flagged]);
    const account = await new PgTiktokStore(sql, cipher).find("1");
    expect(account?.credential).toEqual({ id: flagged.credential_id, status: "error" });
    expect(account?.accessToken).toBe("");
    expect(calls).toHaveLength(1);
  });

  it("flags an active credential whose secret was encrypted with another key and reports it as error", async () => {
    const foreign = new SecretCipher(randomBytes(32).toString("base64")).encrypt("token");
    const { sql, calls } = fakeSql([row({ secret_enc: foreign })]);
    const account = await new PgTiktokStore(sql, cipher).find("1");

    expect(account?.credential?.status).toBe("error");
    expect(calls[1]?.text).toMatch(/UPDATE credentials/);
    expect(calls[1]?.values).toEqual(["11111111-1111-4111-8111-111111111111", "SECRET_UNREADABLE"]);
  });

  it("flags an active credential whose secret holds no access token", async () => {
    const { sql, calls } = fakeSql([row({ secret_enc: cipher.encrypt(JSON.stringify({ app_id: "1" })) })]);
    const account = await new PgTiktokStore(sql, cipher).find("1");

    expect(account?.credential?.status).toBe("error");
    expect(calls[1]?.values).toEqual(["11111111-1111-4111-8111-111111111111", "TIKTOK_TOKEN_INVALID"]);
  });

  it("flags only an active credential as error and records the reason", async () => {
    const { sql, calls } = fakeSql();
    await new PgTiktokStore(sql, cipher).markError("cred-1", "TIKTOK_TOKEN_REJECTED");
    expect(calls[0]?.text).toMatch(/SET status = 'error'/);
    expect(calls[0]?.text).toMatch(/AND status = 'active'/);
    expect(calls[0]?.text).toMatch(/'last_error', jsonb_build_object\(\s*'at'/);
    expect(calls[0]?.values).toEqual(["cred-1", "TIKTOK_TOKEN_REJECTED"]);
  });

  it("inserts pending watermarks on the Ad Account uuid that never overwrite an existing one", async () => {
    const { sql, calls } = fakeSql();
    await new PgTiktokStore(sql, cipher).markPending({
      source: "tiktok",
      accountId: "9900000111001",
      reportingDate: "2026-12-12",
      kind: "delivery",
      hours: [0, 1, 2],
      hourlyUnavailable: false,
    });
    expect(calls[0]?.text).toMatch(/FROM ad_accounts a\s+CROSS JOIN unnest/);
    expect(calls[0]?.text).toMatch(/WHERE a.platform_code = \$1 AND a.external_id = \$2/);
    expect(calls[0]?.text).toMatch(
      /ON CONFLICT \(source, account_ref, reporting_date, reporting_hour, kind\) DO NOTHING/,
    );
    expect(calls[0]?.values).toEqual(["tiktok", "9900000111001", "2026-12-12", [0, 1, 2], "delivery", false]);
  });
});

describe("sqlClientOf", () => {
  it("passes the text and a copy of the values to the pool and keeps rows and rowCount", async () => {
    const seen: unknown[] = [];
    const client = sqlClientOf({
      query: (text: string, values?: unknown[]) => {
        seen.push(text, values);
        return Promise.resolve({ rows: [{ one: 1 }], rowCount: 1 });
      },
    });
    const values = ["a"] as const;
    expect(await client.query("SELECT 1", values)).toEqual({ rows: [{ one: 1 }], rowCount: 1 });
    expect(seen).toEqual(["SELECT 1", ["a"]]);
  });
});
