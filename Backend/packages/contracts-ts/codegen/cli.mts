import path from "node:path";

import { findDrift, generate, writeGenerated } from "./generate.mts";
import { SchemaError } from "./model.mts";

const args = process.argv.slice(2);
const rootFlag = args.indexOf("--root");
const rootArg = rootFlag >= 0 ? args[rootFlag + 1] : undefined;
const root = path.resolve(rootArg ?? path.join(import.meta.dirname, "../../.."));
const check = args.includes("--check");

try {
  const files = await generate(root);
  if (check) {
    const drift = findDrift(root, files);
    if (drift.length > 0) {
      console.error(`Generated contracts are out of date. Run pnpm contracts:gen and commit:\n  ${drift.join("\n  ")}`);
      process.exitCode = 1;
    } else {
      console.log(`Contracts up to date (${String(files.size)} files).`);
    }
  } else {
    const changed = writeGenerated(root, files);
    console.log(changed.length === 0 ? "Contracts already up to date." : `Updated:\n  ${changed.join("\n  ")}`);
  }
} catch (error) {
  if (!(error instanceof SchemaError)) throw error;
  console.error(`Invalid contract schema: ${error.message}`);
  process.exitCode = 2;
}
