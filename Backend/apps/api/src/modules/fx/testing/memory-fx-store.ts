import type { FxOverrideNotice, FxEventPublisher } from "../fx-event.publisher";
import type { FxListFilter, FxRateRecord, FxRepository, FxTransaction } from "../fx.repository";

export class MemoryFxEvents implements FxEventPublisher {
  readonly updated: FxOverrideNotice[] = [];
  failNext = false;

  publishFxUpdated(notice: FxOverrideNotice): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("redis down"));
    }
    this.updated.push(notice);
    return Promise.resolve();
  }
}

export interface MemoryProvisionalAlert {
  rateDate: string;
  currency: string;
  status: "open" | "resolved";
}

const KEY = (rateDate: string, currency: string, override: boolean): string =>
  `${rateDate}|USD|${currency}|${String(override)}`;

export class MemoryFxStore {
  readonly rows = new Map<string, FxRateRecord>();
  alerts: MemoryProvisionalAlert[] = [];

  addRate(rateDate: string, currency: string, rate: string, provider = "vietcombank"): FxRateRecord {
    const record: FxRateRecord = {
      rateDate,
      sourceCurrency: "USD",
      targetCurrency: currency,
      rate,
      provider,
      isOverride: false,
      provisional: false,
      fetchedAt: new Date("2026-12-13T02:05:00.000Z"),
    };
    this.rows.set(KEY(rateDate, currency, false), record);
    return record;
  }

  readonly repository: FxRepository = {
    list: (filter) => Promise.resolve(this.list(filter)),
    transaction: (work) => this.transaction(work),
  };

  private effective(rateDate: string, currency: string): FxRateRecord | null {
    return this.rows.get(KEY(rateDate, currency, true)) ?? this.rows.get(KEY(rateDate, currency, false)) ?? null;
  }

  private list(filter: FxListFilter): FxRateRecord[] {
    const days = new Set([...this.rows.values()].map((row) => `${row.rateDate}|${row.targetCurrency}`));
    const stored = [...days]
      .map((day) => this.effective(day.split("|")[0] ?? "", day.split("|")[1] ?? ""))
      .filter((row): row is FxRateRecord => row !== null)
      .filter((row) => row.rateDate >= filter.from && row.rateDate <= filter.to)
      .filter((row) => filter.sourceCurrency === undefined || row.sourceCurrency === filter.sourceCurrency);
    const provisional = this.alerts
      .filter((alert) => alert.status === "open" && alert.rateDate >= filter.from && alert.rateDate <= filter.to)
      .filter(() => filter.sourceCurrency === undefined || filter.sourceCurrency === "USD")
      .flatMap((alert): FxRateRecord[] => {
        const earlier = [...this.rows.values()]
          .filter((row) => row.targetCurrency === alert.currency && row.rateDate < alert.rateDate)
          .sort((left, right) => right.rateDate.localeCompare(left.rateDate));
        const previous = earlier[0];
        return previous === undefined
          ? []
          : [{ ...previous, rateDate: alert.rateDate, isOverride: false, provisional: true }];
      });
    return [...stored, ...provisional].sort(
      (left, right) =>
        right.rateDate.localeCompare(left.rateDate) || left.targetCurrency.localeCompare(right.targetCurrency),
    );
  }

  private async transaction<T>(work: (tx: FxTransaction) => Promise<T>): Promise<T> {
    const rows = new Map(this.rows);
    const alerts = this.alerts.map((alert) => ({ ...alert }));
    const tx: FxTransaction = {
      effectiveRate: (rateDate, currency) => Promise.resolve(this.effective(rateDate, currency)),
      saveOverride: (rateDate, currency, rate) => {
        const record: FxRateRecord = {
          rateDate,
          sourceCurrency: "USD",
          targetCurrency: currency,
          rate,
          provider: "override",
          isOverride: true,
          provisional: false,
          fetchedAt: new Date(),
        };
        this.rows.set(KEY(rateDate, currency, true), record);
        return Promise.resolve(record);
      },
      resolveProvisionalAlert: (rateDate, currency) => {
        const open = this.alerts.filter(
          (alert) => alert.status === "open" && alert.rateDate === rateDate && alert.currency === currency,
        );
        for (const alert of open) alert.status = "resolved";
        return Promise.resolve(open.length > 0);
      },
    };
    try {
      return await work(tx);
    } catch (error) {
      this.rows.clear();
      for (const [key, value] of rows) this.rows.set(key, value);
      this.alerts = alerts;
      throw error;
    }
  }
}
