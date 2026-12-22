import { BacklogGate, DEFAULT_BACKLOG_LIMITS, laneOf } from "./backlog-gate";

// 2026-12-22 17:00 in Asia/Ho_Chi_Minh.
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);

describe("laneOf", () => {
  it("puts today on the fresh lane, yesterday on its own and the rest of the hot window on recent", () => {
    const hot = (date: string) => laneOf({ queue: "delivery-hot", kind: "delivery", date }, NOW);
    expect(hot("2026-12-22")).toBe("fresh");
    expect(hot("2026-12-21")).toBe("yesterday");
    expect(hot("2026-12-20")).toBe("recent");
    expect(hot("2026-12-15")).toBe("recent");
  });

  it("treats stabilization, backfill and cohort pulls as bulk whatever their date", () => {
    for (const queue of ["delivery-stabilize", "backfill", "cohort-maturity"]) {
      expect(laneOf({ queue, kind: "delivery", date: "2026-12-22" }, NOW)).toBe("bulk");
    }
  });

  it("holds by-country aggregates and structure behind today's delivery", () => {
    expect(laneOf({ queue: "delivery-hot", kind: "delivery_country", date: "2026-12-22" }, NOW)).toBe("recent");
    expect(laneOf({ queue: "delivery-hot", kind: "delivery_country", date: "2026-12-18" }, NOW)).toBe("bulk");
    expect(laneOf({ queue: "structure-sync", kind: "structure", date: "2026-12-22" }, NOW)).toBe("recent");
  });

  it("reads the date in Asia/Ho_Chi_Minh, not in UTC", () => {
    const lateUtc = Date.UTC(2026, 11, 22, 20, 0, 0);
    expect(laneOf({ queue: "delivery-hot", kind: "delivery", date: "2026-12-22" }, lateUtc)).toBe("yesterday");
  });
});

describe("BacklogGate", () => {
  function gateWith(depth: number | Error, now: () => number = () => 0) {
    const calls: string[] = [];
    const redis = {
      xlen: (key: string) => {
        calls.push(key);
        return depth instanceof Error ? Promise.reject(depth) : Promise.resolve(depth);
      },
    };
    return { gate: new BacklogGate(redis, "ingest.raw", DEFAULT_BACKLOG_LIMITS, now), calls };
  }

  it("lets every lane through while data-core keeps up", async () => {
    const { gate } = gateWith(50);
    for (const lane of ["fresh", "yesterday", "recent", "bulk"] as const) {
      expect(await gate.check(lane)).toEqual({ ok: true });
    }
  });

  it("holds the older lanes first as the backlog grows and keeps today going longest", async () => {
    const { gate } = gateWith(300);
    expect((await gate.check("bulk")).ok).toBe(false);
    expect((await gate.check("recent")).ok).toBe(false);
    expect((await gate.check("yesterday")).ok).toBe(true);
    expect((await gate.check("fresh")).ok).toBe(true);
    const { gate: deep } = gateWith(DEFAULT_BACKLOG_LIMITS.fresh + 1);
    expect(await deep.check("fresh")).toMatchObject({ ok: false, backlog: DEFAULT_BACKLOG_LIMITS.fresh + 1 });
  });

  it("asks a held pull to come back later, the older lane after the longer wait", async () => {
    const { gate } = gateWith(10_000);
    const fresh = await gate.check("fresh");
    const bulk = await gate.check("bulk");
    expect(fresh.ok || bulk.ok).toBe(false);
    if (!fresh.ok && !bulk.ok) expect(bulk.retryAfterMs).toBeGreaterThan(fresh.retryAfterMs);
  });

  it("reads the stream depth once for a burst of jobs", async () => {
    const { gate, calls } = gateWith(10);
    await Promise.all([gate.check("fresh"), gate.check("bulk"), gate.check("recent")]);
    expect(calls).toHaveLength(1);
  });

  it("lets the pull go on when the depth cannot be read", async () => {
    const { gate } = gateWith(new Error("redis down"));
    expect(await gate.check("bulk")).toEqual({ ok: true });
  });
});
