import { zstdDecompressSync } from "node:zlib";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { R2ObjectStore, type R2Config } from "./object-store";
import { encodeRawPayload, rawObjectKey } from "./raw-store";

const r2Env = {
  endpoint: process.env.R2_ENDPOINT,
  accessKey: process.env.R2_ACCESS_KEY_ID,
  secretKey: process.env.R2_SECRET_ACCESS_KEY,
  bucket: process.env.R2_BUCKET_RAW,
};

const config: R2Config = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_REGION: "auto",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

describe("R2ObjectStore", () => {
  it("puts the body into the configured raw bucket with its digest as metadata", async () => {
    const sent: unknown[] = [];
    const client = {
      send: (command: unknown) => {
        sent.push(command);
        return Promise.resolve({});
      },
      destroy: () => undefined,
    } as unknown as S3Client;
    const store = new R2ObjectStore(config, client);
    await store.put("raw/meta/2026-12-12/act_1_abc.json.zst", Uint8Array.from([1, 2, 3]), {
      contentType: "application/zstd",
      sha256: "abc",
    });
    expect(sent).toHaveLength(1);
    const command = sent[0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: "raw-bucket",
      Key: "raw/meta/2026-12-12/act_1_abc.json.zst",
      ContentType: "application/zstd",
      Metadata: { sha256: "abc" },
    });
  });

  it("builds its own client from the R2 settings it is given", () => {
    const store = new R2ObjectStore(config);
    store.close();
  });
});

const describeR2 = r2Env.endpoint && r2Env.accessKey && r2Env.secretKey && r2Env.bucket ? describe : describe.skip;

describeR2("R2ObjectStore against the R2 emulator", () => {
  it("stores a zstd payload that can be read back and decompressed", async () => {
    const live: R2Config = {
      R2_ENDPOINT: r2Env.endpoint ?? "",
      R2_REGION: process.env.R2_REGION ?? "us-east-1",
      R2_ACCESS_KEY_ID: r2Env.accessKey ?? "",
      R2_SECRET_ACCESS_KEY: r2Env.secretKey ?? "",
      R2_BUCKET_RAW: r2Env.bucket ?? "",
    };
    const store = new R2ObjectStore(live);
    const payload = JSON.stringify({ rows: [1, 2, 3], at: Date.now() });
    const { body, sha256 } = encodeRawPayload(payload);
    const key = rawObjectKey(
      { source: "meta", accountId: "act_integration", reportingDate: "2026-12-12", kind: "delivery" },
      sha256,
    );
    await store.put(key, body, { contentType: "application/zstd", sha256 });
    const reader = new S3Client({
      endpoint: live.R2_ENDPOINT,
      region: live.R2_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: live.R2_ACCESS_KEY_ID, secretAccessKey: live.R2_SECRET_ACCESS_KEY },
    });
    const response = await reader.send(new GetObjectCommand({ Bucket: live.R2_BUCKET_RAW, Key: key }));
    const bytes = await response.Body?.transformToByteArray();
    expect(zstdDecompressSync(bytes ?? new Uint8Array()).toString("utf8")).toBe(payload);
    expect(response.Metadata?.sha256).toBe(sha256);
    reader.destroy();
    store.close();
  });
});
