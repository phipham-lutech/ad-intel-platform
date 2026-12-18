import { AdsManagementClient } from "./client";
import { INVALID_FACTS_ERROR, parseFeedPage } from "./feed";
import { creative, jsonResponse, page } from "./testing/fixture";
import { videoFacts } from "./testing/video-facts";

function v2Item(index: number, fields: Record<string, unknown>): Record<string, unknown> {
  return {
    ...creative(index, "2026-12-19T01:00:00Z"),
    video_facts_status: "pending",
    video_facts_error: null,
    video_facts: null,
    ...fields,
  };
}

function v2Page(items: Record<string, unknown>[]): Record<string, unknown> {
  return { schema_version: 2, items, next_cursor: null };
}

const settings = { baseUrl: "https://ads.example.test", apiKey: "k", pageSize: 10, timeoutMs: 1000, maxPagesPerRun: 1 };

describe("parseFeedPage", () => {
  it("keeps accepting schema_version 1 pages without video facts", () => {
    const body = page([creative(1, "2026-12-19T01:00:00Z")]);
    const parsed = parseFeedPage(JSON.parse(JSON.stringify(body)), () => undefined);
    expect(parsed).toEqual({ ok: true, page: body });
    expect(parsed.ok && parsed.page.items[0]?.video_facts_status).toBeUndefined();
  });

  it("reads ready, pending, failed and not_video items of a schema_version 2 page", () => {
    const facts = videoFacts();
    const parsed = parseFeedPage(
      v2Page([
        v2Item(1, { video_facts_status: "ready", video_facts: facts }),
        v2Item(2, {}),
        v2Item(3, { video_facts_status: "failed", video_facts_error: "too_long" }),
        v2Item(4, { video_facts_status: "not_video", mime_type: "image/png" }),
      ]),
      () => undefined,
    );
    if (!parsed.ok) throw new Error("expected a page");
    expect(parsed.page.schema_version).toBe(2);
    expect(parsed.page.items.map((item) => [item.video_facts_status, item.video_facts_error])).toEqual([
      ["ready", null],
      ["pending", null],
      ["failed", "too_long"],
      ["not_video", null],
    ]);
    expect(parsed.page.items[0]?.video_facts).toEqual(facts);
  });

  it("keeps an item whose facts break the schema as failed/invalid_facts and warns with paths only", () => {
    const facts = {
      ...videoFacts(),
      transcript: [{ start_ms: 0, end_ms: 10, speaker: "nobody", text: "SECRET LINE" }],
    };
    const warnings: string[] = [];
    const parsed = parseFeedPage(v2Page([v2Item(1, { video_facts_status: "ready", video_facts: facts })]), (m) =>
      warnings.push(m),
    );
    if (!parsed.ok) throw new Error("expected a page");
    expect(parsed.page.items[0]).toMatchObject({
      video_facts_status: "failed",
      video_facts_error: INVALID_FACTS_ERROR,
      video_facts: null,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/transcript\.0\.speaker/);
    expect(warnings[0]).not.toMatch(/SECRET LINE/);
  });

  it("treats ready without facts as invalid facts and drops facts sent with another status", () => {
    const parsed = parseFeedPage(
      v2Page([
        v2Item(1, { video_facts_status: "ready", video_facts: null }),
        v2Item(2, { video_facts_status: "pending", video_facts: videoFacts() }),
      ]),
      () => undefined,
    );
    if (!parsed.ok) throw new Error("expected a page");
    expect(parsed.page.items.map((item) => [item.video_facts_status, item.video_facts])).toEqual([
      ["failed", null],
      ["pending", null],
    ]);
  });

  it("rejects a v2 page whose envelope breaks the contract, naming v2 and the path", () => {
    const parsed = parseFeedPage(v2Page([v2Item(1, { video_facts_status: "analysing" })]), () => undefined);
    expect(parsed).toEqual({ ok: false, contract: "enrichment-creatives.v2", paths: ["items.0.video_facts_status"] });
  });

  it("rejects an unknown schema_version against v1", () => {
    const parsed = parseFeedPage({ schema_version: 3, items: [], next_cursor: null }, () => undefined);
    expect(parsed).toMatchObject({ ok: false, contract: "enrichment-creatives.v1" });
  });
});

describe("AdsManagementClient with a v2 feed", () => {
  it("returns validated facts and reports invalid ones through its warn callback", async () => {
    const warnings: string[] = [];
    const body = v2Page([
      v2Item(1, { video_facts_status: "ready", video_facts: videoFacts() }),
      v2Item(2, { video_facts_status: "ready", video_facts: { facts_version: 0 } }),
    ]);
    const client = new AdsManagementClient(
      settings,
      () => Promise.resolve(jsonResponse(body)),
      (message) => warnings.push(message),
    );
    const result = await client.fetchPage({ updatedSince: null, cursor: null, limit: 10 });
    expect(result.items.map((item) => item.video_facts_status)).toEqual(["ready", "failed"]);
    expect(warnings).toHaveLength(1);
  });
});
