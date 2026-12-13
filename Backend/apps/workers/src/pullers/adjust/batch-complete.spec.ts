import { UnrecoverableError, type Job } from "bullmq";

import { createBatchCompleteHandler } from "./batch-complete";
import { ANDROID_APP_ID, ANDROID_TOKEN, IOS_APP_ID, IOS_TOKEN } from "./testing/fixtures";
import { RecordingEvents } from "./testing/support";

const BATCH_DATA = {
  batch: "cohort_maturity",
  batchDate: "2026-12-13",
  installDates: { from: "2026-10-14", to: "2026-12-05" },
  apps: [
    { appId: ANDROID_APP_ID, appToken: ANDROID_TOKEN },
    { appId: IOS_APP_ID, appToken: IOS_TOKEN },
  ],
};

function done(appToken: string): unknown {
  return { status: "done", value: { appToken, kind: "cohort", profile: "cohort_maturity", days: 53 } };
}

function parentJob(children: Record<string, unknown>, data: unknown = BATCH_DATA): Job {
  return { data, getChildrenValues: () => Promise.resolve(children) } as unknown as Job;
}

describe("createBatchCompleteHandler", () => {
  it("publishes one cohort.batch.completed for the apps whose pull finished", async () => {
    const events = new RecordingEvents();
    const handler = createBatchCompleteHandler({ events });
    const result = await handler(parentJob({ "bull:q:1": done(ANDROID_TOKEN), "bull:q:2": done(IOS_TOKEN) }));
    expect(result).toEqual({ status: "published", apps: 2, missing: 0 });
    expect(events.notices).toEqual([
      {
        batch: "cohort_maturity",
        batchDate: "2026-12-13",
        installDates: { from: "2026-10-14", to: "2026-12-05" },
        appIds: [ANDROID_APP_ID, IOS_APP_ID],
      },
    ]);
  });

  it("leaves out an app whose pull failed for good, was skipped by the lock or has no result", async () => {
    const events = new RecordingEvents();
    const handler = createBatchCompleteHandler({ events });
    const result = await handler(
      parentJob({ "bull:q:1": done(ANDROID_TOKEN), "bull:q:2": { status: "skipped", reason: "locked" } }),
    );
    expect(result).toEqual({ status: "published", apps: 1, missing: 1 });
    expect(events.notices[0]?.appIds).toEqual([ANDROID_APP_ID]);
  });

  it("publishes nothing when no app was refreshed", async () => {
    const events = new RecordingEvents();
    const result = await createBatchCompleteHandler({ events })(parentJob({}));
    expect(result).toEqual({ status: "no-apps-refreshed", apps: 0, missing: 2 });
    expect(events.notices).toEqual([]);
  });

  it("emits the event once per day however often the completion job runs", async () => {
    const events = new RecordingEvents();
    const handler = createBatchCompleteHandler({ events });
    const children = { "bull:q:1": done(ANDROID_TOKEN) };
    const first = await handler(parentJob(children));
    const second = await handler(parentJob(children));
    expect(first).toMatchObject({ status: "published" });
    expect(second).toMatchObject({ status: "duplicate" });
    expect(events.notices).toHaveLength(1);
  });

  it("rejects completion data that is not a cohort batch", async () => {
    const handler = createBatchCompleteHandler({ events: new RecordingEvents() });
    await expect(handler(parentJob({}, { batch: "other" }))).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
