import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import type { RuntimeEnv } from "./env";

export interface ObjectMeta {
  contentType: string;
  sha256: string;
}

export interface ObjectStore {
  put(key: string, body: Uint8Array, meta: ObjectMeta): Promise<void>;
}

export type R2Config = Pick<
  RuntimeEnv,
  "R2_ENDPOINT" | "R2_REGION" | "R2_ACCESS_KEY_ID" | "R2_SECRET_ACCESS_KEY" | "R2_BUCKET_RAW"
>;

export class R2ObjectStore implements ObjectStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2Config, client?: S3Client) {
    this.bucket = config.R2_BUCKET_RAW;
    this.client =
      client ??
      new S3Client({
        endpoint: config.R2_ENDPOINT,
        region: config.R2_REGION,
        forcePathStyle: true,
        credentials: { accessKeyId: config.R2_ACCESS_KEY_ID, secretAccessKey: config.R2_SECRET_ACCESS_KEY },
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
  }

  async put(key: string, body: Uint8Array, meta: ObjectMeta): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: meta.contentType,
        Metadata: { sha256: meta.sha256 },
      }),
    );
  }

  close(): void {
    this.client.destroy();
  }
}
