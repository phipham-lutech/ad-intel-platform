import type { FxEventPublisher, FxRateKey, FxRateStore, FxRateWrite, FxSaveOutcome, FxUpdateNotice } from "../types";

export class MemoryFxStore implements FxRateStore {
  readonly currencies: string[] = [];
  readonly rates = new Map<string, { rate: string; provider: string; isOverride: boolean }>();
  readonly alerts = new Map<string, { status: "open" | "resolved"; key: FxRateKey }>();

  private static idOf(key: FxRateKey, isOverride: boolean): string {
    return `${key.rateDate}|${key.currency}|${String(isOverride)}`;
  }

  private static alertIdOf(key: FxRateKey): string {
    return `${key.rateDate}|${key.currency}`;
  }

  trackedCurrencies(): Promise<string[]> {
    return Promise.resolve([...this.currencies]);
  }

  openProvisional(sinceDate: string, beforeDate: string): Promise<FxRateKey[]> {
    const open = [...this.alerts.values()]
      .filter((alert) => alert.status === "open" && alert.key.rateDate >= sinceDate && alert.key.rateDate < beforeDate)
      .map((alert) => alert.key);
    return Promise.resolve(open);
  }

  setOverride(key: FxRateKey, rate: string): void {
    this.rates.set(MemoryFxStore.idOf(key, true), { rate, provider: "admin", isOverride: true });
  }

  saveProviderRate(write: FxRateWrite): Promise<FxSaveOutcome> {
    const id = MemoryFxStore.idOf(write, false);
    const existing = this.rates.get(id);
    if (existing) {
      return Promise.resolve({
        inserted: false,
        overridden: false,
        replacedProvisional: false,
        storedRate: existing.rate,
      });
    }
    this.rates.set(id, { rate: write.rate, provider: write.provider, isOverride: false });
    const alert = this.alerts.get(MemoryFxStore.alertIdOf(write));
    const replacedProvisional = alert?.status === "open";
    if (alert && replacedProvisional) alert.status = "resolved";
    return Promise.resolve({
      inserted: true,
      overridden: this.rates.has(MemoryFxStore.idOf(write, true)),
      replacedProvisional,
      storedRate: write.rate,
    });
  }

  raiseProvisional(key: FxRateKey): Promise<boolean> {
    const hasRate = this.rates.has(MemoryFxStore.idOf(key, false)) || this.rates.has(MemoryFxStore.idOf(key, true));
    const alertId = MemoryFxStore.alertIdOf(key);
    if (hasRate || this.alerts.get(alertId)?.status === "open") return Promise.resolve(false);
    this.alerts.set(alertId, { status: "open", key });
    return Promise.resolve(true);
  }
}

export class RecordingFxEvents implements FxEventPublisher {
  readonly notices: FxUpdateNotice[] = [];

  publishFxUpdated(notice: FxUpdateNotice): Promise<void> {
    this.notices.push(notice);
    return Promise.resolve();
  }
}
