import { setTimeout as sleep } from "node:timers/promises";

import { eventsV1 } from "@adintel/contracts";

import { AI_INSIGHTS_JOB, type AiInsightsLogger } from "./ai-insights-job";
import { DAILY_EVALUATION_EVENT } from "../../runtime/queue-registry";
import { EVENTS_STREAM } from "../fx";

import type { Queue } from "bullmq";
import type { Redis } from "ioredis";

export const EVALUATION_LISTENER_GROUP = "workers-ai-insights";

// One fixed consumer name: entries left pending by a stopped process are read again by the next one. Two processes
// sharing it at worst add the same job twice, which its job id makes one.
const CONSUMER = "workers";
const BATCH = 50;
const CLOSE_WAIT_MS = 5_000;

type StreamEntry = [id: string, fields: string[] | null];

export interface EvaluationListenerOptions {
  redis: Redis;
  queue: Pick<Queue, "add">;
  logger: AiInsightsLogger;
  stream?: string;
  blockMs?: number;
  retryMs?: number;
}

export interface EvaluationListener {
  close(): Promise<void>;
}

function fieldOf(fields: readonly string[], name: string): string | undefined {
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (fields[index] === name) return fields[index + 1];
  }
  return undefined;
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isDailyEvaluation(payload: unknown): boolean {
  return (
    typeof payload === "object" && payload !== null && "type" in payload && payload.type === DAILY_EVALUATION_EVENT
  );
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// Turns each `evaluation.daily-completed` of the events stream into one ai-insights job for the evaluated day. An entry
// is acknowledged only once its job is stored, and the job id follows the event id, so a redelivery adds nothing.
export function startEvaluationListener(options: EvaluationListenerOptions): EvaluationListener {
  const { queue, logger } = options;
  const stream = options.stream ?? EVENTS_STREAM;
  const blockMs = options.blockMs ?? 5_000;
  const retryMs = options.retryMs ?? 5_000;
  // A blocking read holds its connection, so it cannot share the one the queues use.
  const redis = options.redis.duplicate();
  const stopping = new AbortController();
  const stopped = (): boolean => stopping.signal.aborted;
  redis.on("error", (error) => {
    if (!stopped()) logger.warn(`ai-insights: events connection error: ${error.message}`);
  });

  async function ensureGroup(): Promise<void> {
    try {
      await redis.xgroup("CREATE", stream, EVALUATION_LISTENER_GROUP, "0", "MKSTREAM");
    } catch (error) {
      if (!messageOf(error).startsWith("BUSYGROUP")) throw error;
    }
  }

  async function handle([id, fields]: StreamEntry): Promise<void> {
    // A pending entry that the stream has trimmed since comes back without fields.
    const payload = fields === null ? undefined : parseJson(fieldOf(fields, "payload"));
    if (isDailyEvaluation(payload)) {
      const event = eventsV1.EvaluationDailyCompleted.safeParse(payload);
      if (event.success) {
        await queue.add(
          AI_INSIGHTS_JOB,
          { computed_on: event.data.eval_date },
          { jobId: `evaluation-${event.data.event_id}` },
        );
        logger.info(`ai-insights: queued for the Evaluation of ${event.data.eval_date}`);
      } else {
        logger.warn(`ai-insights: event ${id} does not match the contract, ignored: ${event.error.message}`);
      }
    }
    await redis.xack(stream, EVALUATION_LISTENER_GROUP, id);
  }

  async function read(cursor: string): Promise<StreamEntry[]> {
    const reply = await redis.xreadgroup(
      "GROUP",
      EVALUATION_LISTENER_GROUP,
      CONSUMER,
      "COUNT",
      BATCH,
      "BLOCK",
      blockMs,
      "STREAMS",
      stream,
      cursor,
    );
    return reply?.[0]?.[1] ?? [];
  }

  // Entries already delivered but not acknowledged come first ("0"), then the new ones (">").
  async function consume(): Promise<void> {
    await ensureGroup();
    let cursor = "0";
    while (!stopped()) {
      const entries = await read(cursor);
      if (cursor === "0" && entries.length === 0) cursor = ">";
      for (const entry of entries) {
        if (stopped()) return;
        await handle(entry);
      }
    }
  }

  async function run(): Promise<void> {
    while (!stopped()) {
      try {
        await consume();
      } catch (error) {
        if (stopped()) return;
        logger.warn(`ai-insights: reading ${stream} failed, retrying: ${messageOf(error)}`);
        await sleep(retryMs, undefined, { signal: stopping.signal }).catch(() => undefined);
      }
    }
  }

  const running = run();
  return {
    close: async () => {
      stopping.abort();
      redis.disconnect();
      // Adding a job waits for as long as Redis is away; a shutdown does not. The entry stays pending.
      await Promise.race([running, sleep(CLOSE_WAIT_MS, undefined, { ref: false })]);
    },
  };
}
