import { REJECTED_RETRY_SECS } from "./pg-store";

import type { StatusResult, VideoAnalysisApi } from "./client";
import type { RequestRecord, VideoAnalysisOutcome, VideoAnalysisStore } from "./types";
import type { AdsManagementSettings } from "../../pullers/ads-management/config";
import type { AdsManagementSettingsSource } from "../../pullers/ads-management/settings-source";

export const VIDEO_ANALYSIS_JOB = "video-analysis-requests";
export const MAX_REQUESTS_PER_TICK = 50;
export const MAX_POLLS_PER_TICK = 50;
export const SPEND_WINDOW_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface VideoAnalysisLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface VideoAnalysisDeps {
  settings: AdsManagementSettingsSource;
  api: (settings: AdsManagementSettings) => VideoAnalysisApi;
  store: VideoAnalysisStore;
  minSpendUsd: string;
  logger: VideoAnalysisLogger;
  now?: () => Date;
}

type Stop = Exclude<Extract<VideoAnalysisOutcome, { status: "ran" }>["stopped"], null>;

function spendSince(now: Date): string {
  return new Date(now.getTime() - (SPEND_WINDOW_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
}

// What a status check means for the request. Final facts close it (ready → done, failed and not_video → failed); a
// status the contract does not list leaves it queued so it is checked again in an hour.
export function checkRecord(result: Extract<StatusResult, { kind: "answered" }>): Omit<RequestRecord, "requestId"> {
  if (result.videoFactsStatus === "ready") return { status: "done", reason: null };
  if (result.videoFactsStatus === "failed") return { status: "failed", reason: result.videoFactsError ?? "failed" };
  if (result.videoFactsStatus === "not_video") return { status: "failed", reason: "not_video" };
  if (result.status === "rejected") return { status: "rejected", reason: result.reason ?? "rejected" };
  if (result.status === "already_ready") return { status: "already_ready", reason: null };
  return { status: "queued", reason: null };
}

// One tick of the video analysis requests (contract §5): ask Ads Management to analyze the highest-spend Meta videos
// that have no facts, then check requests that have been queued for an hour. Ads Management problems end the tick and
// are retried by the next one; nothing here throws for them. A missing endpoint (404, not deployed yet) is recorded,
// warned about once and backs every request off for a day.
export function createVideoAnalysisTick(deps: VideoAnalysisDeps): () => Promise<VideoAnalysisOutcome> {
  let warnedMissing = false;
  return async () => {
    const settings = await deps.settings.current();
    if (settings === null) return { status: "disabled" };
    const api = deps.api(settings);
    const now = deps.now ? deps.now() : new Date();
    const outcome = { requested: 0, queued: 0, alreadyReady: 0, rejected: 0, polled: 0 };
    let stopped: Stop | null = null;

    if (await deps.store.endpointMissingSince(new Date(now.getTime() - REJECTED_RETRY_SECS * 1000))) {
      stopped = "backing_off";
    } else {
      const candidates = await deps.store.candidates({
        minSpendUsd: deps.minSpendUsd,
        spendSince: spendSince(now),
        now,
        limit: MAX_REQUESTS_PER_TICK,
      });
      for (const candidate of candidates) {
        const result = await api.request({
          adAccountExternalId: candidate.adAccountExternalId,
          videoId: candidate.videoId,
        });
        if (result.kind === "endpoint_missing") {
          await deps.store.recordRequest(
            candidate,
            { requestId: null, status: "rejected", reason: "endpoint_missing" },
            now,
          );
          if (!warnedMissing) {
            deps.logger.warn("video-analysis: Ads Management has no video-analyses endpoint yet; retrying in 24 h");
          }
          warnedMissing = true;
          stopped = "endpoint_missing";
          break;
        }
        if (result.kind === "rate_limited") {
          await deps.store.recordRequest(
            candidate,
            { requestId: null, status: "rejected", reason: "rate_limited" },
            now,
          );
          stopped = "rate_limited";
          break;
        }
        if (result.kind === "unauthorized" || result.kind === "unavailable") {
          const detail = result.kind === "unauthorized" ? `HTTP ${String(result.httpStatus)}` : result.detail;
          deps.logger.warn(`video-analysis: request failed (${detail}); retrying next tick`);
          stopped = result.kind;
          break;
        }
        warnedMissing = false;
        outcome.requested += 1;
        const { requestId, status, reason } = result;
        await deps.store.recordRequest(candidate, { requestId, status, reason }, now);
        if (result.status === "queued") outcome.queued += 1;
        else if (result.status === "already_ready") outcome.alreadyReady += 1;
        else outcome.rejected += 1;
        if (result.status === "rejected" && result.reason === "rate_limited") {
          stopped = "rate_limited";
          break;
        }
      }
    }

    if (stopped !== "unauthorized" && stopped !== "unavailable") {
      for (const open of await deps.store.duePolls(now, MAX_POLLS_PER_TICK)) {
        const result = await api.status(open.requestId);
        if (result.kind === "unauthorized" || result.kind === "unavailable") {
          const detail = result.kind === "unauthorized" ? `HTTP ${String(result.httpStatus)}` : result.detail;
          deps.logger.warn(`video-analysis: status check failed (${detail}); retrying next tick`);
          break;
        }
        const record =
          result.kind === "not_found"
            ? { status: "rejected" as const, reason: "request_missing" }
            : checkRecord(result);
        await deps.store.recordCheck(open, record, now);
        outcome.polled += 1;
      }
    }

    const ran: VideoAnalysisOutcome = { status: "ran", ...outcome, stopped };
    if (outcome.requested > 0 || outcome.polled > 0) deps.logger.info(`video-analysis tick ${JSON.stringify(ran)}`);
    return ran;
  };
}
