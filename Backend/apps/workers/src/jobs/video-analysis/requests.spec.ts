import { checkRecord, createVideoAnalysisTick, MAX_REQUESTS_PER_TICK } from "./requests";

import type { RequestResult, StatusResult, VideoAnalysisApi } from "./client";
import type { CandidateQuery, OpenRequest, RequestRecord, VideoAnalysisStore, VideoCandidate } from "./types";

const NOW = new Date("2026-12-19T06:00:00Z");
const SETTINGS = { baseUrl: "https://am.example.test", apiKey: "k", pageSize: 10, timeoutMs: 1000, maxPagesPerRun: 1 };

class FakeStore implements VideoAnalysisStore {
  missing = false;
  pending: VideoCandidate[] = [];
  open: OpenRequest[] = [];
  queries: CandidateQuery[] = [];
  requests: { videoId: string; record: RequestRecord }[] = [];
  checks: { videoId: string; record: Omit<RequestRecord, "requestId"> }[] = [];
  missingSince: Date | null = null;

  endpointMissingSince(since: Date): Promise<boolean> {
    this.missingSince = since;
    return Promise.resolve(this.missing);
  }
  candidates(query: CandidateQuery): Promise<VideoCandidate[]> {
    this.queries.push(query);
    return Promise.resolve(this.pending.slice(0, query.limit));
  }
  recordRequest(candidate: VideoCandidate, record: RequestRecord): Promise<void> {
    this.requests.push({ videoId: candidate.videoId, record });
    return Promise.resolve();
  }
  duePolls(): Promise<OpenRequest[]> {
    return Promise.resolve(this.open);
  }
  recordCheck(open: OpenRequest, record: Omit<RequestRecord, "requestId">): Promise<void> {
    this.checks.push({ videoId: open.videoId, record });
    return Promise.resolve();
  }
}

function candidate(videoId: string): VideoCandidate {
  return { videoId, adAccountExternalId: "act_1", spendUsd: "500" };
}

function setup(
  requests: (videoId: string) => RequestResult,
  statuses: (id: string) => StatusResult = () => ({ kind: "not_found" }),
) {
  const store = new FakeStore();
  const sent: string[] = [];
  const api: VideoAnalysisApi = {
    request: (input) => {
      sent.push(input.videoId);
      return Promise.resolve(requests(input.videoId));
    },
    status: (id) => Promise.resolve(statuses(id)),
  };
  const warnings: string[] = [];
  const tick = createVideoAnalysisTick({
    settings: { current: () => Promise.resolve(SETTINGS) },
    api: () => api,
    store,
    minSpendUsd: "200",
    logger: { info: () => undefined, warn: (m) => warnings.push(m) },
    now: () => NOW,
  });
  return { store, sent, warnings, tick };
}

const queued = (videoId: string): RequestResult => ({
  kind: "answered",
  requestId: `r-${videoId}`,
  status: "queued",
  reason: null,
});

