import { UnrecoverableError } from "bullmq";

import { createAdjustPullHandler, credentialKeyOf } from "./pull-handler";
import { RateLimitedError, type PullJobData } from "../../runtime";
import { ANDROID_TOKEN, COHORT_REPORT, IOS_TOKEN, SKAN_REPORT } from "./testing/fixtures";
import {
  INVALID_APP_TOKENS_BODY,
  MemoryCredentials,
  MemoryRefusedApps,
  MemoryVisibleApps,
  appsListing,
  appsListings,
  jsonFetch,
  memoryIngest,
  queryOf,
  reportingFetch,
  unusedFetch,
  type FetchMock,
} from "./testing/support";

import type { AdjustPullData } from "./plan";

function job(overrides: Partial<AdjustPullData> = {}): PullJobData {
  return {
    platform: "adjust",
    accountId: ANDROID_TOKEN,
    accountIds: [overrides.accountId ?? ANDROID_TOKEN],
    date: "2026-12-12",
    fromDate: "2026-12-10",
    kind: "cohort",
    profile: "mmp_hot",
    ...overrides,
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the pull to fail");
}

describe("createAdjustPullHandler cohort mmp_hot", () => {
  it("turns the Adjust fixture into one ingest.raw message per day and kind that follows the contract", async () => {
    const fetchMock = jsonFetch(COHORT_REPORT);
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });

    const result = await handler(job(), ingest.context());

    expect(result).toEqual({
      appTokens: [ANDROID_TOKEN],
      rejected: [],
      skippedRefused: [],
      notVisible: [],
      calls: 1,
      kind: "cohort",
      profile: "mmp_hot",
      days: 3,
      published: 6,
      unchanged: 0,
    });
    expect(ingest.messages.map((message) => [message.kind, message.reporting_date])).toEqual([
      ["cohort", "2026-12-10"],
      ["active_ad_revenue", "2026-12-10"],
      ["cohort", "2026-12-11"],
      ["active_ad_revenue", "2026-12-11"],
      ["cohort", "2026-12-12"],
      ["active_ad_revenue", "2026-12-12"],
    ]);
    for (const message of ingest.messages) {
      expect(message).toMatchObject({
        schema_version: 1,
        source: "adjust",
        account_id: ANDROID_TOKEN,
        hours: [],
        hourly_unavailable: false,
        fx_provisional: false,
        fetched_at: "2026-12-13T05:20:00.000Z",
      });
      expect(message.r2_key).toBe(`raw/adjust/${message.reporting_date}/${ANDROID_TOKEN}_${message.sha256}.json.zst`);
    }
  });

  it("stores the rows of each day as Adjust sent them, with Pending as null and Zero as 0", async () => {
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(COHORT_REPORT) });
    await handler(job(), ingest.context());

    const byDay = (day: string): { rows: Record<string, unknown>[] } => {
      const message = ingest.messages.find((entry) => entry.kind === "cohort" && entry.reporting_date === day);
      if (message === undefined) {
        throw new Error(`no cohort message for ${day}`);
      }
      return JSON.parse(ingest.payloadOf(message)) as { rows: Record<string, unknown>[] };
    };
    expect(byDay("2026-12-12").rows).toEqual([COHORT_REPORT.rows[0]]);
    expect(byDay("2026-12-11").rows[0]).toMatchObject({ installs: "150", ad_revenue_total_d3: null });
    expect(byDay("2026-12-11").rows[0]).not.toHaveProperty("subscription_revenue_total_d3");
    expect(byDay("2026-12-10").rows[0]).toMatchObject({ installs: "0", ad_revenue_total_d3: "0" });
  });

  it("shares one R2 object between the cohort and active_ad_revenue message of a day", async () => {
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(COHORT_REPORT) });
    await handler(job(), ingest.context());
    const [cohort, active] = ingest.messages;
    expect(cohort?.r2_key).toBe(active?.r2_key);
    expect(ingest.objects.objects.size).toBe(3);
  });

  it("asks Adjust once for the whole range at UTC+7 with D0, D1, D3, D7 and the token in the header", async () => {
    const fetchMock = jsonFetch(COHORT_REPORT);
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials("secret-token"), fetch: fetchMock });
    await handler(job(), memoryIngest().context());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const query = queryOf(fetchMock);
    expect(query.get("app_token__in")).toBe(ANDROID_TOKEN);
    expect(query.get("date_period")).toBe("2026-12-10:2026-12-12");
    expect(query.get("utc_offset")).toBe("+07:00");
    expect(query.get("metrics")).toContain("ad_revenue_total_d7");
    expect(query.get("metrics")).not.toContain("_d14");
    expect(query.get("dimensions")).not.toContain("creative_id_network");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-token");
  });

  it("takes one rate limit token before calling Adjust", async () => {
    const ingest = memoryIngest();
    const fetchMock = jsonFetch(COHORT_REPORT);
    ingest.takeToken.mockImplementation(() => {
      expect(fetchMock).not.toHaveBeenCalled();
      return Promise.resolve();
    });
    await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(job(), ingest.context());
    expect(ingest.takeToken).toHaveBeenCalledTimes(1);
  });

  it("publishes nothing the second time the same data comes back", async () => {
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(COHORT_REPORT) });
    await handler(job(), ingest.context());
    const again = await handler(job(), ingest.context());
    expect(again).toMatchObject({ published: 0, unchanged: 6 });
    expect(ingest.messages).toHaveLength(6);
  });

  it("publishes only the day whose data changed", async () => {
    const ingest = memoryIngest();
    const changed = structuredClone(COHORT_REPORT);
    const row = changed.rows[1];
    if (row === undefined) {
      throw new Error("fixture row missing");
    }
    row.ad_revenue_total_d3 = "31.00";
    changed.totals.ad_revenue = "35.25";
    const first = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(COHORT_REPORT) });
    const second = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(changed) });
    await first(job(), ingest.context());
    const result = await second(job(), ingest.context());
    expect(result).toMatchObject({ published: 2, unchanged: 4 });
    expect(ingest.messages.slice(6).map((message) => message.reporting_date)).toEqual(["2026-12-11", "2026-12-11"]);
  });

  it("records an empty day so the day counts as pulled", async () => {
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch({ rows: [] }) });
    const result = await handler(job({ fromDate: "2026-12-11", date: "2026-12-11" }), ingest.context());
    expect(result).toMatchObject({ days: 1, published: 2 });
    const message = ingest.messages[0];
    expect(message ? JSON.parse(ingest.payloadOf(message)) : null).toEqual({ rows: [] });
  });
});

