import { FxSourceError, type FxQuote } from "@adintel/platform-clients";

import { reportingDay, runFxDaily, shiftDay, type FxDailyDeps } from "./fx-daily";
import { createFxDailyTick, FX_DAILY_QUEUE, FX_RETRY_DELAY_MS, requestFxAtStart, requestFxRetry } from "./index";
import { MemoryFxStore, RecordingFxEvents } from "./testing/memory-fx-store";

import type { FxQuoteFetcher } from "./types";

// 2026-12-14 00:05 at UTC+7, which is still 2026-12-13 in UTC
const RUN_AT = new Date("2026-12-13T17:05:00Z");
const TODAY = "2026-12-14";

function quote(source: FxQuote["source"], currency: string, unitsPerUsd: string): FxQuote {
  return {
    source,
    basis: source === "vietcombank" ? "sell" : "mid",
    currency,
    units_per_usd: unitsPerUsd,
    rate_to_usd: "0",
    as_of: null,
  };
}

function table(rates: Record<string, string>, source: FxQuote["source"]): FxQuoteFetcher {
  return (currency) => {
    const rate = rates[currency];
    if (rate === undefined) return Promise.reject(new FxSourceError("FX_CURRENCY_NOT_LISTED"));
    return Promise.resolve(quote(source, currency, rate));
  };
}

const failing: FxQuoteFetcher = () => Promise.reject(new FxSourceError("FX_SOURCE_UNAVAILABLE", "HTTP 503"));
const invalid: FxQuoteFetcher = () => Promise.reject(new FxSourceError("FX_SOURCE_INVALID"));

function setup(overrides: Partial<FxDailyDeps> = {}, currencies: string[] = ["VND"]) {
  const store = new MemoryFxStore();
  store.currencies.push(...currencies);
  const events = new RecordingFxEvents();
  const deps: FxDailyDeps = {
    store,
    events,
    vietcombank: table({ VND: "26170.00", USD: "1" }, "vietcombank"),
    openErApi: table({ VND: "26100.5", IDR: "16000" }, "open_er_api"),
    clock: () => RUN_AT,
    ...overrides,
  };
  return { store, events, deps };
}

describe("reporting day", () => {
  it("is the UTC+7 calendar day", () => {
    expect(reportingDay(RUN_AT)).toBe(TODAY);
    expect(shiftDay(TODAY, -7)).toBe("2026-12-07");
  });
});

