import {
  cohortDaysOf,
  countryBackfillRange,
  groupAccountId,
  groupApps,
  planCohortMaturity,
  planCohortMaturityCountry,
  planCountryBackfill,
  planMmpHot,
  planMmpHotCountry,
  planMmpToday,
  sliceRange,
  type AdjustTrackedApp,
  type CohortBatchPlan,
} from "./plan";

const NOW = new Date("2026-12-13T05:20:00Z");

const ANDROID: AdjustTrackedApp = {
  appId: "11111111-1111-4111-8111-111111111111",
  appToken: "tokandroid",
  os: "android",
};
const IOS: AdjustTrackedApp = { appId: "22222222-2222-4222-8222-222222222222", appToken: "tokios", os: "ios" };

function required<T>(value: T | null): T {
  if (value === null) {
    throw new Error("expected a plan");
  }
  return value;
}

describe("planMmpToday", () => {
  const onHour = new Date("2026-12-13T05:00:00Z"); // 12:00 UTC+7
  const quarterPast = new Date("2026-12-13T05:15:00Z");

  const reads = (now: Date, scheduledAt?: Date) =>
    planMmpToday([ANDROID, IOS], now, scheduledAt).map(({ data }) => [data.kind, data.fromDate, data.date]);
  const TODAY_READS = [
    ["cohort", "2026-12-13", "2026-12-13"],
    ["cohort_country", "2026-12-13", "2026-12-13"],
  ];
  const HOURLY_READS = [...TODAY_READS, ["cohort", "2026-12-06", "2026-12-12"]];

  it("reads today in total, then by country, and T-7..T-1 last on the first tick of an hour", () => {
    expect(reads(onHour)).toEqual(HOURLY_READS);
    expect(planMmpToday([ANDROID, IOS], onHour)[0]?.data).toEqual({
      platform: "adjust",
      accountId: groupAccountId(["tokandroid", "tokios"]),
      accountIds: ["tokandroid", "tokios"],
      kind: "cohort",
      profile: "mmp_hot",
      fromDate: "2026-12-13",
      date: "2026-12-13",
    });
  });

  it("reads today only on the other ticks of the hour", () => {
    for (const now of [quarterPast, NOW, new Date("2026-12-13T05:59:59Z")]) {
      expect(reads(now)).toEqual(TODAY_READS);
    }
  });

  it("judges the first tick of the hour by its scheduled slot, so a tick run late still reads T-7..T-1", () => {
    const ranLate = new Date("2026-12-13T05:17:00Z");
    expect(reads(ranLate, onHour)).toEqual(HOURLY_READS);
    expect(reads(ranLate, quarterPast)).toEqual(TODAY_READS);
    // The last tick of an hour that ran past it took the next hour's first slot.
    const pastTheHour = new Date("2026-12-13T06:02:00Z");
    const lastQuarter = new Date("2026-12-13T05:45:00Z");
    expect(reads(pastTheHour, lastQuarter)).toEqual(HOURLY_READS);
  });

  it("gives every pull of a tick its own job id, also when today and the older days read the same apps", () => {
    for (const apps of [[ANDROID], [ANDROID, IOS]]) {
      const pulls = planMmpToday(apps, onHour);
      expect(new Set(pulls.map((pull) => pull.data.accountId)).size).toBe(1);
      expect(new Set(pulls.map((pull) => pull.jobId)).size).toBe(3);
    }
  });

  it("puts 8 apps in one by-country call, so today by country stays within the measured size", () => {
    const apps = Array.from({ length: 30 }, (_, index) => ({ ...ANDROID, appToken: `tok${String(index)}` }));
    const country = planMmpToday(apps, onHour).filter((pull) => pull.data.kind === "cohort_country");
    expect(country.map((pull) => pull.data.accountIds.length)).toEqual([8, 8, 8, 6]);
  });

  it("gives a new job id in every 15 minute slot and the same id twice in one slot", () => {
    const id = (now: Date) => planMmpToday([ANDROID], now)[0]?.jobId;
    expect(id(onHour)).toBe(id(new Date("2026-12-13T05:14:59Z")));
    expect(id(onHour)).not.toBe(id(quarterPast));
    expect(id(quarterPast)).toBe(id(new Date("2026-12-13T05:29:59Z")));
    expect(id(onHour)).not.toContain(":");
  });

  it("puts more apps in a call for today than in one for the older days", () => {
    const apps = Array.from({ length: 30 }, (_, index) => ({
      ...ANDROID,
      appToken: `tok${String(index).padStart(2, "0")}`,
    }));
    const cohortSizes = (now: Date) =>
      planMmpToday(apps, now)
        .filter((pull) => pull.data.kind === "cohort")
        .map((pull) => pull.data.accountIds.length);
    expect(cohortSizes(onHour)).toEqual([30, 11, 11, 8]);
    expect(cohortSizes(quarterPast)).toEqual([30]);
  });

  it("rewrites characters BullMQ does not accept in a job id", () => {
    const odd: AdjustTrackedApp = { ...ANDROID, appToken: "tok:with colon" };
    expect(planMmpToday([odd], NOW)[0]?.jobId).toBe("adjust-mmp-today-tok_with_colon-cohort-2026-12-13T1215");
  });

  it("plans nothing without tracked apps", () => {
    expect(planMmpToday([], NOW)).toEqual([]);
  });
});

