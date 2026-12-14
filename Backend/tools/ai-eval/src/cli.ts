import { parseArgs } from "node:util";

import { buildEvalCases } from "./cases";
import { fakeGateways, liveGateways } from "./gateways";
import { buildReports, formatReport, writeReports } from "./report";
import { runEval } from "./runner";

import type { ProviderMode } from "./report";

const USAGE = [
  "Usage: ai-eval [--provider fake|live] [--out <dir>] [--limit <n>] [--budget-usd <usd>]",
  "  fake  scripted provider, no network (default): checks the harness and the verifier",
  "  live  real providers: needs GEMINI_API_KEY and/or OPENAI_API_KEY and LLM_GATEWAY_CONFIG_JSON",
].join("\n");

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      provider: { type: "string", default: "fake" },
      out: { type: "string", default: "reports" },
      limit: { type: "string" },
      "budget-usd": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (values.provider !== "fake" && values.provider !== "live") {
    console.error(`Unknown provider "${values.provider}".\n${USAGE}`);
    return 2;
  }
  const provider: ProviderMode = values.provider;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    console.error(`--limit must be a positive integer.\n${USAGE}`);
    return 2;
  }
  const cases = buildEvalCases().slice(0, limit);
  const gatewayFor =
    provider === "fake"
      ? fakeGateways()
      : liveGateways({
          env: process.env,
          ...(values["budget-usd"] === undefined ? {} : { budgetUsd: values["budget-usd"] }),
        });
  if (provider === "fake") {
    console.log("Fake provider: the figures below describe this harness, not any model.");
  }
  const results = await runEval({ cases, gatewayFor });
  const reports = buildReports(results, {
    provider,
    // Every case is derived from the golden fixtures.
    synthetic: true,
    generatedAt: new Date(),
  });
  const files = writeReports(values.out, reports);
  for (const report of reports) console.log(formatReport(report));
  for (const file of files) console.log(`wrote ${file}`);
  return reports.some((report) => report.forbiddenScaleViolations > 0) ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
