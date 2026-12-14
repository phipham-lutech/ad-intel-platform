import { UnrecoverableError } from "bullmq";

import { createAiInsightsHandler } from "./index";
import { DAY, liftRow, testGateway } from "./testing/fixtures";
import { MemoryInsightStore } from "./testing/memory-insight-store";

function handler(replies: unknown[] = []) {
  const store = new MemoryInsightStore();
  store.lift = [liftRow(), liftRow({ computedOn: "2026-12-15", value: "later" })];
  const llm = testGateway(replies);
  return { llm, run: createAiInsightsHandler({ store, gateway: llm.gateway, runLog: llm.gateway }) };
}

describe("createAiInsightsHandler", () => {
  it("reads the day named in the job data", async () => {
    const { run } = handler([{ insights: [] }]);
    expect(await run({ data: { computed_on: DAY } })).toMatchObject({ computedOn: DAY, candidates: 1 });
  });

  it("reads the latest day when the job names none, whatever else the event carries", async () => {
    const { run } = handler([{ insights: [] }, { insights: [] }]);
    expect(await run({ data: { queue: "ai-insights", eval_date: DAY } })).toMatchObject({ computedOn: "2026-12-15" });
    expect(await run({ data: undefined })).toMatchObject({ computedOn: "2026-12-15" });
  });

  it("refuses a day that is not a date", async () => {
    const { run } = handler();
    await expect(run({ data: { computed_on: "yesterday" } })).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
