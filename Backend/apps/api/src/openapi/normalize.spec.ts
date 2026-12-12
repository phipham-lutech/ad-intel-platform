import { convertNullable, normalizeDocument, synthesizeExample } from "./normalize";

describe("convertNullable", () => {
  it("turns nullable scalars into type unions", () => {
    expect(convertNullable({ type: "string", nullable: true, example: "a" })).toEqual({
      type: ["string", "null"],
      example: "a",
    });
  });

  it("adds null to nullable enums", () => {
    expect(convertNullable({ type: "string", enum: ["a", "b"], nullable: true })).toEqual({
      type: ["string", "null"],
      enum: ["a", "b", null],
    });
  });

  it("wraps nullable references in anyOf", () => {
    expect(convertNullable({ nullable: true, allOf: [{ $ref: "#/components/schemas/X" }], description: "d" })).toEqual({
      anyOf: [{ $ref: "#/components/schemas/X" }, { type: "null" }],
      description: "d",
    });
  });

  it("drops the object type that Nest adds to nullable references", () => {
    expect(convertNullable({ type: "object", nullable: true, allOf: [{ $ref: "#/components/schemas/X" }] })).toEqual({
      anyOf: [{ $ref: "#/components/schemas/X" }, { type: "null" }],
    });
  });

  it("walks nested properties and items", () => {
    const schema = {
      type: "object",
      properties: { list: { type: "array", items: { type: "number", nullable: true } } },
    };
    expect(convertNullable(schema)).toEqual({
      type: "object",
      properties: { list: { type: "array", items: { type: ["number", "null"] } } },
    });
  });
});

describe("synthesizeExample", () => {
  const schemas = {
    Item: {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid", example: "11111111-1111-4111-8111-111111111111" },
        tags: { type: "array", items: { type: "string", example: "video" } },
        note: { type: ["string", "null"] },
        status: { type: "string", enum: ["open", "closed"] },
      },
    },
    Page: {
      type: "object",
      properties: {
        items: { type: "array", items: { $ref: "#/components/schemas/Item" } },
        next_cursor: { type: ["string", "null"], example: null },
      },
    },
  };

  it("builds an example from property examples, refs, arrays and enums", () => {
    expect(synthesizeExample({ $ref: "#/components/schemas/Page" }, schemas)).toEqual({
      items: [{ id: "11111111-1111-4111-8111-111111111111", tags: ["video"], note: "string", status: "open" }],
      next_cursor: null,
    });
  });

  it("prefers an explicit schema example", () => {
    expect(synthesizeExample({ type: "object", example: { a: 1 } }, schemas)).toEqual({ a: 1 });
  });

  it("uses format-aware defaults", () => {
    expect(synthesizeExample({ type: "string", format: "date" }, schemas)).toBe("2026-12-12");
    expect(synthesizeExample({ type: "string", format: "date-time" }, schemas)).toBe("2026-12-13T09:15:00+07:00");
    expect(synthesizeExample({ type: "integer" }, schemas)).toBe(0);
    expect(synthesizeExample({ type: "boolean" }, schemas)).toBe(false);
  });

  it("stops on recursive references", () => {
    const recursive = { Node: { type: "object", properties: { child: { $ref: "#/components/schemas/Node" } } } };
    expect(() => synthesizeExample({ $ref: "#/components/schemas/Node" }, recursive)).not.toThrow();
  });
});

describe("normalizeDocument", () => {
  const raw = {
    openapi: "3.1.0",
    info: { title: "t", version: "1" },
    paths: {
      "/healthz": { get: { responses: { 200: { description: "ok" } } } },
      "/api/v1/b": {
        get: {
          responses: {
            200: { description: "ok", content: { "application/json": { schema: { $ref: "#/components/schemas/Z" } } } },
          },
        },
      },
      "/api/v1/a": { get: { responses: { 204: { description: "none" } } } },
    },
    components: {
      schemas: {
        Z: { type: "object", properties: { v: { type: "number", nullable: true, example: 1.5 } } },
        A: { type: "string", example: "x" },
      },
    },
  };

  it("strips the prefix, drops non-API paths, sorts keys and fills response examples", () => {
    const document = normalizeDocument(raw, "/api/v1");
    expect(Object.keys(document.paths)).toEqual(["/a", "/b"]);
    expect(Object.keys(document.components?.schemas ?? {})).toEqual(["A", "Z"]);
    expect(document.servers).toEqual([{ url: "/api/v1" }]);
    const media = (document.paths["/b"] as { get: { responses: Record<string, { content: object }> } }).get.responses[
      "200"
    ]?.content;
    expect(media).toEqual({
      "application/json": { schema: { $ref: "#/components/schemas/Z" }, example: { v: 1.5 } },
    });
    expect(document.components?.schemas?.Z).toEqual({
      type: "object",
      properties: { v: { type: ["number", "null"], example: 1.5 } },
    });
  });

  it("does not mutate its input", () => {
    const snapshot = JSON.stringify(raw);
    normalizeDocument(raw, "/api/v1");
    expect(JSON.stringify(raw)).toBe(snapshot);
  });
});
