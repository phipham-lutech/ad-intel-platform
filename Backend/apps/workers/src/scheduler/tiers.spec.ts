import { hotAgesAt, planTierJobs, structureAccountsAt, tierCarriesCountry, todayCountryJobs } from "./tiers";
import { pullJobDataSchema } from "../runtime/pull-processor";
import { account } from "./testing/fixtures";

const meta = account("meta", "101");
const google = account("google", "202");
const tiktok = account("tiktok", "303");
const today = "2026-12-13";

describe("planTierJobs", () => {
  it("pushes the delivery of T-1 to T-7 for every tracked account on the hot tier (hourly)", () => {
    const jobs = planTierJobs("delivery-hot", [meta, tiktok], today);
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

  it("pushes the delivery of T-8 to T-14 on the stabilization tier (4 hours)", () => {
    const jobs = planTierJobs("delivery-stabilize", [meta], today);
    expect(jobs).toHaveLength(7);
    expect(jobs[0]?.data.date).toBe("2026-12-05");
    expect(jobs.at(-1)?.data.date).toBe("2026-11-29");
    expect(jobs.every((job) => job.queue === "delivery-stabilize" && job.data.tier === "stabilization")).toBe(true);
  });

  it("pushes one structure sync for today per account (1 hour)", () => {
    const jobs = planTierJobs("structure-sync", [meta, google], today);
    expect(jobs.map((job) => job.data)).toEqual([
      { platform: "meta", accountId: "101", date: today, kind: "structure" },
      { platform: "google", accountId: "202", date: today, kind: "structure" },
    ]);
  });

  it("puts the accounts whose structure was not read yet today ahead of the hourly refreshes", () => {
    const jobs = planTierJobs("structure-sync", [meta, google], today, { structureSynced: new Set([meta.id]) });
    expect(jobs.map((job) => job.data.accountId)).toEqual(["202", "101"]);
    const [first, refresh] = jobs.map((job) => job.priority ?? Number.NaN);
    expect(first).toBeLessThan(refresh ?? Number.NaN);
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

  it("adds the same days by country for every platform, when asked to", () => {
    const hot = planTierJobs("delivery-hot", [meta, google, tiktok], today, { country: true });
    const country = hot.filter((job) => job.data.kind === "delivery_country");
    expect(country).toHaveLength(15);
    expect(country.slice(0, 3).map((job) => job.data.platform)).toEqual(["google", "meta", "tiktok"]);
    expect(country[1]?.data).toEqual({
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

  it("carries by-country on every delivery tick, and never on the structure", () => {
    for (const queue of ["delivery-today", "delivery-hot", "delivery-stabilize"] as const) {
      expect(tierCarriesCountry(queue)).toBe(true);
    }
    expect(tierCarriesCountry("structure-sync")).toBe(false);
  });

  it("plans nothing without tracked accounts", () => {
    expect(planTierJobs("delivery-hot", [], today)).toEqual([]);
  });
});

describe("planTierJobs for a platform that answers several days in one query", () => {
  const planned = (queue: "delivery-today" | "delivery-hot" | "delivery-stabilize", ages: number[]) =>
    planTierJobs(queue, [google], today, { country: true, ages }).map(({ data, priority }) => [
      data.kind,
      data.dateFrom,
      data.date,
      priority,
    ]);

  it("asks for all the older days of a tier in one job, whatever ages the tick is for", () => {
    expect(planned("delivery-hot", [1])).toEqual([
      ["delivery", "2026-12-06", "2026-12-12", 1],
      ["delivery_country", "2026-12-06", "2026-12-12", 8],
    ]);
    expect(planned("delivery-stabilize", [8, 9, 10, 11, 12, 13, 14])).toEqual([
      ["delivery", "2026-11-29", "2026-12-05", 1],
      ["delivery_country", "2026-11-29", "2026-12-05", 8],
    ]);
  });

  it("still pulls today on its own", () => {
    expect(planned("delivery-today", [0])).toEqual([["delivery", undefined, today, 1]]);
  });
});

describe("structureAccountsAt", () => {
  const limited = new Set(["google"]);
  const at = (hour: number) => Date.UTC(2026, 11, 22, hour, 0, 3);
  const picked = (synced: string[], hour: number, quotaLimited: ReadonlySet<string> = limited) =>
    structureAccountsAt([meta, google], new Set(synced), quotaLimited, at(hour)).map(({ platform }) => platform);

  it("reads an account short of daily quota once every 4 hours after its first read of the day", () => {
    const hours = Array.from({ length: 24 }, (_, hour) => hour);
    expect(hours.filter((hour) => picked([meta.id, google.id], hour).includes("google"))).toHaveLength(6);
    expect(hours.every((hour) => picked([meta.id, google.id], hour).includes("meta"))).toBe(true);
  });

  it("does not wait for an account not read yet today, nor for any once the quota is unlimited", () => {
    expect(picked([meta.id], 9)).toEqual(["meta", "google"]);
    expect(picked([meta.id, google.id], 9)).toEqual(["meta"]);
    expect(picked([meta.id, google.id], 9, new Set())).toEqual(["meta", "google"]);
  });
});

describe("delivery-today", () => {
  it("plans only today, on its own queue, and never an older day", () => {
    const jobs = planTierJobs("delivery-today", [meta, google], today, { country: true, ages: [0] });
    expect(new Set(jobs.map((job) => job.data.date))).toEqual(new Set([today]));
    expect(new Set(jobs.map((job) => job.queue))).toEqual(new Set(["delivery-today"]));
  });

  it("holds no by-country pull of Google or TikTok, which would stand in the way of today's totals", () => {
    const jobs = planTierJobs("delivery-today", [meta, google, tiktok], today, { country: true, ages: [0] });
    expect(jobs.map((job) => [job.data.platform, job.data.kind])).toEqual([
      ["meta", "delivery"],
      ["google", "delivery"],
      ["tiktok", "delivery"],
      ["meta", "delivery_country"],
    ]);
  });

  it("leaves today by country of Google and TikTok to delivery-hot, behind every delivery day", () => {
    const jobs = todayCountryJobs([meta, google, tiktok], today);
    expect(jobs.map((job) => [job.queue, job.data.platform, job.data.kind, job.data.date])).toEqual([
      ["delivery-hot", "google", "delivery_country", today],
      ["delivery-hot", "tiktok", "delivery_country", today],
    ]);
    const delivery = planTierJobs("delivery-hot", [google], today).map((job) => job.priority ?? 0);
    expect(jobs.every((job) => (job.priority ?? 0) > Math.max(...delivery))).toBe(true);
  });
});

describe("hotAgesAt", () => {
  const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 22, hour, minute, 0);

  it("never pulls today: that is delivery-today's job", () => {
    for (let hour = 0; hour < 24; hour += 1) expect(hotAgesAt(at(hour))).not.toContain(0);
  });

  it("pulls yesterday on every hourly tick", () => {
    for (let hour = 0; hour < 24; hour += 1) expect(hotAgesAt(at(hour))).toContain(1);
  });

  it("pulls T-2 to T-7 on one hourly tick in every 4, also when the tick runs a few seconds late", () => {
    const ticks = Array.from({ length: 4 }, (_, index) => at(8 + index) + 3_000);
    const withOlder = ticks.filter((tick) => hotAgesAt(tick).includes(2));
    expect(withOlder).toHaveLength(1);
    expect(hotAgesAt(withOlder[0] ?? 0)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("pulls T-2 to T-7 for a tick scheduled at the start of the 4 hours that ran late", () => {
    expect(hotAgesAt(at(8), at(8, 40))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(hotAgesAt(at(9), at(9, 40))).toEqual([1]);
    expect(hotAgesAt(at(11), at(12, 10))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("asks for 60 delivery days per account over a day of hourly ticks", () => {
    const total = Array.from({ length: 24 }, (_, hour) => hotAgesAt(at(hour)).length).reduce((a, b) => a + b, 0);
    expect(total).toBe(60);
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
