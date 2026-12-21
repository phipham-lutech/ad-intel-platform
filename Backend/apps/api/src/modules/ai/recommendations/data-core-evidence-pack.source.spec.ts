import { DataCoreEvidencePackSource } from "./data-core-evidence-pack.source";
import { EvidencePackUnavailableError } from "./evidence-pack.source";
import { APP_BJ, CAMPAIGN_EVALUATION_ID, examplePack } from "./testing/recommendations-test-app";

import type { EvaluationForRecommendation } from "./recommendations.types";

const EVALUATION: EvaluationForRecommendation = {
  id: CAMPAIGN_EVALUATION_ID,
  level: "campaign",
  appId: APP_BJ,
  label: "winner",
};

const OPTIONS = { baseUrl: "http://data-core.test", token: "internal-token", timeoutMs: 1000 };

function answer(body: unknown, status = 200): typeof fetch {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return jest.fn(() => Promise.resolve(new Response(text, { status })));
}

describe("DataCoreEvidencePackSource", () => {
  it("asks data-core for the pack of the Evaluation inside the App Scope of its own App", async () => {
    const pack = examplePack();
    const fetchFn = answer(pack);

    const result = await new DataCoreEvidencePackSource(OPTIONS, fetchFn).packFor(EVALUATION);

    expect(result).toEqual(pack);
    const [url, init] = (fetchFn as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://data-core.test/internal/analytics/evidence-pack");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ authorization: "Bearer internal-token" });
    expect(JSON.parse(init.body as string)).toEqual({ evaluation_id: CAMPAIGN_EVALUATION_ID, app_ids: [APP_BJ] });
  });

  it("sends no Authorization header when data-core has no token configured", async () => {
    const fetchFn = answer(examplePack());
    await new DataCoreEvidencePackSource({ ...OPTIONS, token: null }, fetchFn).packFor(EVALUATION);
    const [, init] = (fetchFn as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(init.headers).not.toHaveProperty("authorization");
  });

  it.each([
    ["DATA_CORE_URL is not set", { ...OPTIONS, baseUrl: null }, answer(examplePack())],
    ["data-core answered 404", OPTIONS, answer({ error: "not_found" }, 404)],
    ["data-core answered 503", OPTIONS, answer({ error: "unavailable" }, 503)],
    ["the Evidence Pack answer is not JSON", OPTIONS, answer("<html>")],
    ["the Evidence Pack breaks the contract at", OPTIONS, answer({ ...examplePack(), facts: [] })],
  ])("is unavailable when %s", async (message, options, fetchFn) => {
    const source = new DataCoreEvidencePackSource(options, fetchFn);
    const failure = source.packFor(EVALUATION);
    await expect(failure).rejects.toBeInstanceOf(EvidencePackUnavailableError);
    await expect(failure).rejects.toThrow(message);
  });

  it("is unavailable when data-core cannot be reached", async () => {
    const fetchFn = jest.fn(() => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
    const failure = new DataCoreEvidencePackSource(OPTIONS, fetchFn).packFor(EVALUATION);
    await expect(failure).rejects.toBeInstanceOf(EvidencePackUnavailableError);
    await expect(failure).rejects.toThrow("fetch failed");
  });
});
