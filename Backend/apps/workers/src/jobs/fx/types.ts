import type { FxQuote } from "@adintel/platform-clients";

export type FxProvider = "vietcombank" | "open_er_api";

export type FxQuoteFetcher = (currency: string, day: string) => Promise<FxQuote>;

export interface FxRateKey {
  rateDate: string;
  currency: string;
}

export interface FxRateWrite extends FxRateKey {
  rate: string;
  provider: FxProvider;
}

export interface FxSaveOutcome {
  inserted: boolean;
  overridden: boolean;
  replacedProvisional: boolean;
  storedRate: string;
}

// Runs inside the write before it commits, so a throw rolls the row back and the next run inserts and announces again.
export type FxSaveHook = (outcome: FxSaveOutcome) => Promise<void>;

export interface FxRateStore {
  trackedCurrencies(): Promise<string[]>;
  openProvisional(sinceDate: string, beforeDate: string): Promise<FxRateKey[]>;
  saveProviderRate(write: FxRateWrite, beforeCommit?: FxSaveHook): Promise<FxSaveOutcome>;
  raiseProvisional(key: FxRateKey): Promise<boolean>;
}

export interface FxUpdateNotice {
  rateDate: string;
  currency: string;
  rate: string;
  provider: FxProvider;
  replacedProvisional: boolean;
}

export interface FxEventPublisher {
  publishFxUpdated(notice: FxUpdateNotice): Promise<void>;
}
