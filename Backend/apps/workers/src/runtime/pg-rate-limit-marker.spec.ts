import { PgRateLimitMarker } from "./pg-rate-limit-marker";

const UNTIL = new Date("2026-12-25T02:37:00.000Z");
const PULL = { platform: "meta", accountId: "act_1", date: "2026-12-25", kind: "delivery", until: UNTIL };

describe("PgRateLimitMarker", () => {
  it("records the wait of a delivery pull and ignores the other kinds", async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const marker = new PgRateLimitMarker({ query }, jest.fn());

    await marker.putOff({ ...PULL, kind: "structure" });
    expect(query).not.toHaveBeenCalled();

    await marker.putOff(PULL);
    expect(query).toHaveBeenCalledWith(expect.any(String), ["meta", "act_1", UNTIL.toISOString(), "2026-12-25"]);
  });

  it("warns instead of failing the pull when the wait cannot be written", async () => {
    const failure = new Error("db down");
    const warn = jest.fn();
    const marker = new PgRateLimitMarker({ query: () => Promise.reject(failure) }, warn);

    await expect(marker.putOff(PULL)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.any(String), failure);
  });
});
