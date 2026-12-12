import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";

import { ESLint } from "eslint";

const root = join(import.meta.dirname, "..");
const eslint = new ESLint({ cwd: root });

async function lint(code) {
  const filePath = join(root, "packages/shared/src", `lint-probe-${randomUUID()}.ts`);
  await writeFile(filePath, code);
  try {
    const [result] = await eslint.lintFiles([filePath]);
    return result?.messages.map((m) => m.ruleId) ?? [];
  } finally {
    await rm(filePath, { force: true });
  }
}

describe("eslint config", () => {
  it("reports a JSDoc block", async () => {
    assert.ok((await lint("/** doc */\nexport const a = 1;\n")).includes("local/no-jsdoc"));
  });

  it("accepts a JSDoc block with a justified disable-next-line", async () => {
    const code = "// eslint-disable-next-line local/no-jsdoc -- generated header\n/** doc */\nexport const a = 1;\n";
    assert.ok(!(await lint(code)).includes("local/no-jsdoc"));
  });

  it("reports a file with 1001 code lines", async () => {
    const lines = Array.from({ length: 1001 }, (_, i) => `export const v${i} = ${i};`);
    assert.ok((await lint(lines.join("\n") + "\n")).includes("max-lines"));
  });

  it("accepts a file with 1000 code lines", async () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `export const v${i} = ${i};`);
    assert.ok(!(await lint(lines.join("\n") + "\n")).includes("max-lines"));
  });

  it("reports explicit any and non-null assertions", async () => {
    const rules = await lint("export const a: any = 1;\nexport const b = [1][0]!;\n");
    assert.ok(rules.includes("@typescript-eslint/no-explicit-any"));
    assert.ok(rules.includes("@typescript-eslint/no-non-null-assertion"));
  });

  it("reports lines longer than 120 columns", async () => {
    const code = `export const long = "${"x".repeat(130)}";\n`;
    assert.ok((await lint(code)).includes("max-len"));
  });
});
