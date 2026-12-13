import { quotaDelayMs } from "./search";

describe("quotaDelayMs", () => {
  it("reads retryDelay wherever Google nests it", () => {
    const deep = { error: { details: [{ errors: [{ details: { quotaErrorDetails: { retryDelay: "30s" } } }] }] } };
    expect(quotaDelayMs(deep)).toBe(30_000);
    expect(quotaDelayMs({ retryDelay: "1.5s" })).toBe(1_500);
  });

  it("uses a default wait when there is none or it is not a duration", () => {
    expect(quotaDelayMs(null)).toBe(60_000);
    expect(quotaDelayMs({ error: { code: 429 } })).toBe(60_000);
    expect(quotaDelayMs({ retryDelay: "soon" })).toBe(60_000);
    expect(quotaDelayMs("retryDelay")).toBe(60_000);
  });

  it("keeps the wait between one second and ten minutes", () => {
    expect(quotaDelayMs({ retryDelay: "0s" })).toBe(1_000);
    expect(quotaDelayMs({ retryDelay: "86400s" })).toBe(600_000);
  });
});