describe("createAdjustPullHandler cohort_maturity", () => {
  it("reads the Cohort Ages up to D14 and ingests the cohort kind only", async () => {
    const fetchMock = jsonFetch({ rows: [] });
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });
    const result = await handler(
      job({ profile: "cohort_maturity", fromDate: "2026-10-14", date: "2026-10-15" }),
      ingest.context(),
    );
    expect(queryOf(fetchMock).get("metrics")).toContain("ad_revenue_total_d14");
    expect(queryOf(fetchMock).get("metrics")).not.toContain("_d30");
    expect(result).toMatchObject({ days: 2, published: 2 });
    expect(new Set(ingest.messages.map((message) => message.kind))).toEqual(new Set(["cohort"]));
  });
});

describe("createAdjustPullHandler skan", () => {
  it("ingests the postback days as the skan kind", async () => {
    const fetchMock = jsonFetch(SKAN_REPORT);
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });
    const result = await handler(job({ accountId: IOS_TOKEN, kind: "skan" }), ingest.context());

    expect(result).toMatchObject({ appTokens: [IOS_TOKEN], kind: "skan", days: 3, published: 3 });
    expect(new Set(ingest.messages.map((message) => message.kind))).toEqual(new Set(["skan"]));
    expect(ingest.messages.map((message) => message.reporting_date)).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);
    expect(queryOf(fetchMock).get("metrics")).toBe("skad_installs,skad_total_installs");
    const last = ingest.messages[2];
    expect(last ? JSON.parse(ingest.payloadOf(last)) : null).toEqual({
      rows: SKAN_REPORT.rows,
      warnings: SKAN_REPORT.warnings,
    });
  });
});

describe("createAdjustPullHandler failures", () => {
  it("rate limited by Adjust becomes a RateLimitedError so the job is delayed without using an attempt", async () => {
    const handler = createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      fetch: jsonFetch({}, 429),
      rateLimitRetryMs: 90_000,
    });
    const error = await rejection(handler(job(), memoryIngest().context()));
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterMs: 90_000, origin: "platform" });
  });

  it("a rejected token marks the credential and stops the job for good", async () => {
    const credentials = new MemoryCredentials();
    const handler = createAdjustPullHandler({ credentials, fetch: jsonFetch({}, 401) });
    const ingest = memoryIngest();
    const error = await rejection(handler(job(), ingest.context()));
    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_TOKEN_REJECTED"]);
    expect(ingest.messages).toEqual([]);
  });

  it("a request Adjust refuses is not retried", async () => {
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch({}, 400) });
    expect(await rejection(handler(job(), memoryIngest().context()))).toBeInstanceOf(UnrecoverableError);
  });

  it("a server error or a bad response is thrown as is so the job retries with backoff", async () => {
    const serverError = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch({}, 503) });
    const badBody = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch({ rows: "no" }) });
    for (const handler of [serverError, badBody]) {
      const error = await rejection(handler(job(), memoryIngest().context()));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
      expect(error).not.toBeInstanceOf(RateLimitedError);
    }
  });

  it("stops without calling Adjust when no credential is active", async () => {
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(null), fetch: unusedFetch });
    expect(await rejection(handler(job(), memoryIngest().context()))).toBeInstanceOf(UnrecoverableError);
  });

  it("rejects job data that is not an Adjust pull", async () => {
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: unusedFetch });
    for (const bad of [job({ kind: "delivery" as never }), job({ fromDate: "2026-12-13", date: "2026-12-12" })]) {
      expect(await rejection(handler(bad, memoryIngest().context()))).toBeInstanceOf(UnrecoverableError);
    }
  });
});

