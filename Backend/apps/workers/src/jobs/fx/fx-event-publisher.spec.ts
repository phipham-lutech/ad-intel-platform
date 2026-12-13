import { eventsV1 } from "@adintel/contracts";

import { EVENTS_STREAM, RedisFxEventPublisher } from "./fx-event-publisher";
import { connectTestRedis, describeRedis, uniqueName } from "../../runtime/testing/redis-test-kit";

describeRedis("RedisFxEventPublisher", () => {
  it("appends a valid fx.updated event to the events stream", async () => {
    const redis = connectTestRedis();
    const stream = uniqueName("events");
    try {
      const publisher = new RedisFxEventPublisher(redis, stream, () => new Date("2026-12-13T17:05:00Z"));
      await publisher.publishFxUpdated({
        rateDate: "2026-12-14",
        currency: "VND",
        rate: "26170.00000000",
        provider: "vietcombank",
        replacedProvisional: true,
      });
      const entries = await redis.xrange(stream, "-", "+");
      expect(entries).toHaveLength(1);
      const payload = JSON.parse(entries[0]?.[1][1] ?? "null") as unknown;
      const event = eventsV1.FxUpdated.parse(payload);
      expect(event).toMatchObject({
        type: "fx.updated",
        rate_date: "2026-12-14",
        source_currency: "VND",
        target_currency: "USD",
        rate: "26170.00000000",
        provider: "vietcombank",
        provisional: false,
        replaced_provisional: true,
        occurred_at: "2026-12-13T17:05:00.000Z",
      });
      expect(eventsV1.Event.safeParse(payload).success).toBe(true);
      expect(EVENTS_STREAM).toBe("events");
    } finally {
      await redis.del(stream);
      redis.disconnect();
    }
  });
});
