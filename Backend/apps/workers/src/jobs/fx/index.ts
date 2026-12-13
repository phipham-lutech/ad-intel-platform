import { OpenErApiClient, VietcombankClient } from "@adintel/platform-clients";

import { runFxDaily, type FxDailyDeps, type FxDailyOutcome } from "./fx-daily";

export { RedisFxEventPublisher, EVENTS_STREAM } from "./fx-event-publisher";
export { FX_FALLBACK_WINDOW_DAYS, REPORTING_TZ, reportingDay, runFxDaily } from "./fx-daily";
export type { FxDailyDeps, FxDailyOutcome, FxStoredRate } from "./fx-daily";
export { PgFxRateStore } from "./pg-fx-store";
export type * from "./types";

export const FX_DAILY_QUEUE = "fx-daily";

export function liveFxFetchers(): Pick<FxDailyDeps, "vietcombank" | "openErApi"> {
  const vietcombank = new VietcombankClient();
  const openErApi = new OpenErApiClient();
  return {
    vietcombank: (currency, day) => vietcombank.fetchRateToUsd(currency, day),
    openErApi: (currency) => openErApi.fetchRateToUsd(currency),
  };
}

// Handler for the "tick" job of the fx-daily queue: pass it as `tick` to WorkerRuntime.startQueueWorker.
export function createFxDailyTick(deps: FxDailyDeps): () => Promise<FxDailyOutcome> {
  return () => runFxDaily(deps);
}