describe("createAdjustPullHandler cohort_country", () => {
  const COUNTRY_REPORT = {
    rows: [
      {
        day: "2026-12-12",
        app_token: ANDROID_TOKEN,
        os_name: "android",
        campaign_id_network: "c1",
        country_code: "vn",
        installs: "4",
        ad_revenue_total_d0: "0.5",
      },
      {
        day: "2026-12-12",
        app_token: ANDROID_TOKEN,
        os_name: "android",
        campaign_id_network: "c1",
        country_code: "us",
        installs: "2",
        ad_revenue_total_d0: "1.5",
      },
      { day: "2026-12-11", app_token: ANDROID_TOKEN, os_name: "android", campaign_id_network: "c1", installs: "1" },
    ],
  };

  it("asks for the cohort by country without the Creative and stores one cohort_country payload per day", async () => {
    const fetchMock = jsonFetch(COUNTRY_REPORT);
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      fetch: fetchMock,
      includeCreative: true,
    });

    const result = await handler(job({ kind: "cohort_country", fromDate: "2026-12-11" }), ingest.context());

    expect(queryOf(fetchMock).get("dimensions")).toBe("day,app_token,os_name,campaign_id_network,country_code");
    expect(result).toMatchObject({ kind: "cohort_country", days: 2, published: 2 });
    expect(ingest.messages.map((message) => [message.kind, message.reporting_date])).toEqual([
      ["cohort_country", "2026-12-11"],
      ["cohort_country", "2026-12-12"],
    ]);
    const last = ingest.messages[1];
    if (last === undefined) {
      throw new Error("no message for 2026-12-12");
    }
    const rows = (JSON.parse(ingest.payloadOf(last)) as { rows: { country_code: string }[] }).rows;
    expect(rows.map((row) => row.country_code)).toEqual(["us", "vn"]);
  });

  it("reads the Cohort Ages up to D14 for the maturity and backfill profiles", async () => {
    for (const profile of ["cohort_maturity", "backfill"] as const) {
      const fetchMock = jsonFetch({ rows: [] });
      await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(
        job({ kind: "cohort_country", profile }),
        memoryIngest().context(),
      );
      expect(queryOf(fetchMock).get("metrics")).toContain("_d14");
      expect(queryOf(fetchMock).get("metrics")).not.toContain("_d30");
    }
  });
});

describe("createAdjustPullHandler app groups", () => {
  const GROUP_ID = "apps-0123456789abcdef";

  it("asks Adjust once for the whole group and ingests one message per app, day and kind", async () => {
    const fetchMock = reportingFetch();
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });
    const result = await handler(
      job({ accountId: GROUP_ID, accountIds: [ANDROID_TOKEN, IOS_TOKEN] }),
      ingest.context(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryOf(fetchMock).get("app_token__in")).toBe(`${ANDROID_TOKEN},${IOS_TOKEN}`);
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN, IOS_TOKEN], days: 3, rejected: [] });
    // 2 apps x 3 days x 2 kinds (cohort + active_ad_revenue)
    expect(ingest.messages.map((message) => message.account_id).sort()).toEqual(
      [...Array<string>(6).fill(ANDROID_TOKEN), ...Array<string>(6).fill(IOS_TOKEN)].sort(),
    );
  });

  it("asks each app of a refused 2-app group alone and skips only the app Adjust rejects", async () => {
    const group = `${ANDROID_TOKEN},${IOS_TOKEN}`;
    const fetchMock = reportingFetch({ [group]: 403, [IOS_TOKEN]: 403 });
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const handler = createAdjustPullHandler({ credentials, fetch: fetchMock });
    const result = await handler(
      job({ accountId: GROUP_ID, accountIds: [ANDROID_TOKEN, IOS_TOKEN] }),
      ingest.context(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(ingest.takeToken).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN], rejected: [IOS_TOKEN], calls: 3 });
    expect(new Set(ingest.messages.map((message) => message.account_id))).toEqual(new Set([ANDROID_TOKEN]));
    expect(credentials.rejected).toEqual([]);
  });

  it("marks the credential rejected only when every app of the group is rejected with 401/403", async () => {
    const group = `${ANDROID_TOKEN},${IOS_TOKEN}`;
    const fetchMock = reportingFetch({ [group]: 403, [ANDROID_TOKEN]: 403, [IOS_TOKEN]: 403 });
    const credentials = new MemoryCredentials();
    const handler = createAdjustPullHandler({ credentials, fetch: fetchMock });
    const error = await rejection(
      handler(job({ accountId: GROUP_ID, accountIds: [ANDROID_TOKEN, IOS_TOKEN] }), memoryIngest().context()),
    );
    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(credentials.rejected).toEqual(["ADJUST_FORBIDDEN"]);
  });

  it("does not split the group for a failure that is not a rejection", async () => {
    const fetchMock = reportingFetch({ [`${ANDROID_TOKEN},${IOS_TOKEN}`]: 503 });
    const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock });
    const error = await rejection(
      handler(job({ accountId: GROUP_ID, accountIds: [ANDROID_TOKEN, IOS_TOKEN] }), memoryIngest().context()),
    );
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still runs a job queued before groups existed, which has no accountIds", async () => {
    const legacy: Record<string, unknown> = { ...job() };
    delete legacy.accountIds;
    const result = await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: reportingFetch() })(
      legacy as PullJobData,
      memoryIngest().context(),
    );
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN] });
  });
});

