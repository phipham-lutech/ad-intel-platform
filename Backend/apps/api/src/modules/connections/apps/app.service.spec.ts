import { HttpException } from "@nestjs/common";

import { AppService } from "./app.service";
import { AppScope } from "../../iam/rbac/app-scope";

import type { AppRecord, AppRepository, AppWrite, AppWriteResult } from "./app.repository";

const APP_A = "00000000-0000-4000-8000-0000000000a1";
const APP_B = "00000000-0000-4000-8000-0000000000b2";

function record(id: string, name: string, overrides: Partial<AppRecord> = {}): AppRecord {
  return {
    id,
    storeId: `com.example.${name.toLowerCase()}`,
    os: "android",
    name,
    monetization: "iaa",
    cohortPrimaryAge: "d7",
    adjustAppToken: null,
    adjustTokenSource: null,
    campaignCount: 0,
    adAccounts: [],
    ...overrides,
  };
}

class FakeApps implements AppRepository {
  readonly writes: { id: string | null; write: AppWrite }[] = [];
  next: AppWriteResult = { status: "missing" };

  constructor(private readonly rows: AppRecord[]) {}

  list(scope: AppScope, offset: number, limit: number): Promise<AppRecord[]> {
    return Promise.resolve(scope.filter(this.rows, (row) => row.id).slice(offset, offset + limit));
  }

  create(write: AppWrite): Promise<AppWriteResult> {
    this.writes.push({ id: null, write });
    return Promise.resolve(this.next);
  }

  update(id: string, write: AppWrite): Promise<AppWriteResult> {
    this.writes.push({ id, write });
    return Promise.resolve(this.next);
  }
}

function codeOf(error: unknown): unknown {
  return error instanceof HttpException ? (error.getResponse() as { code?: string }).code : error;
}

const VALID_INPUT = { store_id: "com.example.drama", os: "android", name: "Drama", monetization: "hybrid" };

describe("AppService.list", () => {
  it("pages through the Apps of the scope with an offset cursor", async () => {
    const apps = new FakeApps([record(APP_A, "Alpha"), record(APP_B, "Beta")]);
    const service = new AppService(apps);

    const first = await service.list({ limit: "1" }, AppScope.all());
    const second = await service.list({ limit: "1", cursor: first.next_cursor }, AppScope.all());

    expect(first.items.map((app) => app.name)).toEqual(["Alpha"]);
    expect(second.items.map((app) => app.name)).toEqual(["Beta"]);
    expect(second.next_cursor).toBeNull();
  });

  it("shows only the Apps the user may see", async () => {
    const service = new AppService(new FakeApps([record(APP_A, "Alpha"), record(APP_B, "Beta")]));

    const page = await service.list({}, AppScope.only([APP_B]));

    expect(page.items.map((app) => app.id)).toEqual([APP_B]);
  });

  it("answers a discovered App with no monetization as null, with its Ad Accounts, in the API shape", async () => {
    const discovered = record(APP_A, "com.example.drama", {
      storeId: "com.example.drama",
      monetization: null,
      campaignCount: 3,
      adAccounts: [
        { id: APP_B, platform: "meta", externalId: "act_1", name: "Drama 1", isTracked: true, campaignCount: 3 },
      ],
    });
    const page = await new AppService(new FakeApps([discovered])).list({}, AppScope.all());

    expect(page.items).toEqual([
      {
        id: APP_A,
        store_id: "com.example.drama",
        os: "android",
        name: "com.example.drama",
        monetization: null,
        cohort_primary_age: "d7",
        adjust_app_token: null,
        adjust_token_source: null,
        campaign_count: 3,
        ad_accounts: [
          { id: APP_B, platform: "meta", external_id: "act_1", name: "Drama 1", is_tracked: true, campaign_count: 3 },
        ],
      },
    ]);
  });

  it("refuses a cursor it did not write", async () => {
    await expect(new AppService(new FakeApps([])).list({ cursor: "not-ours" }, AppScope.all())).rejects.toBeDefined();
  });
});

describe("AppService.create and update", () => {
  it("accepts an App Store number as the Store ID and passes the write on", async () => {
    const apps = new FakeApps([]);
    apps.next = { status: "saved", app: record(APP_A, "Drama", { os: "ios", storeId: "6450000001" }) };

    const saved = await new AppService(apps).create({ ...VALID_INPUT, os: "ios", store_id: " 6450000001 " });

    expect(apps.writes[0]?.write).toEqual({
      storeId: "6450000001",
      os: "ios",
      name: "Drama",
      monetization: "hybrid",
      cohortPrimaryAge: undefined,
    });
    expect(saved.store_id).toBe("6450000001");
  });

  it("refuses a Store ID with spaces or slashes", async () => {
    const apps = new FakeApps([]);
    await expect(new AppService(apps).create({ ...VALID_INPUT, store_id: "com/example drama" })).rejects.toBeDefined();
    expect(apps.writes).toHaveLength(0);
  });

  it("answers APP_EXISTS when the Store ID and OS are already registered", async () => {
    const apps = new FakeApps([]);
    apps.next = { status: "duplicate" };

    const error: unknown = await new AppService(apps).create(VALID_INPUT).catch((caught: unknown) => caught);

    expect(codeOf(error)).toBe("APP_EXISTS");
  });

  it("answers APP_NOT_FOUND for an App outside the scope without writing", async () => {
    const apps = new FakeApps([]);

    const error: unknown = await new AppService(apps)
      .update(APP_A, VALID_INPUT, AppScope.only([APP_B]))
      .catch((caught: unknown) => caught);

    expect(codeOf(error)).toBe("APP_NOT_FOUND");
    expect(apps.writes).toHaveLength(0);
  });

  it("sets the monetization of a discovered App", async () => {
    const apps = new FakeApps([]);
    apps.next = { status: "saved", app: record(APP_A, "Drama", { monetization: "hybrid" }) };

    const saved = await new AppService(apps).update(APP_A, VALID_INPUT, AppScope.all());

    expect(apps.writes[0]?.id).toBe(APP_A);
    expect(saved.monetization).toBe("hybrid");
  });
});