describe("createVideoAnalysisTick", () => {
  it("is disabled without an Ads Management connection", async () => {
    const tick = createVideoAnalysisTick({
      settings: { current: () => Promise.resolve(null) },
      api: () => {
        throw new Error("no api without a connection");
      },
      store: new FakeStore(),
      minSpendUsd: "200",
      logger: { info: () => undefined, warn: () => undefined },
    });
    expect(await tick()).toEqual({ status: "disabled" });
  });

  it("asks for at most 50 candidates over the last 30 reporting days and records each answer", async () => {
    const { store, sent, tick } = setup(queued);
    store.pending = [candidate("v1"), candidate("v2")];

    const outcome = await tick();

    expect(store.queries).toEqual([
      { minSpendUsd: "200", spendSince: "2026-11-20", now: NOW, limit: MAX_REQUESTS_PER_TICK },
    ]);
    expect(sent).toEqual(["v1", "v2"]);
    expect(store.requests.map((item) => item.record)).toEqual([
      { requestId: "r-v1", status: "queued", reason: null },
      { requestId: "r-v2", status: "queued", reason: null },
    ]);
    expect(outcome).toMatchObject({ status: "ran", requested: 2, queued: 2, stopped: null });
  });

  it("records a missing endpoint, warns once and stops; later ticks back off without calling", async () => {
    const { store, sent, warnings, tick } = setup(() => ({ kind: "endpoint_missing" }));
    store.pending = [candidate("v1"), candidate("v2")];

    expect(await tick()).toMatchObject({ stopped: "endpoint_missing", requested: 0 });
    expect(store.requests).toEqual([
      { videoId: "v1", record: { requestId: null, status: "rejected", reason: "endpoint_missing" } },
    ]);
    expect(sent).toEqual(["v1"]);

    store.missing = true;
    expect(await tick()).toMatchObject({ stopped: "backing_off" });
    expect(sent).toEqual(["v1"]);
    expect(store.missingSince).toEqual(new Date("2026-12-18T06:00:00Z"));

    store.missing = false;
    await tick();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/video-analyses endpoint/);
  });

  it("stops on rate limiting, whether as HTTP 429 or as a rejected/rate_limited answer", async () => {
    const http = setup(() => ({ kind: "rate_limited" }));
    http.store.pending = [candidate("v1"), candidate("v2")];
    expect(await http.tick()).toMatchObject({ stopped: "rate_limited" });
    expect(http.store.requests).toEqual([
      { videoId: "v1", record: { requestId: null, status: "rejected", reason: "rate_limited" } },
    ]);

    const answer = setup(() => ({ kind: "answered", requestId: null, status: "rejected", reason: "rate_limited" }));
    answer.store.pending = [candidate("v1"), candidate("v2")];
    expect(await answer.tick()).toMatchObject({ stopped: "rate_limited", rejected: 1 });
    expect(answer.sent).toEqual(["v1"]);
  });

  it("keeps going past unknown_account and stops without recording when Ads Management is down", async () => {
    const rejected = setup(() => ({
      kind: "answered",
      requestId: null,
      status: "rejected",
      reason: "unknown_account",
    }));
    rejected.store.pending = [candidate("v1"), candidate("v2")];
    expect(await rejected.tick()).toMatchObject({ rejected: 2, stopped: null });

    const down = setup(() => ({ kind: "unavailable", detail: "HTTP 503" }));
    down.store.pending = [candidate("v1")];
    down.store.open = [{ videoId: "v0", requestId: "r-0" }];
    expect(await down.tick()).toMatchObject({ stopped: "unavailable", polled: 0 });
    expect(down.store.requests).toEqual([]);
    expect(down.warnings[0]).toBe("video-analysis: request failed (HTTP 503); retrying next tick");
  });

  it("checks requests queued for an hour and stores what Ads Management says", async () => {
    const { store, tick } = setup(queued, (id) =>
      id === "r-gone"
        ? { kind: "not_found" }
        : {
            kind: "answered",
            status: "done",
            videoFactsStatus: "failed",
            videoFactsError: "not_permitted",
            reason: null,
          },
    );
    store.open = [
      { videoId: "v1", requestId: "r-1" },
      { videoId: "v2", requestId: "r-gone" },
    ];

    expect(await tick()).toMatchObject({ polled: 2 });
    expect(store.checks).toEqual([
      { videoId: "v1", record: { status: "failed", reason: "not_permitted" } },
      { videoId: "v2", record: { status: "rejected", reason: "request_missing" } },
    ]);
  });
});

describe("checkRecord", () => {
  const answered = (fields: Partial<Extract<StatusResult, { kind: "answered" }>>) => ({
    kind: "answered" as const,
    status: "queued",
    videoFactsStatus: null,
    videoFactsError: null,
    reason: null,
    ...fields,
  });

  it("closes on final facts and keeps an unknown status queued", () => {
    expect(checkRecord(answered({ videoFactsStatus: "ready" }))).toEqual({ status: "done", reason: null });
    expect(checkRecord(answered({ videoFactsStatus: "not_video" }))).toEqual({ status: "failed", reason: "not_video" });
    expect(checkRecord(answered({ status: "rejected", reason: "unknown_account" }))).toEqual({
      status: "rejected",
      reason: "unknown_account",
    });
    expect(checkRecord(answered({ status: "already_ready" }))).toEqual({ status: "already_ready", reason: null });
    expect(checkRecord(answered({ status: "processing", videoFactsStatus: "pending" }))).toEqual({
      status: "queued",
      reason: null,
    });
  });
});
