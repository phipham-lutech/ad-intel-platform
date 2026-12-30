import { RateLimitedError } from "../../runtime";

const MS_PER_SECOND = 1000;
const MINUTE_MS = 60 * MS_PER_SECOND;
const DEFAULT_DELAY_MS = MINUTE_MS;
const MAX_DELAY_MS = 10 * MINUTE_MS;
// A spent daily quota comes back over hours. One look an hour costs next to nothing and still notices a raised access
// level soon.
const MAX_PROJECT_DELAY_MS = 60 * MINUTE_MS;
const MAX_DEPTH = 8;
const MAX_NAME_LENGTH = 120;
const RETRY_DELAY_PATTERN = /^\d+(?:\.\d+)?s$/;
const SERVICE_ACCOUNT_HOST = ".iam.gserviceaccount.com";

export interface QuotaRefusal {
  delayMs: number;
  projectWide: boolean;
  dailyQuota: boolean;
  detail: string;
}

function findText(value: unknown, name: string, accept: (text: string) => boolean, depth = 0): string | null {
  if (depth > MAX_DEPTH || typeof value !== "object" || value === null) {
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === name && typeof child === "string" && accept(child)) {
      return child;
    }
    const nested = findText(child, name, accept, depth + 1);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

// A 429 of Google Ads carries error.details[].errors[]: errorCode.quotaError says which quota refused the request, and
// details.quotaErrorDetails holds rateScope, rateName and retryDelay ("30s"). The scope DEVELOPER is the quota of the
// Google Cloud project, which every service account of that project spends from.
// UNVERIFIED(SPK-001): where Google Ads puts the quota retry delay of a 429
export function readQuotaRefusal(body: unknown): QuotaRefusal {
  const any = (): boolean => true;
  const quotaError = findText(body, "quotaError", any);
  const rateScope = findText(body, "rateScope", any);
  const rateName = findText(body, "rateName", any);
  const retryDelay = findText(body, "retryDelay", (text) => RETRY_DELAY_PATTERN.test(text));

  const dailyQuota = quotaError === "RESOURCE_EXHAUSTED";
  const projectWide = rateScope === "DEVELOPER" || (dailyQuota && rateScope !== "ACCOUNT");
  const asked = retryDelay === null ? null : Math.ceil(Number(retryDelay.slice(0, -1)) * MS_PER_SECOND);
  const wanted = asked ?? (projectWide && dailyQuota ? MAX_DELAY_MS : DEFAULT_DELAY_MS);
  const longest = projectWide ? MAX_PROJECT_DELAY_MS : MAX_DELAY_MS;
  const shown = (text: string | null): string => text?.slice(0, MAX_NAME_LENGTH) ?? "none";
  return {
    delayMs: Math.min(longest, Math.max(MS_PER_SECOND, wanted)),
    projectWide,
    dailyQuota,
    detail:
      `quota error ${shown(quotaError)}, scope ${shown(rateScope)}, rate ${shown(rateName)}, ` +
      `Google asked for ${shown(retryDelay)}`,
  };
}

// Service accounts made in a project are named after it. The default ones share one host across projects, so there the
// whole address is the closest thing to a project.
export function projectQuotaGroup(clientEmail: string): string {
  const email = clientEmail.toLowerCase();
  const host = email.slice(email.lastIndexOf("@") + 1);
  return host.endsWith(SERVICE_ACCOUNT_HOST) ? host.slice(0, -SERVICE_ACCOUNT_HOST.length) : email;
}

export function quotaFailure(body: unknown, clientEmail: string): RateLimitedError {
  const { delayMs, projectWide, dailyQuota, detail } = readQuotaRefusal(body);
  return new RateLimitedError(delayMs, "platform", {
    detail,
    ...(projectWide ? { quotaGroup: projectQuotaGroup(clientEmail), dailyQuota } : {}),
  });
}
