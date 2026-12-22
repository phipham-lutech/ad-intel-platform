import { hotAgesAt, planTierJobs, tierCarriesCountry } from "./tiers";
import { pullJobDataSchema } from "../runtime/pull-processor";
import { account } from "./testing/fixtures";

const meta = account("meta", "101");
const google = account("google", "202");
const today = "2026-12-13";

describe("planTierJobs", () => {
  it("pushes the delivery of T-1 to T-7 for every tracked account on the hot tier (15 minutes)", () => {
    const jobs = planTierJobs("delivery-hot", [meta, google], today);
    expect(jobs).toHaveLength(14);
    expect(jobs.every((job) => job.queue === "delivery-hot")).toBe(true);
    expect(jobs.filter((job) => job.data.platform === "meta").map((job) => job.data.date)).toEqual([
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
      date: "2026-12-12",
      kind: "delivery",
      tier: "hot",
      granularity: "hourly",
    });
  });

  it("pulls today for every account before any older day, and the by-country aggregates last", () => {
    const jobs = planTierJobs("delivery-today", [meta, google], today, { country: true, ages: [0] });
    expect(jobs.slice(0, 2).map((job) => [job.data.platform, job.data.date, job.data.kind])).toEqual([
      ["meta", "2026-12-13", "delivery"],
      ["google", "2026-12-13", "delivery"],
    ]);
    expect(jobs[2]?.data).toMatchObject({ platform: "meta", kind: "delivery_country", date: today });
    const firstCountry = jobs.findIndex((job) => job.data.kind === "delivery_country");
    expect(jobs.slice(0, firstCountry).every((job) => job.data.kind === "delivery")).toBe(true);
    expect(jobs.slice(firstCountry).every((job) => job.data.kind === "delivery_country")).toBe(true);
  });

  it("gives a younger day a lower priority number so it is taken first, delivery before country", () => {
    const jobs = planTierJobs("delivery-hot", [meta], today, { country: true });
    const delivery = jobs.filter((job) => job.data.kind === "delivery").map((job) => job.priority);
    const country = jobs.filter((job) => job.data.kind === "delivery_country").map((job) => job.priority);
    expect(delivery).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(country).toEqual([8, 9, 10, 11, 12, 13, 14]);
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
    expect(country).toHaveLength(7);
    expect(country[0]?.data).toEqual({
      platform: "meta",
      accountId: "101",
      date: "2026-12-12",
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

describe("delivery-today", () => {
  it("plans only today, on its own queue, and never an older day", () => {
    const jobs = planTierJobs("delivery-today", [meta, google], today, { country: true, ages: [0] });
    expect(new Set(jobs.map((job) => job.data.date))).toEqual(new Set([today]));
    expect(new Set(jobs.map((job) => job.queue))).toEqual(new Set(["delivery-today"]));
  });
});

describe("hotAgesAt", () => {
  const HOUR = 3_600_000;
  const at = (hour: number, minute: number) => Date.UTC(2026, 11, 22, hour, minute, 0);

  it("never pulls today: that is delivery-today's job, on every tick", () => {
    for (const minute of [0, 15, 30, 45, 7, 22]) {
      expect(hotAgesAt(at(10, minute))).not.toContain(0);
    }
  });

  it("pulls yesterday once an hour, on the first tick of it, whatever the phase of the repeat", () => {
    for (const phase of [0, 4, 7, 11, 14]) {
      const ticks = [0, 15, 30, 45].map((step) => at(10, phase + step - (phase + step >= 60 ? 60 : 0)));
      const withYesterday = ticks.filter((tick) => hotAgesAt(tick).includes(1));
      expect(withYesterday).toHaveLength(1);
    }
  });

  it("pulls T-2 to T-7 once every 4 hours", () => {
    const ticks = Array.from({ length: 16 }, (_, index) => at(8, 0) + index * 15 * 60_000 + 3 * 60_000);
    const withOlder = ticks.filter((tick) => hotAgesAt(tick).includes(2));
    expect(withOlder).toHaveLength(1);
    expect(hotAgesAt(withOlder[0] ?? 0)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(HOUR).toBe(3_600_000);
  });
});

describe("planTierJobs by freshness", () => {
  it("plans only the asked ages, and the by-country pull for those ages", () => {
    const jobs = planTierJobs("delivery-hot", [meta], today, { country: true, ages: [1, 2] });
    expect(jobs.filter((job) => job.data.kind === "delivery").map((job) => job.data.date)).toEqual([
      "2026-12-12",
      "2026-12-11",
    ]);
    expect(jobs.filter((job) => job.data.kind === "delivery_country").map((job) => job.data.date)).toEqual([
      "2026-12-12",
      "2026-12-11",
    ]);
  });
});
