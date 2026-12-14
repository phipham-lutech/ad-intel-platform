import { randomUUID } from "node:crypto";

import { eventsV1 } from "@adintel/contracts";

import type { Redis } from "ioredis";

export const FX_EVENT_PUBLISHER = Symbol("FX_EVENT_PUBLISHER");
export const EVENTS_STREAM = "events";

export interface FxOverrideNotice {
  readonly rateDate: string;
  readonly currency: string;
  readonly rate: string;
  readonly replacedProvisional: boolean;
}

export interface FxEventPublisher {
  publishFxUpdated(notice: FxOverrideNotice): Promise<void>;
}

// events.v1 labels the pair the other way round from fx_daily_rates: source is the Original Currency, target is USD,
// and the rate is Original Currency units per 1 USD in both.
export class RedisFxEventPublisher implements FxEventPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async publishFxUpdated(notice: FxOverrideNotice): Promise<void> {
    const event = eventsV1.FxUpdated.parse({
      schema_version: 1,
      type: "fx.updated",
      event_id: randomUUID(),
      occurred_at: this.now().toISOString(),
      rate_date: notice.rateDate,
      source_currency: notice.currency,
      target_currency: "USD",
      rate: notice.rate,
      provider: "override",
      provisional: false,
      replaced_provisional: notice.replacedProvisional,
    });
    await this.redis.xadd(EVENTS_STREAM, "*", "payload", JSON.stringify(event));
  }
}
