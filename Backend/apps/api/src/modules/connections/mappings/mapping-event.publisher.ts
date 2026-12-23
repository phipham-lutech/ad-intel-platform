import { randomUUID } from "node:crypto";

import { eventsV1 } from "@adintel/contracts";

import type { MappingSource } from "./mapping.repository";
import type { Redis } from "ioredis";

export const MAPPING_EVENT_PUBLISHER = Symbol("MAPPING_EVENT_PUBLISHER");
export const EVENTS_STREAM = "events";
// The workers read and clear this set on every mmp-today tick (workers/src/pullers/adjust/redis-token-signal.ts).
export const ADJUST_TOKENS_PENDING_KEY = "adjust:tokens-pending";

export interface MappingChangeNotice {
  readonly campaignId: string;
  readonly previousAppId: string | null;
  readonly appId: string | null;
  readonly source: MappingSource;
}

export interface MappingEventPublisher {
  publishMappingChanged(notice: MappingChangeNotice): Promise<void>;
  publishAdjustTokenSet(appId: string): Promise<void>;
}

// mapping.changed goes to the same `events` stream as fx.updated; data-core recomputes the rollups of both Apps.
export class RedisMappingEventPublisher implements MappingEventPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async publishMappingChanged(notice: MappingChangeNotice): Promise<void> {
    const event = eventsV1.MappingChanged.parse({
      schema_version: 1,
      type: "mapping.changed",
      event_id: randomUUID(),
      occurred_at: this.now().toISOString(),
      campaign_id: notice.campaignId,
      previous_app_id: notice.previousAppId,
      app_id: notice.appId,
      app_mapping_source: notice.source,
    });
    await this.redis.xadd(EVENTS_STREAM, "*", "payload", JSON.stringify(event));
  }

  // An admin typed an Adjust app token: tells the workers to pull that App's older cohorts now, not at 02:00.
  async publishAdjustTokenSet(appId: string): Promise<void> {
    await this.redis.sadd(ADJUST_TOKENS_PENDING_KEY, appId);
  }
}
