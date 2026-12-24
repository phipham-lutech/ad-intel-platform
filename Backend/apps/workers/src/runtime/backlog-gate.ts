import { daysBetween, reportingDateOf } from "../scheduler/reporting-time";

// How far behind data-core may be before a pull of this lane waits. The newer the day, the more backlog it tolerates:
// today still goes while older days are held back, so a flood of old or bulk pulls never delays fresh numbers and never
// spends platform quota on data that data-core cannot take in yet.
export type PullLane = "fresh" | "yesterday" | "recent" | "bulk";

export type BacklogLimits = Readonly<Record<PullLane, number>>;

export const DEFAULT_BACKLOG_LIMITS: BacklogLimits = { fresh: 1500, yesterday: 600, recent: 250, bulk: 100 };

const RETRY_AFTER_MS: Readonly<Record<PullLane, number>> = {
  fresh: 10_000,
  yesterday: 20_000,
  recent: 30_000,
  bulk: 60_000,
};

const BULK_QUEUES: ReadonlySet<string> = new Set(["delivery-stabilize", "backfill", "cohort-maturity"]);

export interface LaneInput {
  queue: string;
  kind: string;
  date: string;
}

export function laneOf(input: LaneInput, nowMs: number): PullLane {
  if (BULK_QUEUES.has(input.queue)) return "bulk";
  // mmp-today reads T-7..T-0 once an hour in the same call as today: holding that call back would hold today too. Its
  // by-country pulls carry far more rows, so they wait behind the cohort.
  if (input.queue === "mmp-today") return input.kind === "cohort" ? "fresh" : "recent";
  const age = daysBetween(input.date, reportingDateOf(nowMs));
  if (input.queue === "delivery-today" && input.kind === "delivery") return "fresh";
  if (input.queue === "delivery-hot" && input.kind === "delivery") {
    if (age <= 0) return "fresh";
    return age === 1 ? "yesterday" : "recent";
  }
  if (input.kind === "delivery_country") return age <= 1 ? "recent" : "bulk";
  return "recent";
}

export type GateVerdict = { ok: true } | { ok: false; retryAfterMs: number; backlog: number };

// How many messages of a stream the consumer group has not finished: not yet read plus read and not acknowledged.
// XLEN is not that number: the stream keeps acknowledged messages, so its length only grows.
export interface GroupBacklog {
  backlog(stream: string, group: string): Promise<number | null>;
}

type FieldMap = Record<string, unknown>;

function fieldsOf(flat: unknown): FieldMap {
  const fields: FieldMap = {};
  if (Array.isArray(flat)) {
    for (let index = 0; index + 1 < flat.length; index += 2) fields[String(flat[index])] = flat[index + 1];
  }
  return fields;
}

export interface BacklogRedis {
  call(command: string, ...args: string[]): Promise<unknown>;
}

export class RedisGroupBacklog implements GroupBacklog {
  // `cap` bounds the fallback count used when Redis cannot tell the lag (after entries were deleted from the stream).
  constructor(
    private readonly redis: BacklogRedis,
    private readonly cap: number,
  ) {}

  async backlog(stream: string, group: string): Promise<number | null> {
    let reply: unknown;
    try {
      reply = await this.redis.call("XINFO", "GROUPS", stream);
    } catch {
      return 0;
    }
    const found = (Array.isArray(reply) ? reply : []).map(fieldsOf).find((fields) => fields.name === group);
    if (found === undefined) return 0;
    const pending = Number(found.pending ?? 0);
    if (typeof found.lag === "number") return found.lag + pending;
    const waiting = await this.redis.call(
      "XRANGE",
      stream,
      `(${String(found["last-delivered-id"])}`,
      "+",
      "COUNT",
      String(this.cap),
    );
    return (Array.isArray(waiting) ? waiting.length : 0) + pending;
  }
}

// Reads the group backlog and holds a pull whose lane limit it exceeds. The backlog is cached for a short while so a
// worker running many jobs at once asks Redis once, and a failed read lets the pull go on rather than stall the
// whole pipeline.
export class BacklogGate {
  private cached: { at: number; depth: number } | null = null;
  private inFlight: Promise<number | null> | null = null;

  constructor(
    private readonly reader: GroupBacklog,
    private readonly stream: string,
    private readonly group: string,
    private readonly limits: BacklogLimits = DEFAULT_BACKLOG_LIMITS,
    private readonly now: () => number = Date.now,
    private readonly cacheMs = 2_000,
  ) {}

  private depth(): Promise<number | null> {
    const at = this.now();
    if (this.cached !== null && at - this.cached.at < this.cacheMs) return Promise.resolve(this.cached.depth);
    this.inFlight ??= this.reader
      .backlog(this.stream, this.group)
      .then((depth) => {
        if (depth !== null) this.cached = { at, depth };
        return depth;
      })
      .catch(() => null)
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  async check(lane: PullLane): Promise<GateVerdict> {
    const depth = await this.depth();
    if (depth === null || depth <= this.limits[lane]) return { ok: true };
    return { ok: false, retryAfterMs: RETRY_AFTER_MS[lane], backlog: depth };
  }
}