describe("createAdjustPullHandler splits a refused group in half", () => {
  const GROUP_ID = "apps-fedcba9876543210";
  const APPS = Array.from({ length: 8 }, (_, index) => `app-token-${String(index + 1)}`);

  function groupJob(accountIds: string[] = APPS): PullJobData {
    return job({ accountId: GROUP_ID, accountIds });
  }

  function groupsAsked(fetchMock: FetchMock): string[] {
    return fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get("app_token__in") ?? "");
  }

  function accountsIngested(ingest: ReturnType<typeof memoryIngest>): string[] {
    return [...new Set(ingest.messages.map((message) => message.account_id))].sort();
  }

  it("reads 8 apps with 1 refused app in 1 + 2 + 2 + 2 = 7 calls and ingests the other 7", async () => {
    const fetchMock = reportingFetch({}, { "app-token-6": 403 });
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({ credentials, fetch: fetchMock })(groupJob(), ingest.context());

    expect(groupsAsked(fetchMock)).toEqual([
      APPS.join(","),
      APPS.slice(0, 4).join(","),
      APPS.slice(4).join(","),
      "app-token-5,app-token-6",
      "app-token-5",
      "app-token-6",
      "app-token-7,app-token-8",
    ]);
    expect(ingest.takeToken).toHaveBeenCalledTimes(7);
    const others = APPS.filter((appToken) => appToken !== "app-token-6");
    expect(result).toMatchObject({ appTokens: others, rejected: ["app-token-6"], calls: 7 });
    expect(accountsIngested(ingest)).toEqual([...others].sort());
    expect(credentials.rejected).toEqual([]);
  });

  it("reads 8 apps with a refused app in each half in 1 + 2 + 4 + 4 = 11 calls", async () => {
    const fetchMock = reportingFetch({}, { "app-token-2": 400, "app-token-7": 403 });
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(
      groupJob(),
      ingest.context(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(11);
    const others = APPS.filter((appToken) => appToken !== "app-token-2" && appToken !== "app-token-7");
    expect(result).toMatchObject({ appTokens: others, rejected: ["app-token-2", "app-token-7"], calls: 11 });
    expect(accountsIngested(ingest)).toEqual([...others].sort());
  });

  it("splits an odd group with the larger half first", async () => {
    const apps = APPS.slice(0, 5);
    const fetchMock = reportingFetch({}, { "app-token-5": 403 });
    const result = await createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(
      groupJob(apps),
      memoryIngest().context(),
    );
    expect(groupsAsked(fetchMock)).toEqual([
      apps.join(","),
      apps.slice(0, 3).join(","),
      "app-token-4,app-token-5",
      "app-token-4",
      "app-token-5",
    ]);
    expect(result).toMatchObject({ rejected: ["app-token-5"], calls: 5 });
  });

  it("throws and marks the credential rejected when every app is refused, after 1 + 2 + 4 + 8 = 15 calls", async () => {
    const fetchMock = reportingFetch({}, Object.fromEntries(APPS.map((appToken) => [appToken, 403])));
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const error = await rejection(
      createAdjustPullHandler({ credentials, fetch: fetchMock })(groupJob(), ingest.context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(fetchMock).toHaveBeenCalledTimes(15);
    expect(credentials.rejected).toEqual(["ADJUST_FORBIDDEN"]);
    expect(ingest.messages).toEqual([]);
  });

  it("does not split a group Adjust rate limits", async () => {
    const fetchMock = reportingFetch({ [APPS.join(",")]: 429 });
    const error = await rejection(
      createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(
        groupJob(),
        memoryIngest().context(),
      ),
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops splitting when a half fails with something other than a refusal", async () => {
    const fetchMock = reportingFetch({ [APPS.join(",")]: 403, [APPS.slice(0, 4).join(",")]: 503 });
    const error = await rejection(
      createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: fetchMock })(
        groupJob(),
        memoryIngest().context(),
      ),
    );
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("createAdjustPullHandler remembers refused apps", () => {
  const GROUP_ID = "apps-00112233445566ff";
  const APPS = ["app-token-a", "app-token-b", "app-token-c", "app-token-d"];
  const HOUR_MS = 60 * 60 * 1000;

  function groupJob(): PullJobData {
    return job({ accountId: GROUP_ID, accountIds: APPS });
  }

  function clock(): { now: () => number; advance: (ms: number) => void } {
    let at = Date.parse("2026-12-23T03:00:00Z");
    return { now: () => at, advance: (ms) => (at += ms) };
  }

  it("remembers an app refused alone and leaves it out of the next call of its group", async () => {
    const time = clock();
    const refusedApps = new MemoryRefusedApps(6 * HOUR_MS, time.now);
    const credentials = new MemoryCredentials();
    const first = await createAdjustPullHandler({
      credentials,
      refusedApps,
      fetch: reportingFetch({}, { "app-token-c": 403 }),
    })(groupJob(), memoryIngest().context());
    expect(first).toMatchObject({ rejected: ["app-token-c"], skippedRefused: [] });
    expect(await refusedApps.refused(credentialKeyOf("fixture-adjust-api-token"), APPS)).toEqual(
      new Set(["app-token-c"]),
    );

    time.advance(HOUR_MS);
    const fetchMock = reportingFetch({}, { "app-token-c": 403 });
    const ingest = memoryIngest();
    const second = await createAdjustPullHandler({ credentials, refusedApps, fetch: fetchMock })(
      groupJob(),
      ingest.context(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryOf(fetchMock).get("app_token__in")).toBe("app-token-a,app-token-b,app-token-d");
    expect(second).toMatchObject({
      appTokens: ["app-token-a", "app-token-b", "app-token-d"],
      rejected: [],
      skippedRefused: ["app-token-c"],
      calls: 1,
    });
    expect(ingest.messages.map((message) => message.account_id)).not.toContain("app-token-c");
    expect(credentials.rejected).toEqual([]);
  });

  it("returns without calling Adjust when every app is remembered as refused, and keeps the credential", async () => {
    const refusedApps = new MemoryRefusedApps();
    await refusedApps.remember(credentialKeyOf("fixture-adjust-api-token"), APPS);
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({ credentials, refusedApps, fetch: unusedFetch })(
      groupJob(),
      ingest.context(),
    );
    expect(result).toMatchObject({
      appTokens: [],
      rejected: [],
      skippedRefused: APPS,
      calls: 0,
      published: 0,
      unchanged: 0,
    });
    expect(ingest.takeToken).not.toHaveBeenCalled();
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });

  it("tries a remembered app again in its group once the memory expires", async () => {
    const time = clock();
    const refusedApps = new MemoryRefusedApps(6 * HOUR_MS, time.now);
    await refusedApps.remember(credentialKeyOf("fixture-adjust-api-token"), ["app-token-c"]);
    time.advance(6 * HOUR_MS + 1);
    const fetchMock = reportingFetch();
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      refusedApps,
      fetch: fetchMock,
    })(groupJob(), memoryIngest().context());
    expect(queryOf(fetchMock).get("app_token__in")).toBe(APPS.join(","));
    expect(result).toMatchObject({ appTokens: APPS, skippedRefused: [], calls: 1 });
  });

  it("forgets the refused apps once the Adjust credential is replaced", async () => {
    const refusedApps = new MemoryRefusedApps();
    await refusedApps.remember(credentialKeyOf("fixture-adjust-api-token"), ["app-token-c"]);
    const fetchMock = reportingFetch();
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials("replacement-adjust-api-token"),
      refusedApps,
      fetch: fetchMock,
    })(groupJob(), memoryIngest().context());
    expect(queryOf(fetchMock).get("app_token__in")).toBe(APPS.join(","));
    expect(result).toMatchObject({ appTokens: APPS, skippedRefused: [], calls: 1 });
  });

  it("remembers nothing when every app is refused, so a new credential gets a clean try", async () => {
    const refusedApps = new MemoryRefusedApps();
    const fetchMock = reportingFetch({}, Object.fromEntries(APPS.map((appToken) => [appToken, 400])));
    await rejection(
      createAdjustPullHandler({ credentials: new MemoryCredentials(), refusedApps, fetch: fetchMock })(
        groupJob(),
        memoryIngest().context(),
      ),
    );
    expect(refusedApps.expiresAt.size).toBe(0);
  });
});

describe("createAdjustPullHandler leaves out apps the API token cannot see", () => {
  const GROUP_ID = "apps-aabbccddeeff0011";
  const APPS = ["app-token-a", "app-token-b", "app-token-c", "app-token-d"];
  const API_TOKEN_KEY = credentialKeyOf("fixture-adjust-api-token");

  function groupJob(accountIds: string[] = APPS): PullJobData {
    return job({ accountId: GROUP_ID, accountIds });
  }

  it("calls Adjust once for the visible apps and publishes nothing for the app it cannot see", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    // Adjust would answer 200 for the whole group and drop app-token-c's rows without a word.
    const fetchMock = reportingFetch({}, {}, ["app-token-c"]);
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials,
      refusedApps,
      visibleApps: new MemoryVisibleApps(appsListing(["app-token-a", "app-token-b", "app-token-d", "app-token-z"])),
      fetch: fetchMock,
    })(groupJob(), ingest.context());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryOf(fetchMock).get("app_token__in")).toBe("app-token-a,app-token-b,app-token-d");
    expect(result).toMatchObject({
      appTokens: ["app-token-a", "app-token-b", "app-token-d"],
      rejected: [],
      skippedRefused: [],
      notVisible: ["app-token-c"],
      calls: 1,
    });
    expect(ingest.messages.map((message) => message.account_id)).not.toContain("app-token-c");
    expect(ingest.messages).toHaveLength(3 * 3 * 2);
    expect(credentials.rejected).toEqual([]);
    expect(refusedApps.expiresAt.size).toBe(0);
  });

  it("returns without calling Adjust when no app of the group is visible, and keeps the credential", async () => {
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials,
      visibleApps: new MemoryVisibleApps(appsListing(["app-token-z"])),
      fetch: unusedFetch,
    })(groupJob(), ingest.context());

    expect(result).toMatchObject({ appTokens: [], rejected: [], notVisible: APPS, calls: 0, published: 0 });
    expect(ingest.takeToken).not.toHaveBeenCalled();
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });

  it("throws so the job retries when the app list cannot be read, and publishes nothing", async () => {
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const error = await rejection(
      createAdjustPullHandler({
        credentials,
        visibleApps: new MemoryVisibleApps(appsListing([], 503)),
        fetch: unusedFetch,
      })(groupJob(), ingest.context()),
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(error).not.toBeInstanceOf(RateLimitedError);
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });

  it("marks the credential and stops for good when Adjust rejects the API token while listing the apps", async () => {
    const credentials = new MemoryCredentials();
    const error = await rejection(
      createAdjustPullHandler({
        credentials,
        visibleApps: new MemoryVisibleApps(appsListing([], 401)),
        fetch: unusedFetch,
      })(groupJob(), memoryIngest().context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_TOKEN_REJECTED"]);
  });

  it("marks the credential as forbidden when Adjust answers the app list with 403", async () => {
    const credentials = new MemoryCredentials();
    const error = await rejection(
      createAdjustPullHandler({
        credentials,
        visibleApps: new MemoryVisibleApps(appsListing([], 403)),
        fetch: unusedFetch,
      })(groupJob(), memoryIngest().context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_FORBIDDEN"]);
  });

  it("lists the apps once for two jobs within the list's lifetime", async () => {
    const listing = appsListing(APPS);
    const visibleApps = new MemoryVisibleApps(listing);
    const handler = createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: reportingFetch(),
    });
    await handler(groupJob(APPS.slice(0, 2)), memoryIngest().context());
    await handler(groupJob(APPS.slice(2)), memoryIngest().context());

    expect(listing).toHaveBeenCalledTimes(1);
    expect(await visibleApps.visible(API_TOKEN_KEY, "fixture-adjust-api-token")).toEqual(new Set(APPS));
  });

  it("leaves an app remembered as refused in skippedRefused, not notVisible", async () => {
    const refusedApps = new MemoryRefusedApps();
    await refusedApps.remember(API_TOKEN_KEY, ["app-token-c"]);
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      refusedApps,
      visibleApps: new MemoryVisibleApps(appsListing(["app-token-a", "app-token-b"])),
      fetch: reportingFetch(),
    })(groupJob(), memoryIngest().context());

    expect(result).toMatchObject({
      appTokens: ["app-token-a", "app-token-b"],
      skippedRefused: ["app-token-c"],
      notVisible: ["app-token-d"],
    });
  });
});

