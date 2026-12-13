import { createHash, type BinaryLike } from "node:crypto";

import { eventsV1 } from "@adintel/contracts";

import type { CohortBatchEvents, CohortBatchNotice, CohortBatchPublishStatus } from "./ports";
import type { Redis } from "ioredis";

export const EVENTS_STREAM = "events";
export const COHORT_BATCH_GUARD_PREFIX = "events:emitted:cohort.batch.completed";

const DEFAULT_GUARD_TTL_SECONDS = 7 * 24 * 60 * 60;

// SET NX and XADD in one step: the entry is written only by the call that created the guard key, so the event is added
// once per batch and day even when the completion job runs again or on two workers.
const EMIT_ONCE_SCRIPT = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'EX', tonumber(ARGV[2])) then
  return redis.call('XADD', KEYS[2], '*', 'payload', ARGV[3])
end
return false
`;

export interface RedisCohortBatchEventsOptions {
  guardPrefix?: string;
  guardTtlSeconds?: number;
}

// Same input, same id: a consumer that sees the id twice can tell it is the one event of that day.
function uuidOf(seed: BinaryLike): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const text = hex.join("");
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

export class RedisCohortBatchEvents implements CohortBatchEvents {
  private readonly guardPrefix: string;
  private readonly guardTtlSeconds: number;

  constructor(
    private readonly redis: Redis,
    private readonly stream: string = EVENTS_STREAM,
    private readonly now: () => Date = () => new Date(),
    options: RedisCohortBatchEventsOptions = {},
  ) {
    this.guardPrefix = options.guardPrefix ?? COHORT_BATCH_GUARD_PREFIX;
    this.guardTtlSeconds = options.guardTtlSeconds ?? DEFAULT_GUARD_TTL_SECONDS;
  }

  async publishCompleted(notice: CohortBatchNotice): Promise<CohortBatchPublishStatus> {
    const identity = `${notice.batch}:${notice.batchDate}`;
    const event = eventsV1.CohortBatchCompleted.parse({
      schema_version: 1,
      type: "cohort.batch.completed",
      event_id: uuidOf(`cohort.batch.completed:${identity}`),
      occurred_at: this.now().toISOString(),
      batch: notice.batch,
      install_dates: { from: notice.installDates.from, to: notice.installDates.to },
      app_ids: notice.appIds,
    });
    const added = await this.redis.eval(
      EMIT_ONCE_SCRIPT,
      2,
      `${this.guardPrefix}:${identity}`,
      this.stream,
      event.event_id,
      this.guardTtlSeconds,
      JSON.stringify(event),
    );
    return added === null ? "duplicate" : "published";
  }
}
