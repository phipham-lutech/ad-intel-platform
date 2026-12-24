import { OpenErApiClient, VietcombankClient } from "@adintel/platform-clients";

import { runFxDaily, type FxDailyDeps, type FxDailyOutcome } from "./fx-daily";
import { TICK_JOB_NAME } from "../../runtime/queue-registry";

import type { WorkerRuntime } from "../../runtime/worker-runtime";

export { RedisFxEventPublisher, EVENTS_STREAM } from "./fx-event-publisher";
export { FX_FALLBACK_WINDOW_DAYS, REPORTING_TZ, reportingDay, runFxDaily } from "./fx-daily";
export type { FxDailyDeps, FxDailyOutcome, FxStoredRate } from "./fx-daily";
export { PgFxRateStore } from "./pg-fx-store";
export type * from "./types";

export const FX_DAILY_QUEUE = "fx-daily";
export const FX_RETRY_DELAY_MS = 30 * 60_000;

export function liveFxFetchers(): Pick<FxDailyDeps, "vietcombank" | "openErApi"> {
  const vietcombank = new VietcombankClient();
  const openErApi = new OpenErApiClient();
  return {
    vietcombank: (currency, day) => vietcombank.fetchRateToUsd(currency, day),
    openErApi: (currency) => openErApi.fetchRateToUsd(currency),
  };
}

// Handler for the "tick" job of the fx-daily queue: pass it as `tick` to WorkerRuntime.startQueueWorker.
// A run that got no rate for the current day asks for another one through `retryLater` instead of failing the job.
export function createFxDailyTick(deps: FxDailyDeps, retryLater?: () => Promise<void>): () => Promise<FxDailyOutcome> {
  return async () => {
    const outcome = await runFxDaily(deps);
    if (outcome.failed.length > 0 && retryLater !== undefined) {
      const currencies = outcome.failed.map((key) => key.currency).join(", ");
      deps.warn?.(`fx ${outcome.rateDate}: no source gave a rate for ${currencies}, trying again later`);
      await retryLater();
    }
    return outcome;
  };
}

type FxQueueRuntime = Pick<WorkerRuntime, "queue">;

// One run in the background when the workers start, so a start after 00:05 does not wait for the next night. Nothing
// waits for it, and starting without Redis or without the rate sources only costs a warning.
export async function requestFxAtStart(runtime: FxQueueRuntime, warn: (message: string) => void): Promise<void> {
  try {
    await runtime.queue(FX_DAILY_QUEUE).add(TICK_JOB_NAME, {}, { deduplication: { id: "fx-start" } });
  } catch (error) {
    warn(`fx run at start was not queued (${error instanceof Error ? error.message : "unknown"})`);
  }
}

// The dedupe key expires before the delayed run starts, so that run can ask for the next retry.
export async function requestFxRetry(runtime: FxQueueRuntime): Promise<void> {
  await runtime
    .queue(FX_DAILY_QUEUE)
    .add(
      TICK_JOB_NAME,
      {},
      { delay: FX_RETRY_DELAY_MS, deduplication: { id: "fx-retry", ttl: FX_RETRY_DELAY_MS - 60_000 } },
    );
}
