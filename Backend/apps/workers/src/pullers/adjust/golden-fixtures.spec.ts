import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createAdjustPullHandler } from "./pull-handler";
import { ANDROID_TOKEN, IOS_TOKEN } from "./testing/fixtures";
import { MemoryCredentials, jsonFetch, memoryIngest } from "./testing/support";

import type { PullJobData } from "../../runtime";

const GOLDEN = join(__dirname, "../../../../../contracts/fixtures");

interface Report {
  rows: { day: string }[];
  warnings?: unknown;
}

function golden(path: string): Report {
  return JSON.parse(readFileSync(join(GOLDEN, path), "utf8")) as Report;
}

function rowsOfDay(report: Report, day: string): unknown[] {
  return report.rows.filter((row) => row.day === day);
}

function job(accountId: string, kind: "cohort" | "skan"): PullJobData {
  return {
    platform: "adjust",
    accountId,
    date: "2026-12-12",
    fromDate: "2026-12-10",
    kind,
    profile: "mmp_hot",
  };
}

async function payloadsByDay(report: Report, data: PullJobData, kind: string): Promise<Map<string, unknown>> {
  const ingest = memoryIngest();
  const handler = createAdjustPullHandler({ credentials: new MemoryCredentials(), fetch: jsonFetch(report) });
  await handler(data, ingest.context());
  const byDay = new Map<string, unknown>();
  for (const message of ingest.messages.filter((entry) => entry.kind === kind)) {
    byDay.set(message.reporting_date, JSON.parse(ingest.payloadOf(message)));
  }
  return byDay;
}

describe("Adjust golden fixtures through the pull handler", () => {
  it("adjust-null-vs-zero: every day carries the golden rows of that day unchanged", async () => {
    const report = golden("adjust-null-vs-zero/input/adjust_report.json");
    const byDay = await payloadsByDay(report, job(ANDROID_TOKEN, "cohort"), "cohort");
    expect([...byDay.keys()]).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    for (const [day, payload] of byDay) {
      expect(payload).toEqual({ rows: rowsOfDay(report, day), warnings: report.warnings });
    }
  });

  it.each(["step-1", "step-2"])(
    "ios-skan-late-48h %s: SKAN rows land on their postback day unchanged",
    async (step) => {
      const report = golden(`ios-skan-late-48h/input/${step}/adjust_skan_report.json`);
      const byDay = await payloadsByDay(report, job(IOS_TOKEN, "skan"), "skan");
      expect(byDay.size).toBe(3);
      for (const [day, payload] of byDay) {
        const expected = rowsOfDay(report, day);
        expect((payload as Report).rows).toHaveLength(expected.length);
        expect((payload as Report).rows).toEqual(expect.arrayContaining(expected));
      }
    },
  );
});
