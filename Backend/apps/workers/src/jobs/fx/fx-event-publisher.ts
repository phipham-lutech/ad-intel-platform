import { randomUUID } from "node:crypto";

import { eventsV1 } from "@adintel/contracts";

import type { FxEventPublisher, FxUpdateNotice } from "./types";
import type { Redis } from "ioredis";

export const EVENTS_STREAM = "events";

export class RedisFxEventPublisher implements FxEventPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly stream: string = EVENTS_STREAM,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async publishFxUpdated(notice: FxUpdateNotice): Promise<void> {
    const event = eventsV1.FxUpdated.parse({
      schema_version: 1,
      type: "fx.updated",
      event_id: randomUUID(),
      occurred_at: this.now().toISOString(),
      rate_date: notice.rateDate,
      source_currency: notice.currency,
      target_currency: "USD",
      rate: notice.rate,
      provider: notice.provider,
      provisional: false,
      replaced_provisional: notice.replacedProvisional,
    });
    await this.redis.xadd(this.stream, "*", "payload", JSON.stringify(event));
  }
}