describe("fx-daily job", () => {
  it("stores the Vietcombank rate with is_override false semantics and announces it", async () => {
    const { store, events, deps } = setup();
    const outcome = await runFxDaily(deps);
    expect(outcome.rateDate).toBe(TODAY);
    expect(store.rates.get(`${TODAY}|VND|false`)).toEqual({
      rate: "26170.00",
      provider: "vietcombank",
      isOverride: false,
    });
    expect(events.notices).toEqual([
      { rateDate: TODAY, currency: "VND", rate: "26170.00", provider: "vietcombank", replacedProvisional: false },
    ]);
  });

  it("falls back to open.er-api when Vietcombank fails and records that provider", async () => {
    const { store, events, deps } = setup({ vietcombank: failing });
    await runFxDaily(deps);
    expect(store.rates.get(`${TODAY}|VND|false`)?.provider).toBe("open_er_api");
    expect(store.rates.get(`${TODAY}|VND|false`)?.rate).toBe("26100.5");
    expect(events.notices[0]?.provider).toBe("open_er_api");
  });

  it("falls back for a currency Vietcombank does not list and for malformed Vietcombank data", async () => {
    const listed = setup({}, ["VND", "IDR"]);
    await runFxDaily(listed.deps);
    expect(listed.store.rates.get(`${TODAY}|VND|false`)?.provider).toBe("vietcombank");
    expect(listed.store.rates.get(`${TODAY}|IDR|false`)?.provider).toBe("open_er_api");
    const malformed = setup({ vietcombank: invalid });
    await runFxDaily(malformed.deps);
    expect(malformed.store.rates.get(`${TODAY}|VND|false`)?.provider).toBe("open_er_api");
  });

  it("writes nothing and raises one fx_provisional alert when both sources fail", async () => {
    const { store, events, deps } = setup({ vietcombank: failing, openErApi: failing });
    const first = await runFxDaily(deps);
    const second = await runFxDaily(deps);
    expect(store.rates.size).toBe(0);
    expect(events.notices).toEqual([]);
    expect(first.provisional).toEqual([{ rateDate: TODAY, currency: "VND" }]);
    expect(second.provisional).toEqual([]);
    expect([...store.alerts.values()]).toEqual([{ status: "open", key: { rateDate: TODAY, currency: "VND" } }]);
  });

  it("covers every tracked currency except USD", async () => {
    const { store, deps } = setup({}, ["USD", "VND", "IDR"]);
    await runFxDaily(deps);
    expect([...store.rates.keys()].sort()).toEqual([`${TODAY}|IDR|false`, `${TODAY}|VND|false`]);
  });

  it("never replaces an admin override and does not announce a provider row beside it", async () => {
    const { store, events, deps } = setup();
    store.setOverride({ rateDate: TODAY, currency: "VND" }, "25500");
    const outcome = await runFxDaily(deps);
    expect(store.rates.get(`${TODAY}|VND|true`)).toEqual({ rate: "25500", provider: "admin", isOverride: true });
    expect(store.rates.get(`${TODAY}|VND|false`)?.provider).toBe("vietcombank");
    expect(outcome.stored[0]?.published).toBe(false);
    expect(events.notices).toEqual([]);
  });

  it("does not raise an alert for a day an override already covers", async () => {
    const { store, deps } = setup({ vietcombank: failing, openErApi: failing });
    store.setOverride({ rateDate: TODAY, currency: "VND" }, "25500");
    await runFxDaily(deps);
    expect(store.alerts.size).toBe(0);
  });

  it("is idempotent: a second run keeps the first rate and announces nothing new", async () => {
    const { events, deps } = setup();
    await runFxDaily(deps);
    const again = await runFxDaily({ ...deps, vietcombank: table({ VND: "27000" }, "vietcombank") });
    expect(again.skipped).toEqual([{ rateDate: TODAY, currency: "VND" }]);
    expect(events.notices).toHaveLength(1);
  });

  it("replaces provisional with the official rate of an earlier day and marks the event", async () => {
    const day = "2026-12-12";
    const { store, events, deps } = setup();
    await store.raiseProvisional({ rateDate: day, currency: "VND" });
    const fetched: string[] = [];
    await runFxDaily({
      ...deps,
      vietcombank: (currency, requested) => {
        fetched.push(requested);
        return Promise.resolve(quote("vietcombank", currency, "26000"));
      },
      openErApi: failing,
    });
    expect(fetched.sort()).toEqual([day, TODAY]);
    expect(store.alerts.get(`${day}|VND`)?.status).toBe("resolved");
    expect(events.notices.find((notice) => notice.rateDate === day)).toEqual({
      rateDate: day,
      currency: "VND",
      rate: "26000",
      provider: "vietcombank",
      replacedProvisional: true,
    });
  });

  it("does not use open.er-api for an earlier day, whose latest table is not that day's rate", async () => {
    const day = "2026-12-12";
    const { store, deps } = setup({ vietcombank: failing });
    await store.raiseProvisional({ rateDate: day, currency: "VND" });
    await runFxDaily(deps);
    expect(store.rates.has(`${day}|VND|false`)).toBe(false);
    expect(store.alerts.get(`${day}|VND`)?.status).toBe("open");
    expect(store.rates.get(`${TODAY}|VND|false`)?.provider).toBe("open_er_api");
  });

  it("ignores provisional alerts older than the retry window", async () => {
    const { store, deps } = setup();
    await store.raiseProvisional({ rateDate: "2026-12-01", currency: "VND" });
    await runFxDaily(deps);
    expect(store.alerts.get("2026-12-01|VND")?.status).toBe("open");
    expect(store.rates.has("2026-12-01|VND|false")).toBe(false);
  });

  it("still announces the rate on retry when publishing fx.updated failed once", async () => {
    const { store, events, deps } = setup();
    let failures = 1;
    const flaky = {
      publishFxUpdated: async (notice: Parameters<RecordingFxEvents["publishFxUpdated"]>[0]) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("XADD failed");
        }
        await events.publishFxUpdated(notice);
      },
    };
    await expect(runFxDaily({ ...deps, events: flaky })).rejects.toThrow("XADD failed");
    expect(store.rates.has(`${TODAY}|VND|false`)).toBe(false);
    const retry = await runFxDaily({ ...deps, events: flaky });
    expect(retry.stored).toHaveLength(1);
    expect(events.notices).toEqual([
      { rateDate: TODAY, currency: "VND", rate: "26170.00", provider: "vietcombank", replacedProvisional: false },
    ]);
  });

  it("keeps an earlier day's provisional alert open when its fx.updated could not be published", async () => {
    const day = "2026-12-12";
    const { store, events, deps } = setup();
    await store.raiseProvisional({ rateDate: day, currency: "VND" });
    let failures = 1;
    const flaky = {
      publishFxUpdated: async (notice: Parameters<RecordingFxEvents["publishFxUpdated"]>[0]) => {
        if (notice.rateDate === day && failures > 0) {
          failures -= 1;
          throw new Error("XADD failed");
        }
        await events.publishFxUpdated(notice);
      },
    };
    await expect(runFxDaily({ ...deps, events: flaky })).rejects.toThrow("XADD failed");
    expect(store.alerts.get(`${day}|VND`)?.status).toBe("open");
    await runFxDaily({ ...deps, events: flaky });
    expect(store.alerts.get(`${day}|VND`)?.status).toBe("resolved");
    expect(events.notices.find((notice) => notice.rateDate === day)?.replacedProvisional).toBe(true);
  });

  it("exposes the run as the tick handler of the fx-daily queue", async () => {
    const { store, deps } = setup();
    const tick = createFxDailyTick(deps);
    const result = await tick();
    expect(FX_DAILY_QUEUE).toBe("fx-daily");
    expect(result.stored).toHaveLength(1);
    expect(store.rates.size).toBe(1);
  });
});

