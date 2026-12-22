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
  const age = daysBetween(input.date, reportingDateOf(nowMs));
  if (input.queue === "delivery-hot" && input.kind === "delivery") {
    if (age <= 0) return "fresh";
    return age === 1 ? "yesterday" : "recent";
  }
  if (input.kind === "delivery_country") return age <= 1 ? "recent" : "bulk";
  return "recent";
}

export type GateVerdict = { ok: true } | { ok: false; retryAfterMs: number; backlog: number };

export interface StreamDepth {
  xlen(key: string): Promise<number>;
}

// Reads how many messages wait in the ingest stream (acknowledged ones are removed). The depth is cached for a short
// while so a worker running many jobs at once asks Redis once, and a failed read lets the pull go on rather than stall
// the whole pipeline.
export class BacklogGate {
  private cached: { at: number; depth: number } | null = null;
  private inFlight: Promise<number | null> | null = null;

  constructor(
    private readonly redis: StreamDepth,
    private readonly stream: string,
    private readonly limits: BacklogLimits = DEFAULT_BACKLOG_LIMITS,
    private readonly now: () => number = Date.now,
    private readonly cacheMs = 2_000,
  ) {}

  private depth(): Promise<number | null> {
    const at = this.now();
    if (this.cached !== null && at - this.cached.at < this.cacheMs) return Promise.resolve(this.cached.depth);
    this.inFlight ??= this.redis
      .xlen(this.stream)
      .then((depth) => {
        this.cached = { at, depth };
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
