type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = Record<string, unknown>;

export interface OpenApiDocument {
  openapi: string;
  info: JsonObject;
  servers?: { url: string }[];
  paths: Record<string, unknown>;
  components?: { schemas?: Record<string, unknown> } & JsonObject;
  [key: string]: unknown;
}

const HTTP_METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const SCHEMA_REF_PREFIX = "#/components/schemas/";
const MAX_EXAMPLE_DEPTH = 8;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapValues(record: JsonObject, map: (value: unknown) => unknown): JsonObject {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));
}

function sortKeys(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function convertNullable(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(convertNullable);
  if (!isObject(schema)) return schema;
  const { nullable, ...rest } = schema;
  const converted: JsonObject = {};
  for (const [key, value] of Object.entries(rest)) {
    if (key === "properties" && isObject(value)) converted[key] = mapValues(value, convertNullable);
    else if (key === "example" || key === "examples" || key === "enum") converted[key] = value;
    else converted[key] = convertNullable(value);
  }
  if (nullable !== true) return converted;
  const { allOf, $ref, type, ...others } = converted;
  const single: unknown = Array.isArray(allOf) && allOf.length === 1 ? allOf[0] : undefined;
  const target = $ref !== undefined ? { $ref } : single;
  if (target !== undefined) return { anyOf: [target, { type: "null" }], ...others };
  if (typeof type === "string") {
    converted.type = [type, "null"];
    if (Array.isArray(converted.enum)) converted.enum = [...(converted.enum as unknown[]), null];
  }
  return converted;
}

function defaultScalar(schema: JsonObject): Json {
  const types = Array.isArray(schema.type) ? (schema.type as unknown[]) : [schema.type];
  const type = types.find((candidate) => candidate !== "null") ?? types[0];
  switch (type) {
    case "string":
      if (schema.format === "date") return "2026-12-12";
      if (schema.format === "date-time") return "2026-12-13T09:15:00+07:00";
      if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000";
      return "string";
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
      return {};
    default:
      return null;
  }
}

function synthesize(schema: unknown, schemas: Record<string, unknown>, seen: readonly string[]): Json {
  if (!isObject(schema)) return null;
  if (schema.example !== undefined) return schema.example as Json;
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.startsWith(SCHEMA_REF_PREFIX) ? schema.$ref.slice(SCHEMA_REF_PREFIX.length) : "";
    if (seen.includes(name) || seen.length >= MAX_EXAMPLE_DEPTH) return null;
    return synthesize(schemas[name], schemas, [...seen, name]);
  }
  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((part) => synthesize(part, schemas, seen));
    if (parts.every(isObject)) return Object.assign({}, ...parts) as Json;
    return parts[0] ?? null;
  }
  const union = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : undefined;
  if (union) {
    const first: unknown = (union as unknown[]).find((option) => !(isObject(option) && option.type === "null"));
    return synthesize(first, schemas, seen);
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0] as Json;
  if (isObject(schema.properties)) {
    return Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [key, synthesize(value, schemas, seen)]),
    );
  }
  if (schema.items !== undefined) return [synthesize(schema.items, schemas, seen)];
  return defaultScalar(schema);
}

export function synthesizeExample(schema: unknown, schemas: Record<string, unknown>): Json {
  return synthesize(schema, schemas, []);
}

function fillOperationExamples(operation: JsonObject, schemas: Record<string, unknown>): JsonObject {
  if (!isObject(operation.responses)) return operation;
  const responses = mapValues(operation.responses, (response) => {
    if (!isObject(response) || !isObject(response.content)) return response;
    const content = mapValues(response.content, (media) => {
      if (!isObject(media) || media.example !== undefined || media.examples !== undefined) return media;
      return { ...media, example: synthesizeExample(media.schema, schemas) };
    });
    return { ...response, content };
  });
  return { ...operation, responses };
}

function normalizePathItem(item: unknown, schemas: Record<string, unknown>): unknown {
  if (!isObject(item)) return item;
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => [
      key,
      HTTP_METHODS.has(key) && isObject(value) ? fillOperationExamples(value, schemas) : value,
    ]),
  );
}

export function normalizeDocument(raw: unknown, prefix: string): OpenApiDocument {
  const document = convertNullable(structuredClone(raw)) as OpenApiDocument;
  const schemas = sortKeys(document.components?.schemas ?? {});
  const paths: Record<string, unknown> = {};
  for (const [path, item] of Object.entries(document.paths)) {
    if (!path.startsWith(`${prefix}/`)) continue;
    paths[path.slice(prefix.length)] = normalizePathItem(item, schemas);
  }
  const { openapi, info, ...rest } = document;
  return {
    openapi,
    info,
    ...rest,
    servers: [{ url: prefix }],
    paths: sortKeys(paths),
    components: { ...document.components, schemas },
  };
}
