import { randomBytes } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";

import { createGooglePuller } from "./factory";
import {
  CUSTOMER,
  SECRET_PLAIN,
  fakeGoogle,
  page,
  pullData,
  pullHarness,
  readSearchFixture,
  DEFAULT_NOW,
} from "./testing/fake-google";
import { IngestRaw } from "../../runtime/contract";

import type { SqlClient } from "./pg-store";

const key = randomBytes(32).toString("base64");

function sqlFor(secretEnc: string): { sql: SqlClient; texts: string[] } {
  const texts: string[] = [];
  const account = {
    ad_account_id: "22222222-2222-4222-8222-222222222222",
    external_id: CUSTOMER,
    currency: "USD",
    timezone: "Asia/Ho_Chi_Minh",
    is_tracked: true,
    credential_id: "11111111-1111-4111-8111-111111111111",
    credential_status: "active",
    secret_enc: secretEnc,
    meta: { login_customer_id: "7837843880" },
  };
  const sql: SqlClient = {
    query: (text) => {
      texts.push(text);
      const rows = text.includes("FROM ad_accounts") ? [account] : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  return { sql, texts };
}

describe("createGooglePuller", () => {
  it("decrypts the stored secret with the credential encryption key and pulls with it", async () => {
    const fixture = readSearchFixture();
    const { sql, texts } = sqlFor(new SecretCipher(key).encrypt(SECRET_PLAIN));
    const google = fakeGoogle({ ads: () => page(fixture.results) });
    const handler = createGooglePuller({
      sql,
      encryptionKey: key,
      fetch: google.fetch,
      now: () => Date.parse(DEFAULT_NOW),
    });
    const harness = pullHarness();

    const result = await handler(pullData(), harness.context());

    expect(result).toMatchObject({ status: "published", rows: 5 });
    expect(IngestRaw.parse(harness.published[0]).source).toBe("google");
    expect(texts.some((text) => text.includes("INSERT INTO ingestion_watermarks"))).toBe(true);
    expect(google.adsCalls[0]?.headers).toMatchObject({ "login-customer-id": "7837843880" });
  });

  it("marks the credential as error when it was encrypted with another key", async () => {
    const { sql, texts } = sqlFor(new SecretCipher(randomBytes(32).toString("base64")).encrypt(SECRET_PLAIN));
    const google = fakeGoogle({ ads: () => page([]) });
    const handler = createGooglePuller({ sql, encryptionKey: key, fetch: google.fetch });

    await expect(handler(pullData(), pullHarness().context())).rejects.toMatchObject({ code: "SECRET_UNREADABLE" });
    expect(texts.some((text) => text.includes("UPDATE credentials"))).toBe(true);
    expect(google.fetch).not.toHaveBeenCalled();
  });
});
