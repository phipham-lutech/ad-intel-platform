import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Ajv2020 } from "ajv/dist/2020";

import { registry } from "../src";
import { applyPatch, encodePointer, pointersOverlap, loadExampleSets, schemasDir } from "./examples";

import type { z } from "zod";

const schemaFiles = readdirSync(schemasDir)
  .filter((f) => f.endsWith(".schema.json"))
  .sort();
const schemas = schemaFiles.map((file) => ({
  module: file.replace(/\.schema\.json$/, ""),
  file,
  json: JSON.parse(readFileSync(path.join(schemasDir, file), "utf8")) as {
    $id: string;
    title?: string;
    $defs?: Record<string, unknown>;
  },
}));

const ajv = new Ajv2020({ strict: true, allErrors: true });
for (const s of schemas) ajv.addSchema(s.json);

const lookup = registry as Record<string, Record<string, z.ZodType> | undefined>;

function zodFor(module: string, typeName: string): z.ZodType {
  const found = lookup[module]?.[typeName];
  if (!found) throw new Error(`no generated type ${module}/${typeName}`);
  return found;
}

function ajvFor(module: string, typeName: string) {
  const schema = schemas.find((s) => s.module === module);
  if (!schema) throw new Error(`no schema file for ${module}`);
  const ref = schema.json.title === typeName ? schema.json.$id : `${schema.json.$id}#/$defs/${typeName}`;
  const validate = ajv.getSchema(ref);
  if (!validate) throw new Error(`ajv cannot resolve ${ref}`);
  return validate;
}

const sets = loadExampleSets();

describe("example coverage", () => {
  it.each(schemas)("$file has at least one valid and one invalid example per root type", ({ module, json }) => {
    const required = json.title ? [json.title] : Object.keys(json.$defs ?? {});
    expect(required.length).toBeGreaterThan(0);
    for (const typeName of required) {
      const set = sets.find((s) => s.module === module && s.typeName === typeName);
      expect({ typeName, valid: Object.keys(set?.valid ?? {}).length > 0 }).toEqual({ typeName, valid: true });
      expect({ typeName, invalid: Object.keys(set?.invalid ?? {}).length > 0 }).toEqual({ typeName, invalid: true });
    }
  });

  it("every example set targets a generated type", () => {
    for (const set of sets) expect(() => zodFor(set.module, set.typeName)).not.toThrow();
  });
});

const validCases = sets.flatMap((set) =>
  Object.entries(set.valid).map(([name, doc]) => ({ id: `${set.module}/${set.typeName}/${name}`, set, doc })),
);

const invalidCases = sets.flatMap((set) =>
  Object.entries(set.invalid).map(([name, c]) => {
    const base = set.valid[c.base];
    if (base === undefined) throw new Error(`${set.module}/${set.typeName}/${name}: unknown base ${c.base}`);
    return { id: `${set.module}/${set.typeName}/${name}`, set, doc: applyPatch(base, c.patch), paths: c.patch };
  }),
);

describe("valid examples", () => {
  it.each(validCases)("$id is accepted by JSON Schema and Zod", ({ set, doc }) => {
    const validate = ajvFor(set.module, set.typeName);
    expect({ ajv: validate(doc), errors: validate.errors ?? null }).toEqual({ ajv: true, errors: null });
    const parsed = zodFor(set.module, set.typeName).safeParse(doc);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data).toEqual(doc);
  });
});

describe("invalid examples", () => {
  it.each(invalidCases)("$id is rejected by JSON Schema and Zod at the patched path", ({ set, doc, paths }) => {
    const validate = ajvFor(set.module, set.typeName);
    expect(validate(doc)).toBe(false);
    const parsed = zodFor(set.module, set.typeName).safeParse(doc);
    expect(parsed.success).toBe(false);
    const reported = (parsed.error?.issues ?? []).flatMap((issue) =>
      issue.code === "unrecognized_keys"
        ? issue.keys.map((key) => encodePointer([...issue.path, key]))
        : [encodePointer(issue.path)],
    );
    const hit = reported.some((p) => paths.some((op) => pointersOverlap(p, op.path)));
    expect({ reported, hit }).toEqual({ reported, hit: true });
  });
});
