import { GraphApiError, type GraphErrorKind, type MetaCredential } from "@adintel/platform-clients";

import { resolveMetaVideoSource } from "./meta-source";

const CREDENTIAL: MetaCredential = { token: "SYSTEM_TOKEN", appId: "app-1", appSecret: "secret-1" };
const SOURCE_URL = "https://scontent.example.fbcdn.net/v/video.mp4?oe=6A4F1B2C&sig=abc";

type Reply = unknown;

function graphOf(replies: Reply[]) {
  const calls: { path: string; params: Record<string, string>; token: string }[] = [];
  return {
    calls,
    graph: {
      get: (path: string, params: Record<string, string>, credential: MetaCredential): Promise<never> => {
        calls.push({ path, params, token: credential.token });
        const reply = replies.shift();
        if (reply instanceof Error) return Promise.reject(reply);
        return Promise.resolve(reply as never);
      },
    },
  };
}

const graphError = (kind: GraphErrorKind, metaCode: number | undefined, httpStatus: number): GraphApiError =>
  new GraphApiError("Graph API error", kind, metaCode, undefined, httpStatus);

const okReplies = (): Reply[] => [
  { id: "v1", from: { id: "page-9" }, length: 17.809, status: { video_status: "ready" } },
  { access_token: "PAGE_TOKEN", id: "page-9" },
  { id: "v1", source: SOURCE_URL },
];

describe("resolveMetaVideoSource", () => {
  it("reads the owner Page, then the source with that Page's token", async () => {
    const { graph, calls } = graphOf(okReplies());
    const result = await resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1");
    expect(result).toEqual({ kind: "ok", url: SOURCE_URL, durationMs: 17_809 });
    expect(calls).toEqual([
      { path: "v1", params: { fields: "from,length,status" }, token: "SYSTEM_TOKEN" },
      { path: "page-9", params: { fields: "access_token" }, token: "SYSTEM_TOKEN" },
      { path: "v1", params: { fields: "source" }, token: "PAGE_TOKEN" },
    ]);
  });

  it("returns a null duration when Meta gives no length", async () => {
    const replies = okReplies();
    replies[0] = { id: "v1", from: { id: "page-9" } };
    const { graph } = graphOf(replies);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toMatchObject({
      kind: "ok",
      durationMs: null,
    });
  });

  it.each([
    ["no owner", [{ id: "v1", length: 5 }]],
    ["no page token", [{ id: "v1", from: { id: "p" } }, { id: "p" }]],
    ["no source", [{ id: "v1", from: { id: "p" } }, { access_token: "T" }, { id: "v1" }]],
    ["empty source", [{ id: "v1", from: { id: "p" } }, { access_token: "T" }, { source: "" }]],
  ])("is not_permitted when there is %s", async (_name, replies) => {
    const { graph } = graphOf(replies);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "failed",
      error: "not_permitted",
    });
  });

  it("is source_unavailable when the video is not ready", async () => {
    const replies = okReplies();
    replies[0] = { id: "v1", from: { id: "p" }, status: { video_status: "processing" } };
    const { graph, calls } = graphOf(replies);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "failed",
      error: "source_unavailable",
    });
    expect(calls).toHaveLength(1);
  });

  it("refuses a source that is not https", async () => {
    const replies = okReplies();
    replies[2] = { source: "http://scontent.example.fbcdn.net/v.mp4" };
    const { graph } = graphOf(replies);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "failed",
      error: "source_unavailable",
    });
  });

  it.each([
    ["TRANSIENT", 1, 500, "TRANSIENT"],
    ["RATE_LIMIT", 17, 400, "RATE_LIMIT"],
    ["AUTH", 190, 400, "AUTH"],
  ] as const)("retries later on a %s error", async (kind, code, status, reason) => {
    const { graph } = graphOf([graphError(kind, code, status)]);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "retry",
      reason,
    });
  });

  it.each([
    [404, undefined, "source_unavailable"],
    [400, 100, "not_permitted"],
    [403, 10, "not_permitted"],
    [400, 200, "not_permitted"],
    [400, 999, "source_unavailable"],
  ] as const)("maps a permanent error (http %s, code %s) to %s", async (status, code, expected) => {
    const { graph } = graphOf([graphError("PERMANENT", code, status)]);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "failed",
      error: expected,
    });
  });

  it("maps errors of the page and source steps too", async () => {
    const first = graphOf([okReplies()[0], graphError("PERMANENT", 100, 400)]);
    await expect(resolveMetaVideoSource({ graph: first.graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "failed",
      error: "not_permitted",
    });
    const second = graphOf([okReplies()[0], okReplies()[1], graphError("TRANSIENT", 2, 503)]);
    await expect(resolveMetaVideoSource({ graph: second.graph, credential: CREDENTIAL }, "v1")).resolves.toEqual({
      kind: "retry",
      reason: "TRANSIENT",
    });
  });

  it("never puts a token or the URL into a failure result", async () => {
    const { graph } = graphOf([graphError("PERMANENT", 100, 400)]);
    const result = await resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1");
    expect(JSON.stringify(result)).not.toMatch(/TOKEN|secret|fbcdn/u);
  });

  it("rethrows an error that is not a Graph error", async () => {
    const { graph } = graphOf([new TypeError("bug")]);
    await expect(resolveMetaVideoSource({ graph, credential: CREDENTIAL }, "v1")).rejects.toThrow("bug");
  });
});
