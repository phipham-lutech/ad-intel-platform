import {
  cohortDaysOf,
  planCohortMaturity,
  planMmpHot,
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
  it("pulls T-7..T-0 with one cohort job per app and an extra skan job for iOS only", () => {
    const pulls = planMmpHot([ANDROID, IOS], NOW);
    expect(pulls.map((pull) => [pull.data.accountId, pull.data.kind])).toEqual([
      ["tokandroid", "cohort"],
      ["tokios", "cohort"],
      ["tokios", "skan"],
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

  it("gives every job an id without a colon, unique inside one UTC+7 hour and different in the next", () => {
    const ids = (pulls: PlannedPull[]): string[] => pulls.map((pull) => pull.jobId);
    const first = ids(planMmpHot([ANDROID, IOS], NOW));
    const sameHour = ids(planMmpHot([ANDROID, IOS], new Date("2026-12-13T05:59:00Z")));
    const nextHour = ids(planMmpHot([ANDROID, IOS], new Date("2026-12-13T06:00:00Z")));
    expect(new Set(first).size).toBe(first.length);
    expect(sameHour).toEqual(first);
    expect(nextHour.some((id) => first.includes(id))).toBe(false);
    for (const id of first) {
      expect(id).not.toContain(":");
    }
  });

  it("rewrites characters BullMQ does not accept in a job id", () => {
    const odd: AdjustTrackedApp = { ...ANDROID, appToken: "tok:with colon" };
    expect(planMmpHot([odd], NOW)[0]?.jobId).toBe("adjust-mmp-hot-tok_with_colon-cohort-2026-12-13T12");
  });

  it("plans nothing without tracked apps", () => {
    expect(planMmpHot([], NOW)).toEqual([]);
  });
});

describe("planCohortMaturity", () => {
  it("covers install days T-8..D_max with one cohort pull per app", () => {
    const plan = required(planCohortMaturity([ANDROID, IOS], NOW, 60));
    expect(plan.installDates).toEqual({ from: "2026-10-14", to: "2026-12-05" });
    expect(plan.batchDate).toBe("2026-12-13");
    expect(plan.pulls.map((pull) => pull.data)).toEqual([
      {
        platform: "adjust",
        accountId: "tokandroid",
        date: "2026-12-05",
        fromDate: "2026-10-14",
        kind: "cohort",
        profile: "cohort_maturity",
      },
      {
        platform: "adjust",
        accountId: "tokios",
        date: "2026-12-05",
        fromDate: "2026-10-14",
        kind: "cohort",
        profile: "cohort_maturity",
      },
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
