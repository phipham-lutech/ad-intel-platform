import { ADJUST_FAILURE_REASONS, AdjustPlatformError, adjustFailureOfStatus } from "./errors";

describe("adjustFailureOfStatus", () => {
  it("401 ⇒ ADJUST_TOKEN_REJECTED: Adjust does not accept the API token", () => {
    expect(adjustFailureOfStatus(401)).toBe("ADJUST_TOKEN_REJECTED");
  });

  it("403 ⇒ ADJUST_FORBIDDEN: the token is accepted but not allowed this request", () => {
    expect(adjustFailureOfStatus(403)).toBe("ADJUST_FORBIDDEN");
  });

  it.each([
    [400, "Invalid app tokens. No apps matching", "ADJUST_APP_REFUSED"],
    [400, "bad dimension", "ADJUST_REQUEST_REJECTED"],
    [404, "", "ADJUST_REQUEST_REJECTED"],
    [422, "", "ADJUST_REQUEST_REJECTED"],
    [429, "", "ADJUST_RATE_LIMITED"],
    [500, "", "ADJUST_UNAVAILABLE"],
  ])("HTTP %i (%s) ⇒ %s", (status, body, reason) => {
    expect(adjustFailureOfStatus(status, body)).toBe(reason);
  });
});

describe("AdjustPlatformError", () => {
  it("gives ADJUST_FORBIDDEN a fixed message of its own and the UNPROCESSABLE code", () => {
    const error = new AdjustPlatformError("ADJUST_FORBIDDEN", { httpStatus: 403 });
    expect(ADJUST_FAILURE_REASONS).toContain("ADJUST_FORBIDDEN");
    expect(error).toMatchObject({ reason: "ADJUST_FORBIDDEN", code: "UNPROCESSABLE", httpStatus: 403 });
    expect(error.message).not.toBe(new AdjustPlatformError("ADJUST_TOKEN_REJECTED").message);
  });
});
