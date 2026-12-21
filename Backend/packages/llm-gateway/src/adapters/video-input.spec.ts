import { AnthropicAdapter } from "./anthropic";
import { GeminiAdapter } from "./gemini";
import { OpenAiAdapter } from "./openai";
import { LlmProviderError } from "../errors";

import type { FetchLike, ProviderCallParams } from "../types";

const GEMINI_OK = {
  candidates: [{ content: { parts: [{ text: '{"verdict":"scale","score":3}' }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
};

function recordingFetch(): { fetch: FetchLike; bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: FetchLike = (_url, init) => {
    bodies.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify(GEMINI_OK), { status: 200 }));
  };
  return { fetch: fetchImpl, bodies };
}

const params = (input: ProviderCallParams["input"]): ProviderCallParams => ({
  model: "any-model",
  maxTokens: 512,
  input,
  schemaName: "answer",
  jsonSchema: { type: "object" },
});

const WITH_VIDEO = {
  user: "analyze",
  images: [{ mimeType: "image/jpeg", dataBase64: "SU1H" }],
  videos: [{ mimeType: "video/mp4", dataBase64: "VklE" }],
};

describe("video input", () => {
  it("Gemini sends each video as inlineData after the text and the images", async () => {
    const { fetch, bodies } = recordingFetch();
    await new GeminiAdapter({ apiKey: "k", fetch }).call(params(WITH_VIDEO));
    const contents = bodies[0]?.contents as { parts: unknown[] }[];
    expect(contents[0]?.parts).toEqual([
      { text: "analyze" },
      { inlineData: { mimeType: "image/jpeg", data: "SU1H" } },
      { inlineData: { mimeType: "video/mp4", data: "VklE" } },
    ]);
  });

  it("Gemini without videos sends the same parts as before", async () => {
    const { fetch, bodies } = recordingFetch();
    await new GeminiAdapter({ apiKey: "k", fetch }).call(params({ user: "u" }));
    const contents = bodies[0]?.contents as { parts: unknown[] }[];
    expect(contents[0]?.parts).toEqual([{ text: "u" }]);
  });

  it.each([
    ["OpenAI", (fetch: FetchLike) => new OpenAiAdapter({ apiKey: "k", fetch })],
    [
      "Anthropic",
      (fetch: FetchLike) =>
        new AnthropicAdapter({ authToken: "t", baseUrl: "https://x.test", customHeaders: {}, fetch }),
    ],
  ])("%s refuses a video before any network call", async (_name, build) => {
    const { fetch, bodies } = recordingFetch();
    const error = await build(fetch)
      .call(params(WITH_VIDEO))
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error).toMatchObject({ reason: "HTTP_4XX", httpStatus: 400 });
    expect(bodies).toHaveLength(0);
  });
});
