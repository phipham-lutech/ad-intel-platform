import { SecretCipher } from "@adintel/platform-clients";

import { CredentialUnreadableError, type SqlExecutor } from "./ports";
import {
  SqlAccountDirectory,
  SqlCredentialSource,
  SqlFxLookup,
  SqlUnlistedCampaigns,
  SqlWatermarkStore,
  WATERMARK_PENDING_SQL,
} from "./sql-ports";

interface Recorded {
  text: string;
  params: readonly unknown[];
}

function executor(rows: Record<string, unknown>[] = []): { sql: SqlExecutor; calls: Recorded[] } {
  const calls: Recorded[] = [];
  return {
    calls,
    sql: {
      query: (text, params) => {
        calls.push({ text, params });
        return Promise.resolve({ rows });
      },
    },
  };
}

const KEY = Buffer.alloc(32, 7).toString("base64");
const cipher = new SecretCipher(KEY);

describe("SqlAccountDirectory", () => {
  it("finds a Meta Ad Account by its external id", async () => {
    const { sql, calls } = executor([
      {
        id: "11111111-1111-4111-8111-111111111111",
        external_id: "act_1",
        currency: "VND",
        timezone: "Asia/Ho_Chi_Minh",
        is_tracked: true,
        credential_id: "22222222-2222-4222-8222-222222222222",
      },
    ]);
    const account = await new SqlAccountDirectory(sql).find("act_1");
    expect(account).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      externalId: "act_1",
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      isTracked: true,
      credentialId: "22222222-2222-4222-8222-222222222222",
    });
    expect(calls[0]?.params).toEqual(["act_1"]);
    expect(calls[0]?.text).toContain("platform_code = 'meta'");
  });

  it("returns null when there is no such Ad Account", async () => {
    expect(await new SqlAccountDirectory(executor().sql).find("act_missing")).toBeNull();
  });
});

describe("SqlCredentialSource", () => {
  const secret = cipher.encrypt(
    JSON.stringify({ access_token: "tok_live", app_id: "9900000001", app_secret: "app_secret_live" }),
  );

  function source(rows: Record<string, unknown>[]) {
    const run = executor(rows);
    return { ...run, source: new SqlCredentialSource(run.sql, (stored) => cipher.decrypt(stored)) };
  }

  it("decrypts the token and app secret of an active credential", async () => {
    const { source: credentials } = source([{ status: "active", secret_enc: secret, meta: { app_id: "9900000001" } }]);
    expect(await credentials.load("cred-1")).toEqual({
      status: "active",
      credential: { token: "tok_live", appId: "9900000001", appSecret: "app_secret_live" },
      secretEnc: secret,
    });
  });

  it("does not decrypt a credential that is in error or disabled", async () => {
    for (const status of ["error", "disabled"] as const) {
      const { source: credentials } = source([{ status, secret_enc: "not even encrypted", meta: {} }]);
      expect(await credentials.load("cred-1")).toEqual({ status: "unusable", reason: status });
    }
  });

  it("reports a credential that does not exist", async () => {
    const { source: credentials } = source([]);
    expect(await credentials.load("cred-1")).toEqual({ status: "unusable", reason: "missing" });
  });

  it("throws CredentialUnreadableError, never the secret, when the stored value cannot be used", async () => {
    const wrongKey = new SecretCipher(Buffer.alloc(32, 9).toString("base64"));
    const cases = [
      { status: "active", secret_enc: secret, meta: { app_id: "1" } },
      { status: "active", secret_enc: cipher.encrypt("not json"), meta: { app_id: "1" } },
      {
        status: "active",
        secret_enc: cipher.encrypt(JSON.stringify({ access_token: "only a token" })),
        meta: { app_id: "1" },
      },
      { status: "active", secret_enc: secret, meta: {} },
    ];
    for (const [index, row] of cases.entries()) {
      const run = executor([row]);
      const credentials = new SqlCredentialSource(run.sql, (stored) =>
        index === 0 ? wrongKey.decrypt(stored) : cipher.decrypt(stored),
      );
      const failure = await credentials.load("cred-1").catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(CredentialUnreadableError);
      expect((failure as Error).message).not.toContain("tok_live");
      expect((failure as Error).message).not.toContain("app_secret_live");
    }
  });

  it("marks a credential as error with the Meta error reference and no secret", async () => {
    const { source: credentials, calls } = source([]);
    const at = new Date("2026-12-13T05:00:00.000Z");
    await credentials.markFailed("cred-1", {
      at,
      message: "Error validating access token",
      secretEnc: "v1:refused",
      ref: { code: 190, subcode: 463, fbtraceId: "Abc", httpStatus: 400, kind: "AUTH" },
    });
    expect(calls[0]?.text).toMatch(/SET status = 'error'/);
    expect(calls[0]?.text).toMatch(/status = 'active'/);
    expect(calls[0]?.params[0]).toBe("cred-1");
    expect(JSON.parse(String(calls[0]?.params[1]))).toEqual({
      at: "2026-12-13T05:00:00.000Z",
      message: "Error validating access token",
      code: 190,
      subcode: 463,
      fbtrace_id: "Abc",
      http_status: 400,
      kind: "AUTH",
    });
    expect(calls[0]?.text).toMatch(/'last_error_code', \$3::text/);
    expect(calls[0]?.params[2]).toBe("META_190");
    // A secret an admin entered after the pull started is not the one Meta refused.
    expect(calls[0]?.text).toMatch(/secret_enc = \$4/);
    expect(calls[0]?.params[3]).toBe("v1:refused");
  });

  it("names a failure without a Meta code by its kind", async () => {
    const { source: credentials, calls } = source([]);
    await credentials.markFailed("cred-1", {
      at: new Date("2026-12-13T05:00:00.000Z"),
      message: "refused",
      secretEnc: "v1:refused",
      ref: { code: null, subcode: null, fbtraceId: null, httpStatus: 401, kind: "AUTH" },
    });
    expect(calls[0]?.params[2]).toBe("META_AUTH");
  });

  it("marks a credential whose secret cannot be read with a code of its own", async () => {
    const { source: credentials, calls } = source([]);
    await credentials.markUnreadable("cred-1", new Date("2026-12-13T05:00:00.000Z"), "cannot be decrypted");
    expect(calls[0]?.text).toMatch(/SET status = 'error'/);
    expect(calls[0]?.params).toEqual([
      "cred-1",
      JSON.stringify({ at: "2026-12-13T05:00:00.000Z", message: "cannot be decrypted" }),
      "SECRET_UNREADABLE",
      null,
    ]);
  });
});