describe("planMmpHot", () => {
  it("pulls SKAN of the iOS apps and the cohort by country of every app over T-7..T-0, once an hour", () => {
    const pulls = planMmpHot([ANDROID, IOS], NOW);
    expect(pulls.map((pull) => [pull.data.kind, pull.data.accountIds])).toEqual([
      ["skan", ["tokios"]],
      ["cohort_country", ["tokandroid"]],
      ["cohort_country", ["tokios"]],
    ]);
    for (const pull of pulls) {
      expect(pull.data).toMatchObject({
        platform: "adjust",
        profile: "mmp_hot",
        fromDate: "2026-12-06",
        date: "2026-12-13",
      });
    }
    expect(pulls[0]?.jobId).toBe("adjust-mmp-hot-tokios-skan-2026-12-13T12");
  });

  it("keeps the job ids for the whole UTC+7 hour and changes them in the next", () => {
    const ids = (at: string): string[] => planMmpHot([ANDROID, IOS], new Date(at)).map((pull) => pull.jobId);
    const first = ids("2026-12-13T05:00:00Z");
    expect(new Set(first).size).toBe(first.length);
    expect(ids("2026-12-13T05:59:59Z")).toEqual(first);
    expect(ids("2026-12-13T06:00:00Z").some((id) => first.includes(id))).toBe(false);
    for (const id of first) {
      expect(id).not.toContain(":");
    }
  });

  it("plans no SKAN without an iOS app and nothing without tracked apps", () => {
    expect(planMmpHot([ANDROID], NOW).map((pull) => pull.data.kind)).toEqual(["cohort_country"]);
    expect(planMmpHot([], NOW)).toEqual([]);
  });
});

describe("planCohortMaturity", () => {
  it("covers install days T-8..D_max with one cohort pull per app: 53 days fill the app-day budget of one call", () => {
    const plan = required(planCohortMaturity([ANDROID, IOS], NOW, 60));
    expect(plan.installDates).toEqual({ from: "2026-10-14", to: "2026-12-05" });
    expect(plan.batchDate).toBe("2026-12-13");
    expect(plan.pulls).toEqual(
      ["tokandroid", "tokios"].map((token) => ({
        jobId: `adjust-cohort-maturity-${token}-2026-12-13`,
        data: {
          platform: "adjust",
          accountId: token,
          accountIds: [token],
          date: "2026-12-05",
          fromDate: "2026-10-14",
          kind: "cohort",
          profile: "cohort_maturity",
        },
      })),
    );
  });

  it("reads several apps in one call when a shorter D_max leaves room in the budget", () => {
    const plan = required(planCohortMaturity([ANDROID, IOS], NOW, 30));
    const groupId = groupAccountId(["tokandroid", "tokios"]);
    expect(plan.pulls.map((pull) => [pull.jobId, pull.data.accountIds])).toEqual([
      [`adjust-cohort-maturity-${groupId}-2026-12-13`, ["tokandroid", "tokios"]],
    ]);
  });

  it("keeps the token as the account and in the job id of a group of one app", () => {
    const plan = required(planCohortMaturity([ANDROID], NOW, 60));
    expect(plan.pulls.map((pull) => [pull.jobId, pull.data.accountId, pull.data.accountIds])).toEqual([
      ["adjust-cohort-maturity-tokandroid-2026-12-13", "tokandroid", ["tokandroid"]],
    ]);
  });

  it("follows cohort_max_window_days", () => {
    expect(required(planCohortMaturity([ANDROID], NOW, 10)).installDates).toEqual({
      from: "2026-12-03",
      to: "2026-12-05",
    });
    expect(required(planCohortMaturity([ANDROID], NOW, 8)).installDates).toEqual({
      from: "2026-12-05",
      to: "2026-12-05",
    });
  });

  it("plans nothing when the window ends before T-8 or there is no app", () => {
    expect(planCohortMaturity([ANDROID], NOW, 7)).toBeNull();
    expect(planCohortMaturity([], NOW, 60)).toBeNull();
  });

  it("keys the batch by UTC+7 day: a second tick the same day collides, the next day does not", () => {
    const plan: CohortBatchPlan = required(planCohortMaturity([ANDROID], NOW, 60));
    const again = required(planCohortMaturity([ANDROID], new Date("2026-12-13T09:00:00Z"), 60));
    const tomorrow = required(planCohortMaturity([ANDROID], new Date("2026-12-14T05:00:00Z"), 60));
    expect(again.parentJobId).toBe(plan.parentJobId);
    expect(again.pulls.map((pull) => pull.jobId)).toEqual(plan.pulls.map((pull) => pull.jobId));
    expect(tomorrow.parentJobId).not.toBe(plan.parentJobId);
    expect(tomorrow.pulls.some((pull) => plan.pulls.some((other) => other.jobId === pull.jobId))).toBe(false);
  });

  it("runs the 02:00 UTC+7 cron on the day it fires, not on the UTC day before", () => {
    const atTwo = new Date("2026-12-12T19:00:00Z");
    expect(required(planCohortMaturity([ANDROID], atTwo, 60)).batchDate).toBe("2026-12-13");
  });

  it("lists the apps of the batch for the completion job", () => {
    const plan = required(planCohortMaturity([ANDROID, IOS], NOW, 60));
    expect(plan.apps).toEqual([
      { appId: ANDROID.appId, appToken: "tokandroid" },
      { appId: IOS.appId, appToken: "tokios" },
    ]);
  });
});

