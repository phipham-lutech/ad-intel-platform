import { SecretCipher, type ClientLogger, type FetchLike } from "@adintel/platform-clients";

import { PgGoogleStore, type SqlClient } from "./pg-store";
import { createGooglePullHandler } from "./puller";

import type { GooglePullResult } from "./types";
import type { PullHandler } from "../../runtime";

export interface GooglePullerOptions {
  sql: SqlClient;
  encryptionKey: string;
  fetch?: FetchLike;
  logger?: ClientLogger;
  now?: () => number;
  hourlyRetentionDays?: number;
  maxPayloadBytes?: number;
}

// The handler to register under the `google` platform of the delivery, structure and backfill queues. The credential
// secret is decrypted with the same CREDENTIAL_ENCRYPTION_KEY the API encrypts it with.
export function createGooglePuller(options: GooglePullerOptions): PullHandler<GooglePullResult> {
  const store = new PgGoogleStore(options.sql);
  return createGooglePullHandler({
    accounts: store,
    watermarks: store,
    secrets: new SecretCipher(options.encryptionKey),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.hourlyRetentionDays === undefined ? {} : { hourlyRetentionDays: options.hourlyRetentionDays }),
    ...(options.maxPayloadBytes === undefined ? {} : { maxPayloadBytes: options.maxPayloadBytes }),
  });
}
