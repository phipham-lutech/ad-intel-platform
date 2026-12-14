export const FX_REPOSITORY = Symbol("FX_REPOSITORY");

export interface FxRateRecord {
  readonly rateDate: string;
  readonly sourceCurrency: string;
  readonly targetCurrency: string;
  readonly rate: string;
  readonly provider: string;
  readonly isOverride: boolean;
  // The day has no rate of its own yet: rate and provider are those of the latest earlier day (Provisional FX).
  readonly provisional: boolean;
  readonly fetchedAt: Date;
}

export interface FxListFilter {
  readonly from: string;
  readonly to: string;
  readonly sourceCurrency: string | undefined;
}

export interface FxTransaction {
  // The rate in force for the day before the override lands: the admin override if any, else the provider row.
  effectiveRate(rateDate: string, targetCurrency: string): Promise<FxRateRecord | null>;
  saveOverride(rateDate: string, targetCurrency: string, rate: string): Promise<FxRateRecord>;
  // Closes the open fx_provisional alert of the day; true when there was one, so the event says it replaced it.
  resolveProvisionalAlert(rateDate: string, targetCurrency: string): Promise<boolean>;
}

export interface FxRepository {
  list(filter: FxListFilter): Promise<FxRateRecord[]>;
  transaction<T>(work: (tx: FxTransaction) => Promise<T>): Promise<T>;
}
