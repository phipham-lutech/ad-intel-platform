// Statuses of video_analysis_requests (migration ext_010).
export type RequestStatus = "queued" | "already_ready" | "rejected" | "failed" | "done";

// A Meta video worth analyzing: its Creative spent at least the threshold in the window and it has no usable facts.
export interface VideoCandidate {
  videoId: string;
  adAccountExternalId: string;
  spendUsd: string;
}

export interface OpenRequest {
  videoId: string;
  requestId: string;
}

export interface RequestRecord {
  requestId: string | null;
  status: RequestStatus;
  reason: string | null;
}

export interface CandidateQuery {
  minSpendUsd: string;
  // First reporting date of the spend window (YYYY-MM-DD).
  spendSince: string;
  now: Date;
  limit: number;
}

export interface VideoAnalysisStore {
  // True while a POST found the endpoint missing within the back-off window.
  endpointMissingSince(since: Date): Promise<boolean>;
  // Highest spend first; skips videos with ready or pending facts and videos whose request is open or backing off.
  candidates(query: CandidateQuery): Promise<VideoCandidate[]>;
  recordRequest(candidate: VideoCandidate, record: RequestRecord, at: Date): Promise<void>;
  // Queued or already_ready requests not checked for an hour, oldest check first.
  duePolls(now: Date, limit: number): Promise<OpenRequest[]>;
  recordCheck(open: OpenRequest, record: Omit<RequestRecord, "requestId">, at: Date): Promise<void>;
}

export type VideoAnalysisOutcome =
  | { status: "disabled" }
  | {
      status: "ran";
      requested: number;
      queued: number;
      alreadyReady: number;
      rejected: number;
      polled: number;
      stopped: "endpoint_missing" | "backing_off" | "rate_limited" | "unauthorized" | "unavailable" | null;
    };
