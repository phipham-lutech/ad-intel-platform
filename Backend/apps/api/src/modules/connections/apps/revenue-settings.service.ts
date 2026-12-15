import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { PRICE_BASIS_VALUES, REVENUE_SETTINGS_REPOSITORY, REVENUE_STREAM_VALUES } from "./revenue-settings.repository";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";
import { connectionErrors } from "../connections.errors";
import { parseId } from "../connections.schemas";

import type {
  PriceBasis,
  RevenueSettingsRecord,
  RevenueSettingsRepository,
  RevenueStream,
  StoreFeeRecord,
} from "./revenue-settings.repository";
import type { AppScope } from "../../iam/rbac/app-scope";

export interface StoreFeeView {
  stream: RevenueStream;
  effective_from: string;
  rate: string;
}

export interface RevenueSettingsView {
  app_id: string;
  price_basis: PriceBasis;
  tax_rate: string;
  refund_rate: string;
  iap_verified: boolean;
  fees: StoreFeeView[];
}

const MAX_FEES = 100;

// A share as a decimal string: 0 <= rate < 1, at most 4 places, as numeric(5, 4) holds it.
const rateSchema = z.string().regex(/^0(\.\d{1,4})?$/);

const daySchema = z.iso.date();

const feeSchema = z.object({
  stream: z.enum(REVENUE_STREAM_VALUES),
  effective_from: daySchema,
  rate: rateSchema,
});

const inputSchema = z.object({
  price_basis: z.enum(PRICE_BASIS_VALUES),
  tax_rate: rateSchema,
  refund_rate: rateSchema,
  iap_verified: z.boolean(),
  fees: z.array(feeSchema).max(MAX_FEES),
});

const DEFAULTS: RevenueSettingsRecord = {
  priceBasis: "gross_incl_tax",
  taxRate: "0",
  refundRate: "0",
  iapVerified: false,
  fees: [],
};

function feeOrder(left: StoreFeeRecord, right: StoreFeeRecord): number {
  return left.stream.localeCompare(right.stream) || left.effectiveFrom.localeCompare(right.effectiveFrom);
}

function parseSettings(body: unknown): RevenueSettingsRecord {
  const input = parseBody(inputSchema, body);
  const fees = input.fees
    .map((fee) => ({ stream: fee.stream, effectiveFrom: fee.effective_from, rate: fee.rate }))
    .sort(feeOrder);
  const twice = fees.findIndex(
    (fee, index) =>
      index > 0 && fee.stream === fees[index - 1]?.stream && fee.effectiveFrom === fees[index - 1]?.effectiveFrom,
  );
  if (twice >= 0) throw authErrors.validation("fees");
  return {
    priceBasis: input.price_basis,
    taxRate: input.tax_rate,
    refundRate: input.refund_rate,
    iapVerified: input.iap_verified,
    fees,
  };
}

function toView(appId: string, settings: RevenueSettingsRecord): RevenueSettingsView {
  return {
    app_id: appId,
    price_basis: settings.priceBasis,
    tax_rate: settings.taxRate,
    refund_rate: settings.refundRate,
    iap_verified: settings.iapVerified,
    fees: settings.fees.map((fee) => ({ stream: fee.stream, effective_from: fee.effectiveFrom, rate: fee.rate })),
  };
}

@Injectable()
export class RevenueSettingsService {
  constructor(@Inject(REVENUE_SETTINGS_REPOSITORY) private readonly settings: RevenueSettingsRepository) {}

  async get(id: string, scope: AppScope): Promise<RevenueSettingsView> {
    const appId = parseId(id, "id");
    if (!scope.allows(appId)) throw connectionErrors.appNotFound();
    const stored = await this.settings.find(appId);
    if (stored === undefined) throw connectionErrors.appNotFound();
    return toView(appId, stored ?? DEFAULTS);
  }

  async replace(id: string, body: unknown, scope: AppScope): Promise<RevenueSettingsView> {
    const appId = parseId(id, "id");
    const settings = parseSettings(body);
    if (!scope.allows(appId)) throw connectionErrors.appNotFound();
    if (!(await this.settings.save(appId, settings))) throw connectionErrors.appNotFound();
    return toView(appId, settings);
  }
}
