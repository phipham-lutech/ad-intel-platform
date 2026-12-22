import { planTierJobs, tierCarriesCountry, tierCarriesIdle } from "./tiers";
import { pullJobDataSchema } from "../runtime/pull-processor";
import { account } from "./testing/fixtures";

const meta = account("meta", "101");
const google = account("google", "202");
const today = "2026-12-13";

describe("planTierJobs", () => {
  it("pushes the delivery of T-0 to T-7 for every tracked account on the hot tier (15 minutes)", () => {
    const jobs = planTierJobs("delivery-hot", [meta, google], today);
    expect(jobs).toHaveLength(16);
    expect(jobs.every((job) => job.queue === "delivery-hot")).toBe(true);
    expect(jobs.filter((job) => job.data.platform === "meta").map((job) => job.data.date)).toEqual([
      "2026-12-13",
      "2026-12-12",
      "2026-12-11",
      "2026-12-10",
      "2026-12-09",
      "2026-12-08",
      "2026-12-07",
      "2026-12-06",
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

  it("keeps an idle account off the hot tick except in the slow slot, and leaves the other tiers alone", () => {
    const idle = account("meta", "303", { idle: true });

    const busy = planTierJobs("delivery-hot", [meta, idle], today, { idle: false });
    const slow = planTierJobs("delivery-hot", [meta, idle], today, { idle: true });
    const stabilize = planTierJobs("delivery-stabilize", [idle], today, { idle: false });
    const structure = planTierJobs("structure-sync", [idle], today, { idle: false });

    expect(new Set(busy.map((job) => job.data.accountId))).toEqual(new Set(["101"]));
    expect(new Set(slow.map((job) => job.data.accountId))).toEqual(new Set(["101", "303"]));
    expect(stabilize).toHaveLength(23);
    expect(structure).toHaveLength(1);
  });

  it("opens the slow slot on the first hot tick of every 6 hours", () => {
    const sixHours = 6 * 3_600_000;

    expect(tierCarriesIdle("delivery-hot", sixHours * 10)).toBe(true);
    expect(tierCarriesIdle("delivery-hot", sixHours * 10 + 15 * 60_000)).toBe(false);
    expect(tierCarriesIdle("delivery-hot", sixHours * 10 + 3 * 3_600_000)).toBe(false);
    expect(tierCarriesIdle("delivery-stabilize", sixHours * 10 + 3 * 3_600_000)).toBe(true);
  });

  it("pushes the delivery of T-8 to T-30 on the stabilization tier (4 hours)", () => {
    const jobs = planTierJobs("delivery-stabilize", [meta], today);
    expect(jobs).toHaveLength(23);
    expect(jobs[0]?.data.date).toBe("2026-12-05");
    expect(jobs.at(-1)?.data.date).toBe("2026-11-13");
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
      for (const job of planTierJobs(queue, [meta, google], today, { country: true })) {
        expect(pullJobDataSchema.safeParse(job.data).success).toBe(true);
      }
    }
  });

  it("adds the same days by country for a platform that has that pull, when asked to", () => {
    const hot = planTierJobs("delivery-hot", [meta, google], today, { country: true });
    const country = hot.filter((job) => job.data.kind === "delivery_country");
    expect(country).toHaveLength(8);
    expect(country[0]?.data).toEqual({
      platform: "meta",
      accountId: "101",
      date: today,
      kind: "delivery_country",
      tier: "hot",
    });
    const stabilize = planTierJobs("delivery-stabilize", [meta], today, { country: true });
    expect(stabilize.filter((job) => job.data.kind === "delivery_country").map((job) => job.data.date)).toEqual(
      stabilize.filter((job) => job.data.kind === "delivery").map((job) => job.data.date),
    );
    const ids = [...hot, ...stabilize].map((job) => job.dedupeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(planTierJobs("structure-sync", [meta], today, { country: true })).toHaveLength(1);
  });

  it("carries country on every stabilization tick and on the hot tick of the first quarter of an hour", () => {
    const hour = Date.parse("2026-12-13T03:00:00Z");
    expect(tierCarriesCountry("delivery-hot", hour)).toBe(true);
    expect(tierCarriesCountry("delivery-hot", hour + 14 * 60_000)).toBe(true);
    expect(tierCarriesCountry("delivery-hot", hour + 15 * 60_000)).toBe(false);
    expect(tierCarriesCountry("delivery-hot", hour + 45 * 60_000)).toBe(false);
    expect(tierCarriesCountry("delivery-stabilize", hour + 45 * 60_000)).toBe(true);
    expect(tierCarriesCountry("structure-sync", hour)).toBe(false);
  });

  it("plans nothing without tracked accounts", () => {
    expect(planTierJobs("delivery-hot", [], today)).toEqual([]);
  });
});
