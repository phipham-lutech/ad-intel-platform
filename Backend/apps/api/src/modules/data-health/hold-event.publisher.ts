import { randomUUID } from "node:crypto";

import { eventsV1 } from "@adintel/contracts";

import type { HoldRecord } from "./data-health.repository";
import type { Redis } from "ioredis";

export const HOLD_EVENT_PUBLISHER = Symbol("HOLD_EVENT_PUBLISHER");
export const EVENTS_STREAM = "events";

export interface HoldEventPublisher {
  publishAnomalyReleased(hold: HoldRecord, releasedBy: string): Promise<void>;
}

// anomaly.released goes to the same `events` stream as fx.updated: data-core writes the held batch from its Raw Payload
// and clears the Cost Export cache of the Reporting Date.
export class RedisHoldEventPublisher implements HoldEventPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async publishAnomalyReleased(hold: HoldRecord, releasedBy: string): Promise<void> {
    const event = eventsV1.AnomalyReleased.parse({
      schema_version: 1,
      type: "anomaly.released",
      event_id: randomUUID(),
      occurred_at: this.now().toISOString(),
      hold_id: hold.id,
      platform_code: hold.platform,
      ad_account_id: hold.adAccountId,
      reporting_date: hold.reportingDate,
      reporting_hour: hold.reportingHour,
      kind: hold.kind,
      rule: hold.rule,
      released_by: releasedBy,
    });
    await this.redis.xadd(EVENTS_STREAM, "*", "payload", JSON.stringify(event));
  }
}