describe("fx retry and run at start", () => {
  it("asks for a retry when no source gives today's rate, and not after a run that stored it", async () => {
    const retryLater = jest.fn(() => Promise.resolve());
    const warnings: string[] = [];
    const down = setup({
      vietcombank: failing,
      openErApi: failing,
      warn: (message) => {
        warnings.push(message);
      },
    });
    const outcome = await createFxDailyTick(down.deps, retryLater)();
    expect(outcome.failed).toEqual([{ rateDate: TODAY, currency: "VND" }]);
    expect(retryLater).toHaveBeenCalledTimes(1);
    expect(warnings.at(-1)).toContain("trying again later");

    await createFxDailyTick(setup().deps, retryLater)();
    expect(retryLater).toHaveBeenCalledTimes(1);
  });

  it("queues one run at start and only warns when the queue is down", async () => {
    const add = jest.fn(() => Promise.resolve());
    const warn = jest.fn();
    await requestFxAtStart({ queue: () => ({ add }) } as never, warn);
    expect(add).toHaveBeenCalledWith("tick", {}, { deduplication: { id: "fx-start" } });
    expect(warn).not.toHaveBeenCalled();

    const broken = { queue: () => ({ add: () => Promise.reject(new Error("redis is down")) }) };
    await requestFxAtStart(broken as never, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("redis is down"));
  });

  it("lets a retry that failed again ask for the next one", async () => {
    const add = jest.fn<Promise<void>, [string, object, { deduplication: { ttl: number } }]>();
    await requestFxRetry({ queue: () => ({ add }) } as never);
    const options = add.mock.calls[0]?.[2];
    expect(options).toMatchObject({ delay: FX_RETRY_DELAY_MS, deduplication: { id: "fx-retry" } });
    expect(options?.deduplication.ttl).toBeLessThan(FX_RETRY_DELAY_MS);
  });
});
