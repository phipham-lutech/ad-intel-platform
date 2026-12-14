import { Inject, Injectable } from "@nestjs/common";

import { FX_EVENT_PUBLISHER } from "./fx-event.publisher";
import { FX_REPOSITORY } from "./fx.repository";
import { fxOverrideSchema, parseFxQuery, parseRateDate } from "./fx.schemas";
import { parseBody } from "../iam/auth/auth.schemas";

import type { FxEventPublisher } from "./fx-event.publisher";
import type { FxRateRecord, FxRepository } from "./fx.repository";
import type { AuditRecorder } from "../iam/audit/audit.context";

export interface FxRateView {
  rate_date: string;
  source_currency: string;
  target_currency: string;
  rate: string;
  provider: string;
  is_override: boolean;
  provisional: boolean;
  fetched_at: string;
}

const PERMISSION = "fx.override";

export function toFxRateView(record: FxRateRecord): FxRateView {
  return {
    rate_date: record.rateDate,
    source_currency: record.sourceCurrency,
    target_currency: record.targetCurrency,
    rate: record.rate,
    provider: record.provider,
    is_override: record.isOverride,
    provisional: record.provisional,
    fetched_at: record.fetchedAt.toISOString(),
  };
}

@Injectable()
export class FxService {
  constructor(
    @Inject(FX_REPOSITORY) private readonly rates: FxRepository,
    @Inject(FX_EVENT_PUBLISHER) private readonly events: FxEventPublisher,
  ) {}

  async list(rawQuery: unknown): Promise<{ items: FxRateView[] }> {
    const query = parseFxQuery(rawQuery);
    const rows = await this.rates.list({ from: query.from, to: query.to, sourceCurrency: query.source_currency });
    return { items: rows.map(toFxRateView) };
  }

  // The override lives beside the provider row of the day (it never replaces it) and wins in fx_effective_rates. The
  // fx.updated event goes out before the commit: a failed publish rolls the override back, so data-core is never left
  // on the old rate while the screen shows the new one.
  async override(rawDate: string, body: unknown, audit: AuditRecorder): Promise<FxRateView> {
    const rateDate = parseRateDate(rawDate);
    const input = parseBody(fxOverrideSchema, body);
    const { before, saved } = await this.rates.transaction(async (tx) => {
      const previous = await tx.effectiveRate(rateDate, input.target_currency);
      const stored = await tx.saveOverride(rateDate, input.target_currency, input.rate);
      const replacedProvisional = await tx.resolveProvisionalAlert(rateDate, input.target_currency);
      await this.events.publishFxUpdated({
        rateDate,
        currency: input.target_currency,
        rate: stored.rate,
        replacedProvisional,
      });
      return { before: previous, saved: stored };
    });
    const view = toFxRateView(saved);
    audit({
      permission: PERMISSION,
      entityId: `${rateDate}/${saved.targetCurrency}`,
      before: before === null ? null : toFxRateView(before),
      after: view,
    });
    return view;
  }
}
