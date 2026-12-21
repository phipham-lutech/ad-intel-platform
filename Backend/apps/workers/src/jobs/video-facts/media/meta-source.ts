import { GraphApiError, type GraphGetter, type MetaCredential } from "@adintel/platform-clients";

export interface MetaSourceDeps {
  readonly graph: GraphGetter;
  readonly credential: MetaCredential;
}

export type MetaSourceResult =
  | { readonly kind: "ok"; readonly url: string; readonly durationMs: number | null }
  | { readonly kind: "failed"; readonly error: "not_permitted" | "source_unavailable" }
  | { readonly kind: "retry"; readonly reason: string };

interface VideoNode {
  readonly from?: { readonly id?: string };
  readonly length?: number;
  readonly status?: { readonly video_status?: string };
}

interface PageNode {
  readonly access_token?: string;
}

interface SourceNode {
  readonly source?: string;
}

// Meta codes that mean "this token may not read it": 3 and 10 (capability / permission), 100 (invalid parameter, also
// what Graph answers for an object the token cannot see), 200-299 (permissions) and 803 (no such alias or object).
const PERMISSION_CODES: ReadonlySet<number> = new Set([3, 10, 100, 803]);

function isPermissionCode(code: number | undefined): boolean {
  return code !== undefined && (PERMISSION_CODES.has(code) || (code >= 200 && code <= 299));
}

type Failure = Extract<MetaSourceResult, { kind: "failed" | "retry" }>;

// Only the kind and the Meta code are looked at: the message of a Graph error may quote the request.
function failureOf(error: unknown): Failure {
  if (!(error instanceof GraphApiError)) throw error;
  if (error.kind === "TRANSIENT" || error.kind === "RATE_LIMIT") return { kind: "retry", reason: error.kind };
  if (error.kind === "AUTH") return { kind: "retry", reason: "AUTH" };
  if (error.httpStatus === 404) return { kind: "failed", error: "source_unavailable" };
  return { kind: "failed", error: isPermissionCode(error.metaCode) ? "not_permitted" : "source_unavailable" };
}

function secureUrl(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

// The source URL of a Meta ad video. The system token can read the video node but Meta only returns `source` to a
// token of the Page that owns the video, so: video -> owner Page -> Page token -> `source`. Nothing here logs or
// returns the tokens, the URL is only handed back to the caller, and no response body ever reaches an error.
export async function resolveMetaVideoSource(deps: MetaSourceDeps, videoId: string): Promise<MetaSourceResult> {
  const { graph, credential } = deps;
  let node: VideoNode;
  try {
    node = await graph.get<VideoNode>(videoId, { fields: "from,length,status" }, credential);
  } catch (error) {
    return failureOf(error);
  }
  const videoStatus = node.status?.video_status;
  if (videoStatus !== undefined && videoStatus !== "ready") return { kind: "failed", error: "source_unavailable" };
  const pageId = node.from?.id;
  if (pageId === undefined || pageId === "") return { kind: "failed", error: "not_permitted" };

  let pageToken: string | undefined;
  try {
    pageToken = (await graph.get<PageNode>(pageId, { fields: "access_token" }, credential)).access_token;
  } catch (error) {
    return failureOf(error);
  }
  if (pageToken === undefined || pageToken === "") return { kind: "failed", error: "not_permitted" };

  let source: string | undefined;
  try {
    source = (await graph.get<SourceNode>(videoId, { fields: "source" }, { ...credential, token: pageToken })).source;
  } catch (error) {
    return failureOf(error);
  }
  if (source === undefined || source === "") return { kind: "failed", error: "not_permitted" };
  const url = secureUrl(source);
  if (url === null) return { kind: "failed", error: "source_unavailable" };

  const seconds = node.length;
  const durationMs =
    typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
  return { kind: "ok", url, durationMs };
}
