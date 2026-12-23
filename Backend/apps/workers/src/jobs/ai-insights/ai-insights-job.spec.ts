import { LlmProviderError, LlmUnavailableError } from "@adintel/llm-gateway";

import { runAiInsights } from "./ai-insights-job";
import { liftRowId } from "./lift-math";
import { APP_A, DAY, draft, liftRow, noisyLiftRow, testGateway, weakLiftRow } from "./testing/fixtures";
import { MemoryInsightStore } from "./testing/memory-insight-store";

import type { TestGateway } from "./testing/fixtures";
import type { LiftRow } from "./types";

const LATER = "2026-12-15";

function setup(lift: LiftRow[], replies: unknown[], budget: string | null = "5") {
  const store = new MemoryInsightStore();
  store.lift = lift;
  const llm = testGateway(replies, budget);
  const run = (input = {}, options: { maxCandidatesPerCall?: number; maxCallsPerRun?: number } = {}) =>
    runAiInsights({ store, gateway: llm.gateway, runLog: llm.gateway, ...options }, input);
  return { store, llm, run };
}

function outperforms(overrides: Record<string, unknown> = {}): { insights: Record<string, unknown>[] } {
  return { insights: [draft(overrides)] };
}

async function proposeOne(
  later: unknown[] = [],
): Promise<{ store: MemoryInsightStore; llm: TestGateway; run: ReturnType<typeof setup>["run"] }> {
  const ctx = setup([liftRow()], [outperforms({ evidence_ids: ["E1"] }), ...later]);
  await ctx.run();
  return ctx;
}

