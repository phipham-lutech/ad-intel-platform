import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import openapiTS, { astToString } from "openapi-typescript";
import { format, resolveConfig } from "prettier";
import { parse } from "yaml";

import type { OpenAPI3 } from "openapi-typescript";

const HERE = import.meta.dirname;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const HEADER = [
  "// Generated from Backend/contracts/openapi.yaml by `pnpm api:gen`. Do not edit by hand.",
  "/* eslint-disable max-lines, max-len -- generated contract types mirror the whole API and its descriptions */",
  "",
].join("\n");

export const OPENAPI_SOURCE = process.env.OPENAPI_SOURCE ?? resolve(HERE, "../../../../Backend/contracts/openapi.yaml");
export const SCHEMA_TARGET = resolve(HERE, "../schema.d.ts");
export const EXAMPLES_TARGET = resolve(HERE, "../mocks/examples.gen.json");

export type MockMethod = (typeof METHODS)[number];

export interface MockExample {
  method: MockMethod;
  path: string;
  status: number;
  body: unknown;
}

interface MediaLike {
  example?: unknown;
}

interface OperationLike {
  responses?: Record<string, { content?: Record<string, MediaLike> }>;
}

export function replaceDocComments(source: string): string {
  return source.replace(/^([ \t]*)\/\*\*([\s\S]*?)\*\/[ \t]*$/gm, (_match, indent: string, body: string) =>
    body
      .split("\n")
      .map((line) => line.replace(/^\s*\*?\s?/, "").trimEnd())
      .filter((line) => line.length > 0)
      .map((line) => `${indent}// ${line}`)
      .join("\n"),
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function extractMockExamples(document: { paths?: Record<string, unknown> }): MockExample[] {
  const examples: MockExample[] = [];
  const paths = Object.entries(document.paths ?? {}).sort(([a], [b]) => compareText(a, b));
  for (const [path, item] of paths) {
    const operations = item as Partial<Record<MockMethod, OperationLike>>;
    for (const method of METHODS) {
      const responses = operations[method]?.responses;
      if (responses === undefined) continue;
      const success = Object.keys(responses)
        .filter((status) => /^2\d\d$/.test(status))
        .sort(compareText)[0];
      if (success === undefined) throw new Error(`${method} ${path} has no success response`);
      const content = responses[success]?.content;
      const media = content?.["application/json"];
      if (content !== undefined && media?.example === undefined) {
        throw new Error(`${method} ${path} ${success} has no example`);
      }
      examples.push({ method, path, status: Number(success), body: media?.example ?? null });
    }
  }
  return examples;
}

export async function generateApiFiles(source: string = OPENAPI_SOURCE): Promise<{ schema: string; examples: string }> {
  const yaml = readFileSync(source, "utf8");
  const document = parse(yaml) as OpenAPI3 & { paths?: Record<string, unknown> };
  const ast = await openapiTS(document, { alphabetize: true });
  const schema = `${HEADER}${replaceDocComments(astToString(ast))}`;
  const examples = JSON.stringify(extractMockExamples(document));
  const schemaOptions = (await resolveConfig(SCHEMA_TARGET)) ?? {};
  const examplesOptions = (await resolveConfig(EXAMPLES_TARGET)) ?? {};
  return {
    schema: await format(schema, { ...schemaOptions, parser: "typescript" }),
    examples: await format(examples, { ...examplesOptions, parser: "json" }),
  };
}

async function main(check: boolean): Promise<number> {
  const files = await generateApiFiles();
  const targets: [string, string][] = [
    [SCHEMA_TARGET, files.schema],
    [EXAMPLES_TARGET, files.examples],
  ];
  const stale = targets.filter(([path, content]) => !existsSync(path) || readFileSync(path, "utf8") !== content);
  if (check) {
    for (const [path] of stale) process.stderr.write(`api:gen: ${path} is out of date; run pnpm api:gen\n`);
    return stale.length === 0 ? 0 : 1;
  }
  for (const [path, content] of stale) writeFileSync(path, content);
  process.stdout.write(`api:gen: ${String(stale.length)} file(s) written from ${OPENAPI_SOURCE}\n`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.includes("--check")).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`api:gen: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
