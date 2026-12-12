import { IngestRaw } from "./contract";

import type { Redis } from "ioredis";

export const INGEST_RAW_STREAM = "ingest.raw";

export class IngestPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly stream: string = INGEST_RAW_STREAM,
  ) {}

  async publish(message: IngestRaw): Promise<string> {
    const valid = IngestRaw.parse(message);
    const id = await this.redis.xadd(this.stream, "*", "payload", JSON.stringify(valid));
    if (id === null) {
      throw new Error(`XADD to ${this.stream} returned no entry id`);
    }
    return id;
  }
}