describe("runAiInsights", () => {
  describe("which Lifts become Insights", () => {
    it("creates no Insight and makes no model call for a Lift whose interval contains 1", async () => {
      const { store, llm, run } = setup([noisyLiftRow(), liftRow({ lift: null })], []);
      const result = await run();
      expect(result).toMatchObject({ computedOn: DAY, candidates: 0, calls: 0, proposed: 0 });
      expect(store.insights).toHaveLength(0);
      expect(llm.adapter.calls).toHaveLength(0);
    });

    it("does nothing when there is no Lift yet", async () => {
      const { llm, run } = setup([], []);
      expect(await run()).toMatchObject({ computedOn: null, calls: 0, proposed: 0 });
      expect(llm.adapter.calls).toHaveLength(0);
    });

    it("reads the latest day unless a day is named", async () => {
      const { store, run } = setup(
        [liftRow({ computedOn: "2026-12-10", value: "old" }), liftRow(), noisyLiftRow({ computedOn: LATER })],
        [outperforms({ evidence_ids: ["E1"] })],
      );
      expect(await run()).toMatchObject({ computedOn: LATER, candidates: 0 });
      expect(store.insights).toHaveLength(0);
      expect(await run({ computedOn: DAY })).toMatchObject({ computedOn: DAY, candidates: 1, proposed: 1 });
    });

    it("sends only Lifts that exclude 1, on one prompt per App, OS, platform and basis", async () => {
      const { llm, run } = setup(
        [
          liftRow(),
          weakLiftRow(),
          noisyLiftRow({ value: "noise" }),
          liftRow({ platformCode: "tiktok" }),
          liftRow({ basis: "platform_only" }),
        ],
        [{ insights: [] }, { insights: [] }, { insights: [] }],
      );
      const result = await run();
      expect(result).toMatchObject({ calls: 3, candidates: 4, proposed: 0 });
      const prompts = llm.adapter.calls.map((call) => call.input.user);
      expect(prompts.every((prompt) => !prompt.includes("noise"))).toBe(true);
      expect(prompts.every((prompt) => !prompt.includes(APP_A))).toBe(true);
    });
  });

  describe("a proposed Insight", () => {
    it("states the finding with the Lift rows it rests on", async () => {
      const { store } = await proposeOne();
      const [insight] = store.insights;
      expect(insight).toMatchObject({
        status: "proposed",
        statementCode: "ATTRIBUTE_VALUE_OUTPERFORMS",
        scope: { app_id: APP_A, os: "android", platform: "meta" },
        createdByRun: "run-1",
        params: {
          attribute: "hook_type",
          value: "question",
          basis: "mmp",
          direction: "outperforms",
          cohort_age: "d7",
          lift: "1.420700",
          ci_low: "1.051200",
          ci_high: "1.920400",
          with_n: 34,
          without_n: 112,
        },
      });
      expect(insight?.aiTextVi).toContain("1,42");
      expect(insight?.evidence.lift_ids).toEqual([liftRowId(liftRow())]);
      expect(insight?.evidence.lift[0]).toMatchObject({ computed_on: DAY, cohort_age: "d7", ci_low: "1.051200" });
    });

    it("keeps a below-1 Lift as an underperforms statement", async () => {
      const { store, run } = setup(
        [weakLiftRow()],
        [
          {
            insights: [
              draft({
                statement_code: "attribute_value_underperforms",
                value: "text_overlay",
                evidence_ids: ["E1"],
                text_vi: "Creative có text_overlay có Lift 0,44, thấp hơn Creative không có.",
              }),
            ],
          },
        ],
      );
      await run();
      expect(store.insights[0]).toMatchObject({ statementCode: "ATTRIBUTE_VALUE_UNDERPERFORMS" });
    });

    it("cites several cohort ages of one finding in one Insight", async () => {
      const d14 = liftRow({ cohortAge: "d14", lift: "1.310000", ciLow: "1.021000", ciHigh: "1.680000" });
      const { store, run } = setup(
        [liftRow(), d14],
        [outperforms({ evidence_ids: ["E1", "E2"], text_vi: "Ở D7 và D14, Lift là 1,42 và 1,31." })],
      );
      await run();
      expect(store.insights).toHaveLength(1);
      expect(store.insights[0]?.evidence.lift_ids).toHaveLength(2);
      expect(store.insights[0]?.params).toMatchObject({ cohort_ages: ["d14", "d7"] });
    });

    it("is not proposed twice, in one answer or on the next run", async () => {
      const twice = { insights: [draft({ evidence_ids: ["E1"] }), draft({ evidence_ids: ["E1"] })] };
      const { store, llm, run } = setup([liftRow()], [twice]);
      expect(await run()).toMatchObject({ proposed: 1 });
      expect(await run()).toMatchObject({ candidates: 0, calls: 0, proposed: 0 });
      expect(store.insights).toHaveLength(1);
      expect(llm.adapter.calls).toHaveLength(1);
    });

    it("is not proposed again after an operator retired it, but is after the system did", async () => {
      const { store, run } = await proposeOne([{ insights: [] }]);
      const first = store.insights[0];
      if (first === undefined) throw new Error("no insight");
      store.insights[0] = { ...first, status: "retired", reviewedBy: "operator-1" };
      expect(await run()).toMatchObject({ calls: 0 });
      store.insights[0] = { ...first, status: "retired", reviewedBy: "operator-1", autoRetiredReason: "interval" };
      expect(await run()).toMatchObject({ candidates: 1 });
    });
  });

  describe("what the verifier refuses", () => {
    it("drops an answer with an invented number after one retry, and stores nothing", async () => {
      const invented = outperforms({ evidence_ids: ["E1"], text_vi: "Lift đạt 1,87." });
      const { store, llm, run } = setup([liftRow()], [invented, invented]);
      expect(await run()).toMatchObject({ calls: 1, proposed: 0, rejected: 1 });
      expect(store.insights).toHaveLength(0);
      expect(llm.adapter.calls).toHaveLength(2);
      expect(llm.adapter.calls[1]?.input.user).toContain("1,87");
      expect(llm.ledger.runs.map((run) => run.verifierResult)).toEqual(["rejected", "rejected"]);
    });

    it("accepts the corrected answer of the one retry", async () => {
      const { store, llm, run } = setup(
        [liftRow()],
        [outperforms({ evidence_ids: ["E1"], text_vi: "Lift đạt 1,87." }), outperforms({ evidence_ids: ["E1"] })],
      );
      expect(await run()).toMatchObject({ proposed: 1, rejected: 0 });
      expect(store.insights).toHaveLength(1);
      expect(llm.ledger.runs.map((run) => run.verifierResult)).toEqual(["rejected", "passed"]);
      expect(store.insights[0]?.createdByRun).toBe("run-2");
    });

    it("refuses a draft that cites another attribute value", async () => {
      const { store, run } = setup(
        [liftRow(), liftRow({ value: "demo" })],
        [outperforms({ value: "demo", evidence_ids: ["E1"] }), outperforms({ value: "demo", evidence_ids: ["E1"] })],
      );
      expect(await run()).toMatchObject({ rejected: 1, proposed: 0 });
      expect(store.insights).toHaveLength(0);
    });
  });

  describe("the daily budget", () => {
    it("stops without an error when the budget is spent, keeping what was stored", async () => {
      const { store, llm, run } = setup(
        [liftRow(), liftRow({ platformCode: "tiktok" })],
        [outperforms({ evidence_ids: ["E1"] }), outperforms({ evidence_ids: ["E1"] })],
        "0.001",
      );
      const result = await run();
      expect(result).toMatchObject({ budgetExhausted: true, calls: 1, proposed: 1 });
      expect(store.insights).toHaveLength(1);
      expect(llm.adapter.calls).toHaveLength(1);
    });

    it("makes no provider call when no budget is configured", async () => {
      const { store, llm, run } = setup([liftRow()], [outperforms({ evidence_ids: ["E1"] })], null);
      expect(await run()).toMatchObject({ budgetExhausted: true, calls: 0, proposed: 0 });
      expect(llm.adapter.calls).toHaveLength(0);
      expect(store.insights).toHaveLength(0);
    });
  });

  describe("an unavailable provider", () => {
    it("throws so the queue retries, after storing what earlier groups produced", async () => {
      const down = new LlmProviderError("HTTP_5XX", 503);
      const { store, run } = setup(
        [liftRow(), liftRow({ platformCode: "tiktok" })],
        [outperforms({ evidence_ids: ["E1"] }), down],
      );
      await expect(run()).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(store.insights).toHaveLength(1);
    });
  });

  describe("no LLM key", () => {
    it("still retires what the Lift contradicts, but drafts nothing and does not fail", async () => {
      const { store, llm } = await proposeOne();
      store.lift = [noisyLiftRow({ computedOn: LATER }), weakLiftRow({ computedOn: LATER })];
      const deps = { store, gateway: llm.gateway, runLog: llm.gateway, configured: () => Promise.resolve(false) };

      expect(await runAiInsights(deps)).toMatchObject({ retired: 1, candidates: 1, calls: 0, unconfigured: true });
      expect(llm.adapter.calls).toHaveLength(1);
    });
  });

  describe("caps", () => {
    it("asks for at most maxCandidatesPerCall rows and maxCallsPerRun prompts", async () => {
      const rows = ["a", "b", "c"].map((value) => liftRow({ value }));
      const { llm, run } = setup([...rows, liftRow({ platformCode: "tiktok" })], [{ insights: [] }]);
      const result = await run({}, { maxCandidatesPerCall: 2, maxCallsPerRun: 1 });
      expect(result).toMatchObject({ calls: 1, candidates: 2 });
      expect(llm.adapter.calls).toHaveLength(1);
    });
  });

  describe("retiring an Insight whose Lift no longer holds", () => {
    // The second reply serves a later run that finds a new notable Lift after the retirement.
    async function withInsight(): Promise<Awaited<ReturnType<typeof proposeOne>>> {
      return proposeOne([{ insights: [] }]);
    }

    it("retires it when the interval of the cited row now contains 1, with an audit row", async () => {
      const { store, run } = await withInsight();
      store.lift = [noisyLiftRow({ computedOn: LATER })];
      const result = await run();
      expect(result).toMatchObject({ computedOn: LATER, retired: 1, calls: 0 });
      expect(store.insights[0]).toMatchObject({ status: "retired" });
      expect(store.insights[0]?.autoRetiredReason).toContain("contains 1");
      expect(store.audit).toEqual([
        {
          actorLabel: "system:ai-insights",
          action: "SYSTEM retire insight",
          entityId: store.insights[0]?.id,
          before: "proposed",
          after: "retired",
        },
      ]);
    });

    it("retires a confirmed Insight too and keeps who confirmed it", async () => {
      const { store, run } = await withInsight();
      const first = store.insights[0];
      if (first === undefined) throw new Error("no insight");
      store.insights[0] = { ...first, status: "confirmed", reviewedBy: "operator-1" };
      store.lift = [noisyLiftRow({ computedOn: LATER })];
      await run();
      expect(store.insights[0]).toMatchObject({ status: "retired", reviewedBy: "operator-1" });
      expect(store.audit[0]?.before).toBe("confirmed");
    });

    it("retires it when the Lift moved to the other side of 1", async () => {
      const { store, run } = await withInsight();
      store.lift = [weakLiftRow({ value: "question", computedOn: LATER })];
      await run();
      expect(store.insights[0]?.status).toBe("retired");
      expect(store.insights[0]?.autoRetiredReason).toContain("turned underperforms");
    });

    it("retires it when the Lift became undefined", async () => {
      const { store, run } = await withInsight();
      store.lift = [liftRow({ computedOn: LATER, lift: null, ciLow: null, ciHigh: null })];
      await run();
      expect(store.insights[0]?.status).toBe("retired");
    });

    it("keeps it while the Lift still excludes 1, even with new numbers", async () => {
      const { store, run } = await withInsight();
      store.lift = [liftRow({ computedOn: LATER, lift: "1.600000", ciLow: "1.200000", ciHigh: "2.100000" })];
      expect(await run()).toMatchObject({ retired: 0 });
      expect(store.insights[0]?.status).toBe("proposed");
    });

    it("keeps it when the day has no row for it", async () => {
      const { store, run } = await withInsight();
      store.lift = [liftRow({ computedOn: LATER, value: "something_else", ciLow: "1.000000" })];
      expect(await run()).toMatchObject({ retired: 0 });
      expect(store.insights[0]?.status).toBe("proposed");
    });

    it("retires when any one of several cited rows fails", async () => {
      const d14 = liftRow({ cohortAge: "d14", lift: "1.310000", ciLow: "1.021000", ciHigh: "1.680000" });
      const { store, run } = setup(
        [liftRow(), d14],
        [outperforms({ evidence_ids: ["E1", "E2"], text_vi: "Ở D7 và D14, Lift là 1,42 và 1,31." }), { insights: [] }],
      );
      await run();
      store.lift = [
        liftRow({ computedOn: LATER }),
        liftRow({ computedOn: LATER, cohortAge: "d14", ciLow: "0.900000", ciHigh: "1.700000" }),
      ];
      expect(await run()).toMatchObject({ retired: 1 });
    });

    it("does not retire twice", async () => {
      const { store, run } = await withInsight();
      store.lift = [noisyLiftRow({ computedOn: LATER })];
      await run();
      expect(await run()).toMatchObject({ retired: 0 });
      expect(store.audit).toHaveLength(1);
    });
  });
});