describe("createAdjustPullHandler confirms an app a group call returned no rows for", () => {
  const GROUP_ID = "apps-99aabbccddeeff00";
  const APPS = ["app-token-a", "app-token-b", "app-token-c", "app-token-d"];
  const API_TOKEN = "fixture-adjust-api-token";
  const MINUTE_MS = 60 * 1000;

  function groupJob(accountIds: string[] = APPS): PullJobData {
    return job({ accountId: GROUP_ID, accountIds });
  }

  // A list cached `ageMs` before the pull runs, as an earlier pull of the tick would have left it.
  async function cachedList(listing: FetchMock, ageMs: number): Promise<MemoryVisibleApps> {
    let at = Date.parse("2026-12-23T03:00:00Z");
    const visibleApps = new MemoryVisibleApps(listing, 15 * MINUTE_MS, () => at);
    await visibleApps.visible(credentialKeyOf(API_TOKEN), API_TOKEN);
    at += ageMs;
    return visibleApps;
  }

  function accountsIngested(ingest: ReturnType<typeof memoryIngest>): string[] {
    return [...new Set(ingest.messages.map((message) => message.account_id))].sort();
  }

  it("publishes nothing for an app revoked since the list was cached, once a fresh list drops it", async () => {
    const listing = appsListings(APPS, ["app-token-a", "app-token-b", "app-token-d"]);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const ingest = memoryIngest();
    const fetchMock = reportingFetch({}, {}, ["app-token-c"]);
    const result = await createAdjustPullHandler({ credentials, refusedApps, visibleApps, fetch: fetchMock })(
      groupJob(),
      ingest.context(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(listing).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      appTokens: ["app-token-a", "app-token-b", "app-token-d"],
      rejected: [],
      notVisible: ["app-token-c"],
      calls: 1,
      published: 3 * 3 * 2,
    });
    expect(accountsIngested(ingest)).toEqual(["app-token-a", "app-token-b", "app-token-d"]);
    expect(credentials.rejected).toEqual([]);
    expect(refusedApps.expiresAt.size).toBe(0);
  });

  it("publishes the empty days of an app the fresh list still shows: a day without rows is valid", async () => {
    const listing = appsListings(APPS, APPS);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: reportingFetch({}, {}, ["app-token-c"]),
    })(groupJob(), ingest.context());

    expect(listing).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ appTokens: APPS, notVisible: [], published: 4 * 3 * 2 });
    const empty = ingest.messages.find((message) => message.account_id === "app-token-c");
    expect(empty ? JSON.parse(ingest.payloadOf(empty)) : null).toEqual({ rows: [] });
  });

  it("trusts a cached list younger than the minimum age instead of listing again", async () => {
    const listing = appsListings(APPS, ["app-token-a"]);
    const visibleApps = await cachedList(listing, 30 * 1000);
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: reportingFetch({}, {}, ["app-token-c"]),
    })(groupJob(), memoryIngest().context());

    expect(listing).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ appTokens: APPS, notVisible: [] });
  });

  it("lists no more when every app of the group came back with rows", async () => {
    const listing = appsListings(APPS, []);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: reportingFetch(),
    })(groupJob(), memoryIngest().context());

    expect(listing).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ appTokens: APPS, notVisible: [] });
  });

  it("lists no more for a call that asked for a single app, which Adjust cannot drop silently", async () => {
    const listing = appsListings([ANDROID_TOKEN], []);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: jsonFetch({ rows: [] }),
    })(job(), ingest.context());

    expect(listing).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ appTokens: [ANDROID_TOKEN], notVisible: [], published: 6 });
  });

  it("lists no more for an app read alone after its group was split", async () => {
    const listing = appsListings(APPS, []);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const pair = ["app-token-a", "app-token-b"];
    // The pair is refused as a whole; asked alone, app-token-a answers with no rows and app-token-b is refused.
    const fetchMock = jest.fn((url: string) => {
      const asked = new URL(url).searchParams.get("app_token__in");
      const status = asked === "app-token-a" ? 200 : 403;
      return Promise.resolve(new Response(status === 200 ? '{"rows":[]}' : "{}", { status }));
    });
    const result = await createAdjustPullHandler({
      credentials: new MemoryCredentials(),
      visibleApps,
      fetch: fetchMock,
    })(groupJob(pair), memoryIngest().context());

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(listing).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ appTokens: ["app-token-a"], rejected: ["app-token-b"], notVisible: [] });
  });

  it("throws so the job retries, publishing nothing, when the fresh list cannot be read", async () => {
    const listing = appsListings(APPS, 503);
    const visibleApps = await cachedList(listing, 5 * MINUTE_MS);
    const credentials = new MemoryCredentials();
    const ingest = memoryIngest();
    const error = await rejection(
      createAdjustPullHandler({ credentials, visibleApps, fetch: reportingFetch({}, {}, ["app-token-c"]) })(
        groupJob(),
        ingest.context(),
      ),
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(error).not.toBeInstanceOf(RateLimitedError);
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });
});

