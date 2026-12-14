import { randomBytes } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";

import { createTiktokPuller } from "./factory";
import { fakeTiktok, fixture, paged, tiktokError, type FakeRoute } from "./testing/fake-tiktok";
import { IngestPipeline } from "../../runtime/ingest-pipeline";
import { RawStore } from "../../runtime/raw-store";
import { MemoryDigestIndex, MemoryObjectStore } from "../../runtime/testing/memory-stores";

import type { SqlClient, SqlRow } from "./pg-store";
import type { PullContext, PullJobData } from "../../runtime/pull-processor";
import type { Job } from "bullmq";

const ADVERTISER = "9900000111001";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-13T05:30:00Z");
const key = randomBytes(32).toString("base64");

interface Database {
  sql: SqlClient;
  texts: string[];
  credentialStatus: () => string;
}

// A tiny stand in for Postgres: it answers the account lookup from one row and applies the credential update, so a
// second job sees what the first one persisted.
function database(secretEnc: string): Database {
  const texts: string[] = [];
  let status = "active";
  const sql: SqlClient = {
    query: (text, values) => {
      texts.push(text);
      if (text.trimStart().startsWith("UPDATE credentials") && values?.[0] === CREDENTIAL && status === "active") {
        status = "error";
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      const rows: SqlRow[] = text.trimStart().startsWith("SELECT")
        ? [
            {
              ad_account_id: "22222222-2222-4222-8222-222222222222",
              timezone: "Asia/Ho_Chi_Minh",
              is_tracked: true,
              credential_id: CREDENTIAL,
              credential_status: status,
              secret_enc: secretEnc,
            },
          ]
        : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  return { sql, texts, credentialStatus: () => status };
}

function context(): PullContext {
  const pipeline = new IngestPipeline(
    new RawStore(new MemoryObjectStore(), new MemoryDigestIndex()),
    { publish: () => Promise.resolve("1-0") },
    () => NOW,
  );
  return {
    job: { queueName: "delivery-stabilize", id: "job-1" } as unknown as Job,
    signal: new AbortController().signal,
    takeToken: () => Promise.resolve(),
    ingest: (input) => pipeline.ingest(input),
  };
}

const JOB: PullJobData = { platform: "tiktok", accountId: ADVERTISER, date: "2026-12-12", kind: "delivery" };

describe("createTiktokPuller", () => {
  it("decrypts the stored token with the encryption key, pulls with it and writes pending watermarks", async () => {
    const db = database(new SecretCipher(key).encrypt(JSON.stringify({ access_token: "long_lived_token" })));
    const { fetch, calls } = fakeTiktok({
      "report/integrated/get/": paged([
        fixture("report-page-1.json"),
        fixture("report-page-2.json"),
        fixture("report-page-3.json"),
      ]),
    });
    const handler = createTiktokPuller({ sql: db.sql, encryptionKey: key, fetch, clock: () => NOW });

    const result = await handler(JOB, context());

    expect(result).toMatchObject({ status: "ingested", kind: "delivery" });
    expect(calls[0]?.token).toBe("long_lived_token");
    expect(db.texts.some((text) => text.includes("INSERT INTO ingestion_watermarks"))).toBe(true);
  });

  it("persists a rejected token as a credential error so the next job of the account does not run", async () => {
    const db = database(new SecretCipher(key).encrypt("revoked_token"));
    const rejected: FakeRoute = () => tiktokError(40105, "Access token is incorrect or has been revoked.");
    const { fetch, calls } = fakeTiktok({ "report/integrated/get/": rejected });
    const handler = createTiktokPuller({ sql: db.sql, encryptionKey: key, fetch, clock: () => NOW });

    expect(await handler(JOB, context())).toEqual({ status: "stopped", reason: "credential-rejected" });
    expect(db.credentialStatus()).toBe("error");
    const fetched = calls.length;

    expect(await handler(JOB, context())).toEqual({ status: "skipped", reason: "credential-inactive" });
    expect(calls).toHaveLength(fetched);
  });

  it("flags the credential and sends nothing when the secret was encrypted with another key", async () => {
    const db = database(new SecretCipher(randomBytes(32).toString("base64")).encrypt("token"));
    const { fetch, calls } = fakeTiktok({});
    const handler = createTiktokPuller({ sql: db.sql, encryptionKey: key, fetch, clock: () => NOW });

    expect(await handler(JOB, context())).toEqual({ status: "skipped", reason: "credential-inactive" });
    expect(db.credentialStatus()).toBe("error");
    expect(calls).toHaveLength(0);
  });
});
