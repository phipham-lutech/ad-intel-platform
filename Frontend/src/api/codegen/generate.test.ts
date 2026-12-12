// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { EXAMPLES_TARGET, extractMockExamples, generateApiFiles, replaceDocComments, SCHEMA_TARGET } from "./generate";

describe("replaceDocComments", () => {
  it("turns block doc comments into line comments with the same indentation", () => {
    const source = [
      "  /** @example meta */",
      "  a: string;",
      "    /**",
      "     * Long",
      "     * text",
      "     */",
      "b: 1;",
    ];
    expect(replaceDocComments(source.join("\n"))).toBe(
      ["  // @example meta", "  a: string;", "    // Long", "    // text", "b: 1;"].join("\n"),
    );
  });
});

describe("extractMockExamples", () => {
  const document = {
    paths: {
      "/b/{id}": {
        put: {
          responses: {
            "200": { content: { "application/json": { example: { id: "x" } } } },
            default: { content: { "application/json": { example: { code: "E" } } } },
          },
        },
      },
      "/a": {
        post: { responses: { "204": { description: "No content" } } },
        get: { responses: { "201": { content: { "application/json": { example: [1] } } } } },
      },
    },
  };

  it("lists the success example of every operation in a stable order", () => {
    expect(extractMockExamples(document)).toEqual([
      { method: "get", path: "/a", status: 201, body: [1] },
      { method: "post", path: "/a", status: 204, body: null },
      { method: "put", path: "/b/{id}", status: 200, body: { id: "x" } },
    ]);
  });

  it("fails when a success response has no example", () => {
    const missing = { paths: { "/x": { get: { responses: { "200": { content: { "application/json": {} } } } } } } };
    expect(() => extractMockExamples(missing)).toThrow(/get \/x 200 has no example/);
  });
});

describe("generated api files", () => {
  it("match Backend/contracts/openapi.yaml (run pnpm api:gen)", async () => {
    const files = await generateApiFiles();
    expect(readFileSync(SCHEMA_TARGET, "utf8")).toBe(files.schema);
    expect(readFileSync(EXAMPLES_TARGET, "utf8")).toBe(files.examples);
    expect(files.schema).not.toMatch(/\/\*\*/);
  });
});
