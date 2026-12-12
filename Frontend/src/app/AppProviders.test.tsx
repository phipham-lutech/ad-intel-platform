import { describe, expect, it, vi } from "vitest";

import { ApiError } from "../api/client";

import { createQueryClient } from "./AppProviders";

const runFailingMutation = async (error: ApiError, meta?: Record<string, unknown>) => {
  const client = createQueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => Promise.reject(error),
    ...(meta === undefined ? {} : { meta }),
  });
  await mutation.execute(undefined).catch(() => undefined);
  return invalidate;
};

describe("createQueryClient", () => {
  it("re-checks the session when a mutation fails with 401", async () => {
    const invalidate = await runFailingMutation(new ApiError("UNAUTHENTICATED", {}, 401));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["me"] });
  });

  it("re-checks the session when a mutation is blocked by 2FA enrolment", async () => {
    const invalidate = await runFailingMutation(new ApiError("TWO_FACTOR_REQUIRED", {}, 403));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["me"] });
  });

  it("leaves auth-flow mutations and step-up prompts alone", async () => {
    expect(
      await runFailingMutation(new ApiError("INVALID_CREDENTIALS", {}, 401), { authFlow: true }),
    ).not.toHaveBeenCalled();
    expect(await runFailingMutation(new ApiError("STEP_UP_REQUIRED", {}, 401))).not.toHaveBeenCalled();
    expect(await runFailingMutation(new ApiError("VALIDATION_FAILED", {}, 400))).not.toHaveBeenCalled();
  });
});
