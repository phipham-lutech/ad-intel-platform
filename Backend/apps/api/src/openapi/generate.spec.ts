import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parse } from "yaml";

import { OPENAPI_HEADER, renderOpenApiYaml, syncOpenApiFile } from "./generate";

const document = {
  openapi: "3.1.0",
  info: { title: "Ads Analytics API", version: "1.0.0" },
  servers: [{ url: "/api/v1" }],
  paths: { "/apps": { get: { operationId: "listApps", responses: { 204: { description: "No content" } } } } },
};

describe("renderOpenApiYaml", () => {
  it("renders a formatted YAML document with a generated-file header", async () => {
    const yaml = await renderOpenApiYaml(document);
    expect(yaml.startsWith(OPENAPI_HEADER)).toBe(true);
    expect(yaml.endsWith("\n")).toBe(true);
    expect(parse(yaml)).toEqual(document);
  });

  it("is deterministic", async () => {
    expect(await renderOpenApiYaml(document)).toBe(await renderOpenApiYaml(structuredClone(document)));
  });
});

describe("syncOpenApiFile", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "openapi-"));
    file = join(dir, "openapi.yaml");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the file in write mode", () => {
    expect(syncOpenApiFile("write", file, "a: 1\n")).toEqual({ ok: true, changed: true });
    expect(readFileSync(file, "utf8")).toBe("a: 1\n");
    expect(syncOpenApiFile("write", file, "a: 1\n")).toEqual({ ok: true, changed: false });
  });

  it("fails the check when the committed file is missing", () => {
    expect(syncOpenApiFile("check", file, "a: 1\n")).toMatchObject({ ok: false });
  });

  it("fails the check when the committed file differs from the code", () => {
    writeFileSync(file, "a: 1\n");
    const result = syncOpenApiFile("check", file, "a: 2\n");
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/out of date/);
    expect(readFileSync(file, "utf8")).toBe("a: 1\n");
  });

  it("passes the check when the committed file matches", () => {
    writeFileSync(file, "a: 1\n");
    expect(syncOpenApiFile("check", file, "a: 1\n")).toEqual({ ok: true, changed: false });
  });
});
