import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { backendDir } from "./examples";

const cli = path.resolve(__dirname, "../codegen/cli.mts");

function runCli(root: string, ...args: string[]): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [cli, "--root", root, ...args], { encoding: "utf8", stdio: "pipe" });
    return { code: 0, output };
  } catch (error) {
    const e = error as { status: number | null; stdout: string; stderr: string };
    return { code: e.status ?? 1, output: e.stdout + e.stderr };
  }
}

function editSchema(root: string, file: string, edit: (schema: Record<string, unknown>) => void): void {
  const schemaPath = path.join(root, "contracts/schemas", file);
  const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as Record<string, unknown>;
  edit(schema);
  writeFileSync(schemaPath, JSON.stringify(schema, null, 2));
}

function properties(schema: Record<string, unknown>): Record<string, unknown> {
  return schema.properties as Record<string, unknown>;
}

describe("contracts codegen drift", () => {
  it("committed TS and Rust output matches the schemas", () => {
    const result = runCli(backendDir, "--check");
    expect(result).toEqual({ code: 0, output: expect.stringContaining("Contracts up to date") as unknown });
  });

  describe("on a scratch copy", () => {
    let root: string;

    beforeEach(() => {
      root = mkdtempSync(path.join(tmpdir(), "contracts-drift-"));
      cpSync(path.join(backendDir, "contracts/schemas"), path.join(root, "contracts/schemas"), { recursive: true });
      cpSync(path.join(backendDir, ".prettierrc.json"), path.join(root, ".prettierrc.json"));
      expect(runCli(root).code).toBe(0);
      expect(runCli(root, "--check").code).toBe(0);
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it("fails the check after a schema edit until gen runs again", () => {
      editSchema(root, "ingest-raw.v1.schema.json", (schema) => {
        properties(schema).hourly_unavailable = { type: "boolean", description: "Changed." };
      });

      const failed = runCli(root, "--check");
      expect(failed.code).toBe(1);
      expect(failed.output).toContain("packages/contracts-ts/src/generated/ingest-raw.v1.ts");
      expect(failed.output).toContain("crates/contracts/src/generated/ingest_raw_v1.rs");

      expect(runCli(root).code).toBe(0);
      expect(runCli(root, "--check").code).toBe(0);
    });

    it("fails the check after a generated file is edited by hand", () => {
      const generated = path.join(root, "crates/contracts/src/generated/common_v1.rs");
      writeFileSync(generated, readFileSync(generated, "utf8").replace("0, 23", "0, 24"));
      const failed = runCli(root, "--check");
      expect(failed.code).toBe(1);
      expect(failed.output).toContain("crates/contracts/src/generated/common_v1.rs");
    });

    it("fails the check when a removed schema leaves generated files behind", () => {
      rmSync(path.join(root, "contracts/schemas/llm-insight-output.v1.schema.json"));
      const failed = runCli(root, "--check");
      expect(failed.code).toBe(1);
      expect(failed.output).toContain("packages/contracts-ts/src/generated/llm-insight-output.v1.ts");
      expect(failed.output).toContain("crates/contracts/src/generated/llm_insight_output_v1.rs");
    });

    it("leaves a .claude folder beside the generated files alone", () => {
      const toolDir = path.join(root, "crates/contracts/src/generated/.claude/.cc-writes");
      mkdirSync(toolDir, { recursive: true });
      expect(runCli(root, "--check")).toMatchObject({ code: 0 });
      expect(runCli(root)).toMatchObject({ code: 0 });
      expect(existsSync(toolDir)).toBe(true);
    });

    it("rejects schema keywords the generators cannot honour", () => {
      editSchema(root, "ingest-raw.v1.schema.json", (schema) => {
        properties(schema).fetched_at = { type: "string", format: "date-time", maxLength: 40 };
      });
      const failed = runCli(root, "--check");
      expect(failed.code).toBe(2);
      expect(failed.output).toMatch(/fetched_at: unsupported keyword "format"/);
    });

    it("rejects optional properties so Rust and TS agree on missing keys", () => {
      editSchema(root, "ingest-raw.v1.schema.json", (schema) => {
        schema.required = (schema.required as string[]).filter((key) => key !== "sha256");
      });
      const failed = runCli(root, "--check");
      expect(failed.code).toBe(2);
      expect(failed.output).toMatch(/"sha256" of IngestRaw must be required/);
    });

    it("rejects regex syntax that JS and Rust read differently", () => {
      editSchema(root, "common.v1.schema.json", (schema) => {
        const defs = schema.$defs as Record<string, Record<string, unknown>>;
        defs.Sha256 = { type: "string", pattern: "^\\w{64}$" };
      });
      const failed = runCli(root, "--check");
      expect(failed.code).toBe(2);
      expect(failed.output).toMatch(/Sha256: patterns may not use/);
    });
  });
});
