import { projectQuotaGroup, quotaFailure, readQuotaRefusal } from "./quota";

function refusal(quotaError: string, details?: { rateScope?: string; rateName?: string; retryDelay?: string }) {
  const error = {
    errorCode: { quotaError },
    message: "Too many requests.",
    ...(details === undefined ? {} : { details: { quotaErrorDetails: details } }),
  };
  return { error: { code: 429, status: "RESOURCE_EXHAUSTED", details: [{ errors: [error] }] } };
}

const HOUR_MS = 3_600_000;

describe("readQuotaRefusal", () => {
  it("reads the wait wherever Google nests it", () => {
    expect(readQuotaRefusal(refusal("RESOURCE_TEMPORARILY_EXHAUSTED", { retryDelay: "30s" })).delayMs).toBe(30_000);
    expect(readQuotaRefusal({ retryDelay: "1.5s" }).delayMs).toBe(1_500);
  });

  it("uses a default wait when there is none or it is not a duration", () => {
    for (const body of [null, "retryDelay", { error: { code: 429 } }, { retryDelay: "soon" }]) {
      expect(readQuotaRefusal(body)).toMatchObject({ delayMs: 60_000, projectWide: false });
    }
  });

  it("keeps the wait of one Ad Account between one second and ten minutes", () => {
    expect(readQuotaRefusal({ retryDelay: "0s" }).delayMs).toBe(1_000);
    expect(readQuotaRefusal({ retryDelay: "86400s" }).delayMs).toBe(600_000);
    const account = refusal("RESOURCE_EXHAUSTED", { rateScope: "ACCOUNT", retryDelay: "86400s" });
    expect(readQuotaRefusal(account)).toMatchObject({ delayMs: 600_000, projectWide: false });
  });

  it("waits as long as Google asks for a spent project quota, up to an hour", () => {
    const spent = (retryDelay: string) => refusal("RESOURCE_EXHAUSTED", { rateScope: "DEVELOPER", retryDelay });
    expect(readQuotaRefusal(spent("1800s"))).toMatchObject({ delayMs: 1_800_000, projectWide: true });
    expect(readQuotaRefusal(spent("50000s"))).toMatchObject({ delayMs: HOUR_MS, projectWide: true });
  });

  it("takes a spent daily quota for the project's when Google names no scope", () => {
    expect(readQuotaRefusal(refusal("RESOURCE_EXHAUSTED"))).toMatchObject({ delayMs: 600_000, projectWide: true });
    expect(readQuotaRefusal(refusal("RESOURCE_EXHAUSTED", { rateScope: "UNKNOWN" })).projectWide).toBe(true);
  });

  it("does not take the status every 429 has for a spent daily quota", () => {
    const body = { error: { code: 429, status: "RESOURCE_EXHAUSTED" } };
    expect(readQuotaRefusal(body)).toMatchObject({ delayMs: 60_000, projectWide: false });
    expect(readQuotaRefusal(refusal("RESOURCE_TEMPORARILY_EXHAUSTED")).projectWide).toBe(false);
  });
});

describe("projectQuotaGroup", () => {
  it("puts the service accounts of one project together", () => {
    expect(projectQuotaGroup("flyer@ads-reader.iam.gserviceaccount.com")).toBe("ads-reader");
    expect(projectQuotaGroup("Growth@Ads-Reader.iam.gserviceaccount.com")).toBe("ads-reader");
    expect(projectQuotaGroup("growth@other.iam.gserviceaccount.com")).toBe("other");
  });

  it("keeps default service accounts apart, because their host names no project", () => {
    const one = projectQuotaGroup("1-compute@developer.gserviceaccount.com");
    expect(one).toBe("1-compute@developer.gserviceaccount.com");
    expect(projectQuotaGroup("2-compute@developer.gserviceaccount.com")).not.toBe(one);
  });
});

describe("quotaFailure", () => {
  const EMAIL = "flyer@ads-reader.iam.gserviceaccount.com";

  it("names the group only when the whole project is out of quota, and says which quota it was", () => {
    const details = { rateScope: "DEVELOPER", rateName: "Daily operations", retryDelay: "7200s" };
    const project = quotaFailure(refusal("RESOURCE_EXHAUSTED", details), EMAIL);
    expect(project).toMatchObject({ origin: "platform", retryAfterMs: HOUR_MS, quotaGroup: "ads-reader" });
    expect(project.dailyQuota).toBe(true);
    expect(project.message).toBe(
      "rate limited, retry after 3600000 ms (quota error RESOURCE_EXHAUSTED, scope DEVELOPER, " +
        "rate Daily operations, Google asked for 7200s)",
    );
    const account = quotaFailure(refusal("RESOURCE_TEMPORARILY_EXHAUSTED", { rateScope: "ACCOUNT" }), EMAIL);
    expect(account.quotaGroup).toBeUndefined();
    expect(account.dailyQuota).toBe(false);
  });
});
