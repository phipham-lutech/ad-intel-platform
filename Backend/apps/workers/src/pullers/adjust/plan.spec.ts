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
  sliceRange,
  type AdjustTrackedApp,
  type CohortBatchPlan,
  type PlannedPull,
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

describe("planMmpHot", () => {
  it("pulls T-7..T-0 with one cohort job for the app group and an extra skan job for the iOS apps only", () => {
    const pulls = planMmpHot([ANDROID, IOS], NOW);
    expect(pulls.map((pull) => [pull.data.accountId, pull.data.accountIds, pull.data.kind])).toEqual([
      [groupAccountId(["tokandroid", "tokios"]), ["tokandroid", "tokios"], "cohort"],
      ["tokios", ["tokios"], "skan"],
    ]);
    for (const pull of pulls) {
      expect(pull.data).toMatchObject({
        platform: "adjust",
        profile: "mmp_hot",
        fromDate: "2026-12-06",
        date: "2026-12-13",
      });
    }
  });

  it("gives every job an id without a colon, unique inside one 15 minute slot and different in the next", () => {
    const ids = (pulls: PlannedPull[]): string[] => pulls.map((pull) => pull.jobId);
    const first = ids(planMmpHot([ANDROID, IOS], NOW));
    const sameSlot = ids(planMmpHot([ANDROID, IOS], new Date("2026-12-13T05:29:59Z")));
    const nextSlot = ids(planMmpHot([ANDROID, IOS], new Date("2026-12-13T05:30:00Z")));
    expect(new Set(first).size).toBe(first.length);
    expect(sameSlot).toEqual(first);
    expect(nextSlot.some((id) => first.includes(id))).toBe(false);
    for (const id of first) {
      expect(id).not.toContain(":");
    }
  });

  it("rewrites characters BullMQ does not accept in a job id", () => {
    const odd: AdjustTrackedApp = { ...ANDROID, appToken: "tok:with colon" };
    expect(planMmpHot([odd], NOW)[0]?.jobId).toBe("adjust-mmp-hot-tok_with_colon-cohort-2026-12-13T1215");
  });

  it("plans nothing without tracked apps", () => {
    expect(planMmpHot([], NOW)).toEqual([]);
  });
});

describe("planCohortMaturity", () => {
  it("covers install days T-8..D_max with one cohort pull per app group", () => {
    const plan = required(planCohortMaturity([ANDROID, IOS], NOW, 60));
    expect(plan.installDates).toEqual({ from: "2026-10-14", to: "2026-12-05" });
    expect(plan.batchDate).toBe("2026-12-13");
    const groupId = groupAccountId(["tokandroid", "tokios"]);
    expect(plan.pulls).toEqual([
      {
        jobId: `adjust-cohort-maturity-${groupId}-2026-12-13`,
        data: {
          platform: "adjust",
          accountId: groupId,
          accountIds: ["tokandroid", "tokios"],
          date: "2026-12-05",
          fromDate: "2026-10-14",
          kind: "cohort",
          profile: "cohort_maturity",
        },
      },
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
    expect(planMmpHot([ANDROID], NOW).some((pull) => ids("2026-12-13T05:20:00Z").includes(pull.jobId))).toBe(false);
  });

  it("reads T-8..D_max by country once per UTC+7 day in slices of 14 days, apart from the batch", () => {
    const pulls = planCohortMaturityCountry([ANDROID], NOW, 60);
    expect(pulls.map((pull) => [pull.data.fromDate, pull.data.date])).toEqual([
      ["2026-11-22", "2026-12-05"],
      ["2026-11-08", "2026-11-21"],
      ["2026-10-25", "2026-11-07"],
      ["2026-10-14", "2026-10-24"],
    ]);
    expect(
      pulls.every(
        (pull) =>
          pull.data.accountId === "tokandroid" &&
          pull.data.accountIds.join() === "tokandroid" &&
          pull.data.kind === "cohort_country" &&
          pull.data.profile === "cohort_maturity",
      ),
    ).toBe(true);
    expect(pulls.map((pull) => pull.jobId)).toEqual([
      "adjust-cohort-maturity-tokandroid-cohort_country-2026-12-13-2026-11-22",
      "adjust-cohort-maturity-tokandroid-cohort_country-2026-12-13-2026-11-08",
      "adjust-cohort-maturity-tokandroid-cohort_country-2026-12-13-2026-10-25",
      "adjust-cohort-maturity-tokandroid-cohort_country-2026-12-13-2026-10-14",
    ]);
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
        ["2026-10-30", "2026-11-12"],
        ["2026-10-16", "2026-10-29"],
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
    expect(pulls.map((pull) => pull.jobId)).toEqual([
      "adjust-country-backfill-tokios-2026-12-13-2026-10-30",
      "adjust-country-backfill-tokios-2026-12-13-2026-10-16",
      "adjust-country-backfill-tokios-2026-12-13-2026-10-14",
    ]);
  });

  it("reads every Cohort Age for a backfill", () => {
    expect(cohortDaysOf("backfill")).toEqual([0, 1, 3, 7, 14, 30]);
  });
});

describe("sliceRange", () => {
  it("keeps a short range whole and cuts a long one into slices of at most the size, newest first", () => {
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-14" })).toEqual([{ from: "2026-12-01", to: "2026-12-14" }]);
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-01" })).toEqual([{ from: "2026-12-01", to: "2026-12-01" }]);
    expect(sliceRange({ from: "2026-12-01", to: "2026-12-15" }, 7)).toEqual([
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
    expect(groupApps(apps(285), "cohort", 8)).toHaveLength(15);
    expect(groupApps(apps(285), "cohort", 53)[0]).toHaveLength(3);
    expect(groupApps(apps(3), "cohort_country", 8).map((group) => group.length)).toEqual([1, 1, 1]);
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
