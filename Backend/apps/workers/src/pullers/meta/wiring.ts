import { GraphApiClient, type ClientLogger, type FetchLike, type MetaGraphConfig } from "@adintel/platform-clients";

import { createMetaPullHandler, type MetaPullOutcome } from "./handler";
import {
  SqlAccountDirectory,
  SqlCredentialSource,
  SqlFxLookup,
  SqlUnlistedCampaigns,
  SqlWatermarkStore,
} from "./sql-ports";

import type { SqlExecutor } from "./ports";
import type { PullHandler } from "../../runtime/pull-processor";

export interface MetaPullWiring {
  sql: SqlExecutor;
  decrypt: (stored: string) => string;
  config?: MetaGraphConfig;
  fetchImpl?: FetchLike;
  logger?: ClientLogger;
  now?: () => Date;
}

// The handler for the "meta" key of a queue worker, wired to Postgres and the Graph API client of platform-clients:
// `runtime.startQueueWorker("delivery-hot", { pull: { meta: buildMetaPullHandler(...) } })`. The scheduler (ING-007)
// enqueues the jobs; nothing here starts a worker by itself.
export function buildMetaPullHandler(wiring: MetaPullWiring): PullHandler<MetaPullOutcome> {
  const graph = new GraphApiClient({
    ...(wiring.config === undefined ? {} : { config: wiring.config }),
    ...(wiring.fetchImpl === undefined ? {} : { fetch: wiring.fetchImpl }),
    ...(wiring.logger === undefined ? {} : { logger: wiring.logger }),
  });
  return createMetaPullHandler({
    graph,
    accounts: new SqlAccountDirectory(wiring.sql),
    credentials: new SqlCredentialSource(wiring.sql, wiring.decrypt),
    watermarks: new SqlWatermarkStore(wiring.sql),
    fx: new SqlFxLookup(wiring.sql),
    unlisted: new SqlUnlistedCampaigns(wiring.sql),
    ...(wiring.now === undefined ? {} : { now: wiring.now }),
    ...(wiring.logger === undefined ? {} : { logger: wiring.logger }),
  });
}