describe("createAdjustPullHandler an app Adjust says it cannot read", () => {
  it("rejects a single app answered 400 'Invalid app tokens' as an app refusal, not a bad request", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials,
      refusedApps,
      fetch: jsonFetch(INVALID_APP_TOKENS_BODY, 400),
    })(job(), ingest.context());

    expect(result).toMatchObject({ appTokens: [], rejected: [ANDROID_TOKEN], calls: 1, published: 0 });
    expect(await refusedApps.refused(credentialKeyOf("fixture-adjust-api-token"), [ANDROID_TOKEN])).toEqual(
      new Set([ANDROID_TOKEN]),
    );
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });

  it("splits a group of only unreadable apps down to each app and remembers them all", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const apps = ["app-token-a", "app-token-b"];
    const fetchMock = reportingFetch({}, {}, apps);
    const result = await createAdjustPullHandler({ credentials, refusedApps, fetch: fetchMock })(
      job({ accountId: "apps-0000000000000001", accountIds: apps }),
      memoryIngest().context(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ appTokens: [], rejected: apps, calls: 3 });
    expect(await refusedApps.refused(credentialKeyOf("fixture-adjust-api-token"), apps)).toEqual(new Set(apps));
    expect(credentials.rejected).toEqual([]);
  });
});

describe("createAdjustPullHandler tells an app Adjust forbids from a token it rejects", () => {
  const API_TOKEN_KEY = credentialKeyOf("fixture-adjust-api-token");
  const PAIR = [ANDROID_TOKEN, IOS_TOKEN];

  function pairJob(): PullJobData {
    return job({ accountId: "apps-0000000000000002", accountIds: PAIR });
  }

  it("takes a 403 on a single app as a refusal of that app once the same token listed the apps", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const ingest = memoryIngest();
    const result = await createAdjustPullHandler({
      credentials,
      refusedApps,
      visibleApps: new MemoryVisibleApps(appsListing([ANDROID_TOKEN])),
      fetch: jsonFetch({}, 403),
    })(job(), ingest.context());

    expect(result).toMatchObject({ appTokens: [], rejected: [ANDROID_TOKEN], calls: 1, published: 0 });
    expect(await refusedApps.refused(API_TOKEN_KEY, [ANDROID_TOKEN])).toEqual(new Set([ANDROID_TOKEN]));
    expect(ingest.messages).toEqual([]);
    expect(credentials.rejected).toEqual([]);
  });

  it("still marks the credential for a 403 on a single app when no app list was read", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const error = await rejection(
      createAdjustPullHandler({ credentials, refusedApps, fetch: jsonFetch({}, 403) })(job(), memoryIngest().context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_FORBIDDEN"]);
    expect(refusedApps.expiresAt.size).toBe(0);
  });

  it("marks the credential for a 401 on a single app even after the apps were listed", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const error = await rejection(
      createAdjustPullHandler({
        credentials,
        refusedApps,
        visibleApps: new MemoryVisibleApps(appsListing([ANDROID_TOKEN])),
        fetch: jsonFetch({}, 401),
      })(job(), memoryIngest().context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_TOKEN_REJECTED"]);
    expect(refusedApps.expiresAt.size).toBe(0);
  });

  it("splits a group whose every app gets 403 down to each app and refuses each, keeping the credential", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const fetchMock = reportingFetch({}, { [ANDROID_TOKEN]: 403, [IOS_TOKEN]: 403 });
    const result = await createAdjustPullHandler({
      credentials,
      refusedApps,
      visibleApps: new MemoryVisibleApps(appsListing(PAIR)),
      fetch: fetchMock,
    })(pairJob(), memoryIngest().context());

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ appTokens: [], rejected: PAIR, calls: 3 });
    expect(await refusedApps.refused(API_TOKEN_KEY, PAIR)).toEqual(new Set(PAIR));
    expect(credentials.rejected).toEqual([]);
  });

  it("throws and marks the credential when the last app of a refused group gets 401", async () => {
    const credentials = new MemoryCredentials();
    const refusedApps = new MemoryRefusedApps();
    const error = await rejection(
      createAdjustPullHandler({
        credentials,
        refusedApps,
        visibleApps: new MemoryVisibleApps(appsListing(PAIR)),
        fetch: reportingFetch({ [PAIR.join(",")]: 403, [ANDROID_TOKEN]: 403, [IOS_TOKEN]: 401 }),
      })(pairJob(), memoryIngest().context()),
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(credentials.rejected).toEqual(["ADJUST_TOKEN_REJECTED"]);
    expect(refusedApps.expiresAt.size).toBe(0);
  });
});