describe("SqlWatermarkStore", () => {
  it("inserts one pending row per hour and leaves a row that already exists alone", async () => {
    const { sql, calls } = executor();
    await new SqlWatermarkStore(sql).markPending({
      adAccountId: "11111111-1111-4111-8111-111111111111",
      reportingDate: "2026-12-12",
      hours: [0, 1, 2],
      kind: "delivery",
      hourlyUnavailable: false,
    });
    expect(calls[0]?.text).toBe(WATERMARK_PENDING_SQL);
    expect(calls[0]?.text).toMatch(
      /ON CONFLICT \(source, account_ref, reporting_date, reporting_hour, kind\)\s+DO NOTHING/,
    );
    expect(calls[0]?.params).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "2026-12-12",
      [0, 1, 2],
      "delivery",
      false,
    ]);
  });
});

describe("SqlFxLookup", () => {
  it("looks for the official rate of the Reporting Date in either direction of the pair", async () => {
    const found = executor([{ one: 1 }]);
    expect(await new SqlFxLookup(found.sql).hasOfficialRate("VND", "2026-12-12")).toBe(true);
    expect(found.calls[0]?.params).toEqual(["VND", "2026-12-12"]);
    expect(await new SqlFxLookup(executor().sql).hasOfficialRate("VND", "2026-12-12")).toBe(false);
  });
});

describe("SqlUnlistedCampaigns", () => {
  it("lists the placeholder Meta Campaigns of one Ad Account, capped", async () => {
    const { sql, calls } = executor([{ external_id: "52539413716398" }, { external_id: "52539421079198" }]);
    const ids = await new SqlUnlistedCampaigns(sql).find("11111111-1111-4111-8111-111111111111", 50);
    expect(ids).toEqual(["52539413716398", "52539421079198"]);
    expect(calls[0]?.params).toEqual(["11111111-1111-4111-8111-111111111111", 50]);
    expect(calls[0]?.text).toContain("status = 'unknown'");
  });
});
