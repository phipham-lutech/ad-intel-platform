import { HttpException } from "@nestjs/common";

import { RevenueSettingsService } from "./revenue-settings.service";
import { AppScope } from "../../iam/rbac/app-scope";

import type { RevenueSettingsRecord, RevenueSettingsRepository } from "./revenue-settings.repository";

const APP_A = "00000000-0000-4000-8000-0000000000a1";
const APP_B = "00000000-0000-4000-8000-0000000000b2";

class FakeSettings implements RevenueSettingsRepository {
  readonly saved: { appId: string; settings: RevenueSettingsRecord }[] = [];

  constructor(private readonly stored: Map<string, RevenueSettingsRecord | null>) {}

  find(appId: string): Promise<RevenueSettingsRecord | null | undefined> {
    return Promise.resolve(this.stored.has(appId) ? this.stored.get(appId) : undefined);
  }

  save(appId: string, settings: RevenueSettingsRecord): Promise<boolean> {
    if (!this.stored.has(appId)) return Promise.resolve(false);
    this.saved.push({ appId, settings });
    this.stored.set(appId, settings);
    return Promise.resolve(true);
  }
}

function codeOf(error: unknown): unknown {
  return error instanceof HttpException ? (error.getResponse() as { code?: string }).code : error;
}

const VALID = {
  price_basis: "gross_incl_tax",
  tax_rate: "0.1",
  refund_rate: "0.02",
  iap_verified: true,
  fees: [
    { stream: "sub", effective_from: "2026-01-01", rate: "0.15" },
    { stream: "iap", effective_from: "2026-01-01", rate: "0.15" },
    { stream: "iap", effective_from: "2026-07-01", rate: "0.3" },
  ],
};

describe("RevenueSettingsService.get", () => {
  it("gives the defaults to an App that has none stored", async () => {
    const service = new RevenueSettingsService(new FakeSettings(new Map([[APP_A, null]])));

    await expect(service.get(APP_A, AppScope.all())).resolves.toEqual({
      app_id: APP_A,
      price_basis: "gross_incl_tax",
      tax_rate: "0",
      refund_rate: "0",
      iap_verified: false,
      fees: [],
    });
  });

  it("hides an App outside the scope as if it did not exist", async () => {
    const service = new RevenueSettingsService(new FakeSettings(new Map([[APP_A, null]])));

    await expect(service.get(APP_A, AppScope.only([APP_B])).catch(codeOf)).resolves.toBe("APP_NOT_FOUND");
    await expect(service.get(APP_B, AppScope.all()).catch(codeOf)).resolves.toBe("APP_NOT_FOUND");
  });
});

describe("RevenueSettingsService.replace", () => {
  it("stores the settings with the fees ordered by stream and day", async () => {
    const repository = new FakeSettings(new Map([[APP_A, null]]));
    const view = await new RevenueSettingsService(repository).replace(APP_A, VALID, AppScope.all());

    expect(view.fees.map((fee) => `${fee.stream} ${fee.effective_from} ${fee.rate}`)).toEqual([
      "iap 2026-01-01 0.15",
      "iap 2026-07-01 0.3",
      "sub 2026-01-01 0.15",
    ]);
    expect(repository.saved[0]?.settings).toMatchObject({ priceBasis: "gross_incl_tax", taxRate: "0.1" });
  });

  it.each([
    ["a rate of 100% or more", { ...VALID, tax_rate: "1" }, "tax_rate"],
    ["a negative rate", { ...VALID, refund_rate: "-0.1" }, "refund_rate"],
    ["more than 4 decimal places", { ...VALID, tax_rate: "0.12345" }, "tax_rate"],
    ["an unknown price basis", { ...VALID, price_basis: "gross" }, "price_basis"],
    [
      "an unknown stream",
      { ...VALID, fees: [{ stream: "ad", effective_from: "2026-01-01", rate: "0.3" }] },
      "fees.0.stream",
    ],
    [
      "an impossible day",
      { ...VALID, fees: [{ stream: "iap", effective_from: "2026-02-30", rate: "0.3" }] },
      "fees.0.effective_from",
    ],
  ])("refuses %s", async (_case, body, field) => {
    const service = new RevenueSettingsService(new FakeSettings(new Map([[APP_A, null]])));

    const error = await service.replace(APP_A, body, AppScope.all()).catch((caught: unknown) => caught);

    expect(codeOf(error)).toBe("VALIDATION_FAILED");
    expect(((error as HttpException).getResponse() as { params?: { field?: string } }).params?.field).toBe(field);
  });

  it("refuses two fees of one stream from the same day", async () => {
    const service = new RevenueSettingsService(new FakeSettings(new Map([[APP_A, null]])));
    const twice = { stream: "iap", effective_from: "2026-01-01", rate: "0.3" };

    const error = await service
      .replace(APP_A, { ...VALID, fees: [twice, { ...twice, rate: "0.15" }] }, AppScope.all())
      .catch((caught: unknown) => caught);

    expect(codeOf(error)).toBe("VALIDATION_FAILED");
  });

  it("does not store anything for an App outside the scope", async () => {
    const repository = new FakeSettings(new Map([[APP_A, null]]));

    const error = await new RevenueSettingsService(repository)
      .replace(APP_A, VALID, AppScope.only([APP_B]))
      .catch(codeOf);

    expect(error).toBe("APP_NOT_FOUND");
    expect(repository.saved).toEqual([]);
  });
});
