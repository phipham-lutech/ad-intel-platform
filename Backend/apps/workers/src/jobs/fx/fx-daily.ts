import type { FxEventPublisher, FxProvider, FxQuoteFetcher, FxRateKey, FxRateStore } from "./types";

// An earlier day keeps its open fx_provisional alert and is retried through Vietcombank only while it is inside this
// window; after that it stays Provisional until an admin sets an override.
export const FX_FALLBACK_WINDOW_DAYS = 7;
export const REPORTING_TZ = "Asia/Ho_Chi_Minh";

const DAY_MS = 86_400_000;
const REPORTING_DAY_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORTING_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function reportingDay(at: Date): string {
  return REPORTING_DAY_FORMAT.format(at);
}

export function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export interface FxDailyDeps {
  store: FxRateStore;
  vietcombank: FxQuoteFetcher;
  openErApi: FxQuoteFetcher;
  events: FxEventPublisher;
  clock?: () => Date;
  warn?: (message: string) => void;
}

export interface FxStoredRate {
  rateDate: string;
  currency: string;
  provider: FxProvider;
  rate: string;
  published: boolean;
}

export interface FxDailyOutcome {
  rateDate: string;
  stored: FxStoredRate[];
  provisional: FxRateKey[];
  skipped: FxRateKey[];
  // Rates of the current Reporting Date that no source gave: the run is worth another try later the same day.
  failed: FxRateKey[];
}

interface Fetched {
  provider: FxProvider;
  rate: string;
}

// Vietcombank sell rate is the official source. open.er-api only serves its latest table, so it can stand in for the
// current Reporting Date and never for an earlier day being retried. A day stored from open.er-api is final: later runs
// do not upgrade it to the Vietcombank rate.
// UNVERIFIED(SPK-004): Vietcombank publishes the new day's table by the 00:05 UTC+7 run, else days fall to open.er-api
async function fetchOfficial(deps: FxDailyDeps, key: FxRateKey, today: string): Promise<Fetched | null> {
  try {
    const quote = await deps.vietcombank(key.currency, key.rateDate);
    return { provider: "vietcombank", rate: quote.units_per_usd };
  } catch (error) {
    deps.warn?.(`fx ${key.currency} ${key.rateDate}: vietcombank failed (${reasonOf(error)})`);
  }
  if (key.rateDate !== today) return null;
  try {
    const quote = await deps.openErApi(key.currency, key.rateDate);
    return { provider: "open_er_api", rate: quote.units_per_usd };
  } catch (error) {
    deps.warn?.(`fx ${key.currency} ${key.rateDate}: open.er-api failed (${reasonOf(error)})`);
    return null;
  }
}

function reasonOf(error: unknown): string {
  if (error instanceof Error && "reason" in error && typeof error.reason === "string") return error.reason;
  return error instanceof Error ? error.name : "unknown";
}

function keyOf(key: FxRateKey): string {
  return `${key.rateDate}|${key.currency}`;
}

export async function runFxDaily(deps: FxDailyDeps): Promise<FxDailyOutcome> {
  const today = reportingDay((deps.clock ?? (() => new Date()))());
  const currencies = (await deps.store.trackedCurrencies()).filter((currency) => currency !== "USD");
  const pairs = new Map<string, FxRateKey>();
  for (const currency of currencies) {
    pairs.set(keyOf({ rateDate: today, currency }), { rateDate: today, currency });
  }
  const retried = await deps.store.openProvisional(shiftDay(today, -FX_FALLBACK_WINDOW_DAYS), today);
  for (const key of retried) {
    pairs.set(keyOf(key), key);
  }
  const outcome: FxDailyOutcome = { rateDate: today, stored: [], provisional: [], skipped: [], failed: [] };
  for (const key of pairs.values()) {
    const fetched = await fetchOfficial(deps, key, today);
    if (fetched === null) {
      if (key.rateDate === today) outcome.failed.push(key);
      if (await deps.store.raiseProvisional(key)) outcome.provisional.push(key);
      else outcome.skipped.push(key);
      continue;
    }
    // fx.updated goes out before the row commits: a failed publish rolls the row back (and keeps the provisional alert
    // open), so the retry inserts and announces again. A crash after publish and before commit only repeats the event,
    // which consumers already treat idempotently. An admin override already decides the effective rate of that day, so
    // a provider row beside it is not announced.
    const saved = await deps.store.saveProviderRate({ ...key, ...fetched }, async (pending) => {
      if (pending.overridden) return;
      await deps.events.publishFxUpdated({
        ...key,
        rate: pending.storedRate,
        provider: fetched.provider,
        replacedProvisional: pending.replacedProvisional,
      });
    });
    if (!saved.inserted) {
      outcome.skipped.push(key);
      continue;
    }
    outcome.stored.push({ ...key, provider: fetched.provider, rate: saved.storedRate, published: !saved.overridden });
  }
  return outcome;
}
