import { planTierJobs } from "./tiers";
import { pullJobDataSchema } from "../runtime/pull-processor";
import { account } from "./testing/fixtures";

const meta = account("meta", "101");
const google = account("google", "202");
const today = "2026-12-13";

describe("planTierJobs", () => {
  it("pushes the delivery of T-0 to T-2 for every tracked account on the hot tier (15 minutes)", () => {
    const jobs = planTierJobs("delivery-hot", [meta, google], today);
    expect(jobs).toHaveLength(6);
    expect(jobs.every((job) => job.queue === "delivery-hot")).toBe(true);
    expect(jobs.filter((job) => job.data.platform === "meta").map((job) => job.data.date)).toEqual([
      "2026-12-13",
      "2026-12-12",
      "2026-12-11",
    ]);
    expect(jobs[0]?.data).toEqual({
      platform: "meta",
      accountId: "101",
      date: "2026-12-13",
      kind: "delivery",
      tier: "hot",
      granularity: "hourly",
    });
  });

  it("pushes the delivery of T-3 to T-7 on the stabilization tier (4 hours)", () => {
    const jobs = planTierJobs("delivery-stabilize", [meta], today);
    expect(jobs.map((job) => job.data.date)).toEqual([
      "2026-12-10",
      "2026-12-09",
      "2026-12-08",
      "2026-12-07",
      "2026-12-06",
    ]);
    expect(jobs.every((job) => job.queue === "delivery-stabilize" && job.data.tier === "stabilization")).toBe(true);
  });

  it("pushes one structure sync for today per account (1 hour)", () => {
    const jobs = planTierJobs("structure-sync", [meta, google], today);
    expect(jobs.map((job) => job.data)).toEqual([
      { platform: "meta", accountId: "101", date: today, kind: "structure" },
      { platform: "google", accountId: "202", date: today, kind: "structure" },
    ]);
  });

  it("gives each job a dedupe id so a backed-up queue never holds the same pull twice", () => {
    const ids = [
      ...planTierJobs("delivery-hot", [meta], today),
      ...planTierJobs("delivery-stabilize", [meta], today),
      ...planTierJobs("structure-sync", [meta], today),
    ].map((job) => job.dedupeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(planTierJobs("delivery-hot", [meta], today).map((job) => job.dedupeId)).toEqual(
      planTierJobs("delivery-hot", [meta], today).map((job) => job.dedupeId),
    );
  });

  it("builds job data the pull processor accepts", () => {
    for (const queue of ["delivery-hot", "delivery-stabilize", "structure-sync"] as const) {
      for (const job of planTierJobs(queue, [meta, google], today)) {
        expect(pullJobDataSchema.safeParse(job.data).success).toBe(true);
      }
    }
  });

  it("plans nothing without tracked accounts", () => {
    expect(planTierJobs("delivery-hot", [], today)).toEqual([]);
  });
});