describe("cohortDaysOf", () => {
  it("asks mmp_hot for D0, D1, D3, D7 and cohort_maturity for every Cohort Age", () => {
    expect(cohortDaysOf("mmp_hot")).toEqual([0, 1, 3, 7]);
    expect(cohortDaysOf("cohort_maturity")).toEqual([0, 1, 3, 7, 14, 30]);
  });
});

describe("by-country pulls", () => {
  it("reads T-7..T-0 by country once per UTC+7 hour for every app", () => {
    const pulls = planMmpHotCountry([ANDROID, IOS], NOW);
    expect(pulls.map((pull) => pull.data)).toEqual([
      {
        platform: "adjust",
        accountId: "tokandroid",
        accountIds: ["tokandroid"],
        date: "2026-12-13",
        fromDate: "2026-12-06",
        kind: "cohort_country",
        profile: "mmp_hot",
      },
      {
        platform: "adjust",
        accountId: "tokios",
        accountIds: ["tokios"],
        date: "2026-12-13",
        fromDate: "2026-12-06",
        kind: "cohort_country",
        profile: "mmp_hot",
      },
    ]);
    const ids = (at: string): string[] => planMmpHotCountry([ANDROID], new Date(at)).map((pull) => pull.jobId);
    expect(ids("2026-12-13T05:59:59Z")).toEqual(ids("2026-12-13T05:00:00Z"));
    expect(ids("2026-12-13T06:00:00Z")).not.toEqual(ids("2026-12-13T05:59:59Z"));
    expect(planMmpToday([ANDROID], NOW).some((pull) => ids("2026-12-13T05:20:00Z").includes(pull.jobId))).toBe(false);
  });

  it("reads T-8..D_max by country once per UTC+7 day in slices of 7 days, apart from the batch", () => {
    const pulls = planCohortMaturityCountry([ANDROID], NOW, 60);
    const slices = [
      ["2026-11-29", "2026-12-05"],
      ["2026-11-22", "2026-11-28"],
      ["2026-11-15", "2026-11-21"],
      ["2026-11-08", "2026-11-14"],
      ["2026-11-01", "2026-11-07"],
      ["2026-10-25", "2026-10-31"],
      ["2026-10-18", "2026-10-24"],
      ["2026-10-14", "2026-10-17"],
    ];
    expect(pulls.map((pull) => [pull.data.fromDate, pull.data.date])).toEqual(slices);
    expect(
      pulls.every(
        (pull) =>
          pull.data.accountId === "tokandroid" &&
          pull.data.accountIds.join() === "tokandroid" &&
          pull.data.kind === "cohort_country" &&
          pull.data.profile === "cohort_maturity",
      ),
    ).toBe(true);
    expect(pulls.map((pull) => pull.jobId)).toEqual(
      slices.map(([from]) => `adjust-cohort-maturity-tokandroid-cohort_country-2026-12-13-${String(from)}`),
    );
    const batch = required(planCohortMaturity([ANDROID], NOW, 60));
    expect(batch.pulls.some((pull) => pulls.some((country) => country.jobId === pull.jobId))).toBe(false);
    expect(planCohortMaturityCountry([ANDROID], NOW, 7)).toEqual([]);
  });

  it("backfills the install days between D_max and 60 days back in slices, once a day at most", () => {
    const range = countryBackfillRange(NOW, 30);
    expect(range).toEqual({ from: "2026-10-14", to: "2026-11-12" });
    expect(countryBackfillRange(NOW, 60)).toBeNull();
    const pulls = planCountryBackfill([IOS], { from: "2026-10-14", to: "2026-11-12" }, NOW);
    expect(pulls.map((pull) => pull.data)).toEqual(
      [
        ["2026-11-06", "2026-11-12"],
        ["2026-10-30", "2026-11-05"],
        ["2026-10-23", "2026-10-29"],
        ["2026-10-16", "2026-10-22"],
        ["2026-10-14", "2026-10-15"],
      ].map(([fromDate, date]) => ({
        platform: "adjust",
        accountId: "tokios",
        accountIds: ["tokios"],
        date,
        fromDate,
        kind: "cohort_country",
        profile: "backfill",
      })),
    );
    expect(pulls.map((pull) => pull.jobId)).toEqual(
      ["2026-11-06", "2026-10-30", "2026-10-23", "2026-10-16", "2026-10-14"].map(
        (from) => `adjust-country-backfill-tokios-2026-12-13-${from}`,
      ),
    );
  });

  it("reads every Cohort Age for a backfill", () => {
    expect(cohortDaysOf("backfill")).toEqual([0, 1, 3, 7, 14, 30]);
  });
});

