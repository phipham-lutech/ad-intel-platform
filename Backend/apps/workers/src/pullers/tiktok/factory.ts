import { SecretCipher, type FetchLike } from "@adintel/platform-clients";

import { PgTiktokStore, type SqlClient } from "./pg-store";
import { createTiktokPullHandler, type TiktokPullResult } from "./puller";

import type { PullHandler } from "../../runtime/pull-processor";

export interface TiktokPullerOptions {
  sql: SqlClient;
  encryptionKey: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  clock?: () => Date;
  maxRowsPerPayload?: number;
  warn?: (message: string) => void;
}

// The handler to register under the `tiktok` platform of the delivery, structure and backfill queues. The stored token
// is decrypted with the same CREDENTIAL_ENCRYPTION_KEY the API encrypts it with.
export function createTiktokPuller(options: TiktokPullerOptions): PullHandler<TiktokPullResult> {
  const store = new PgTiktokStore(options.sql, new SecretCipher(options.encryptionKey));
  return createTiktokPullHandler({
    accounts: store,
    credentials: store,
    watermarks: store,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.maxRowsPerPayload === undefined ? {} : { maxRowsPerPayload: options.maxRowsPerPayload }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
}