describe("sliceRange", () => {
  it("keeps a short range whole and cuts a long one into slices of at most the size, newest first", () => {
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-07" })).toEqual([{ from: "2026-12-01", to: "2026-12-07" }]);
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-01" })).toEqual([{ from: "2026-12-01", to: "2026-12-01" }]);
    const fortnight = { from: "2026-12-01", to: "2026-12-14" };
    expect(sliceRange(fortnight, 14)).toEqual([fortnight]);
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-15" })).toEqual([
      { from: "2026-12-09", to: "2026-12-15" },
      { from: "2026-12-02", to: "2026-12-08" },
      { from: "2026-12-01", to: "2026-12-01" },
    ]);
  });

  it("gives nothing for a reversed range", () => {
    expect(sliceRange({ from: "2026-12-05", to: "2026-12-01" })).toEqual([]);
  });
});

describe("groupApps", () => {
  const apps = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ appToken: `tok${String(index).padStart(3, "0")}` }));

  it("fits as many apps as the app-day budget of the kind allows, capped per call", () => {
    expect(groupApps(apps(285), "cohort", 1).map((group) => group.length)).toEqual([50, 50, 50, 50, 50, 35]);
    expect(groupApps(apps(285), "cohort", 8)).toHaveLength(29);
    expect(groupApps(apps(285), "cohort", 8)[0]).toHaveLength(10);
    expect(groupApps(apps(285), "cohort", 53)[0]).toHaveLength(1);
    expect(groupApps(apps(12), "skan", 8).map((group) => group.length)).toEqual([12]);
    expect(groupApps(apps(3), "cohort_country", 8).map((group) => group.length)).toEqual([1, 1, 1]);
    expect(groupApps(apps(3), "cohort_country", 7).map((group) => group.length)).toEqual([1, 1, 1]);
  });

  it("sorts by token so the same apps always form the same groups", () => {
    const shuffled = [...apps(30)].reverse();
    expect(groupApps(shuffled, "cohort", 8)).toEqual(groupApps(apps(30), "cohort", 8));
  });

  it("gives no group for no app", () => {
    expect(groupApps([], "cohort", 8)).toEqual([]);
  });
});

describe("groupAccountId", () => {
  it("is the token itself for one app and a stable id without a colon for several", () => {
    expect(groupAccountId(["tok_a"])).toBe("tok_a");
    const id = groupAccountId(["tok_b", "tok_a"]);
    expect(id).toBe(groupAccountId(["tok_a", "tok_b"]));
    expect(id).toMatch(/^apps-[0-9a-f]{16}$/);
  });
});
