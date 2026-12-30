import { GoogleCredentialError, GoogleRequestError } from "./errors";
import { RateLimitedError } from "../../runtime";
import {
  CUSTOMER,
  accountRecord,
  buildPuller,
  credentialRecord,
  jsonResponse,
  page,
  pullData,
} from "./testing/fake-google";

// One byte over the 8 MiB the Google client accepts per response.
const OVER_RESPONSE_CAP_BYTES = 32 * 1024 * 1024 + 1;

const REJECTED_KEY = () => jsonResponse(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." });

describe("a token error stops the Ad Account", () => {
  it("marks the credential as error and stops the job when Google rejects the key", async () => {
    const { handler, harness, google, store } = buildPuller({ token: REJECTED_KEY });
    const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(GoogleCredentialError);
    expect(failure).toMatchObject({ name: "UnrecoverableError", code: "GOOGLE_KEY_REJECTED" });
    expect(store.events.map((event) => event.type)).toEqual(["pending", "credential-error"]);
    expect(store.events[1]).toEqual({ type: "credential-error", code: "GOOGLE_KEY_REJECTED" });
    expect(google.adsCalls).toHaveLength(0);
    expect(harness.published).toHaveLength(0);
    expect(harness.objects.puts).toBe(0);
  });

  it("does not call Google at all for the next job of an Ad Account whose credential is in error", async () => {
    const { handler, harness, google, store } = buildPuller({ token: REJECTED_KEY });
    await handler(pullData(), harness.context()).catch(() => undefined);
    const tokenCallsAfterFirst = google.tokenCalls();

    const next = await handler(pullData({ date: "2026-12-11" }), harness.context()).catch((error: unknown) => error);

    expect(next).toBeInstanceOf(GoogleCredentialError);
    expect(next).toMatchObject({ code: "CREDENTIAL_ERROR" });
    expect(google.tokenCalls()).toBe(tokenCallsAfterFirst);
    expect(google.adsCalls).toHaveLength(0);
    expect(store.events.filter((event) => event.type === "credential-error")).toHaveLength(1);
    expect(store.events.filter((event) => event.type === "pending")).toHaveLength(1);
  });

  it("marks the credential when the Ads API still answers 401 after a fresh token", async () => {
    const { handler, harness, google, store } = buildPuller({ ads: () => jsonResponse(401, { error: {} }) });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({ code: "GOOGLE_TOKEN_REJECTED" });
    // The first token, a new one after the 401, and another one while the key itself is checked.
    expect(google.tokenCalls()).toBe(3);
    expect(store.events.at(-1)).toEqual({ type: "credential-error", code: "GOOGLE_TOKEN_REJECTED" });
    expect(harness.published).toHaveLength(0);
  });

  it("keeps the credential when Google refuses one Ad Account with a 401 but still accepts the key", async () => {
    const { handler, harness, store } = buildPuller({
      ads: ({ url }) =>
        url.endsWith("customers:listAccessibleCustomers")
          ? jsonResponse(200, { resourceNames: ["customers/7837843880"] })
          : jsonResponse(401, { error: { status: "UNAUTHENTICATED" } }),
    });
    const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GoogleRequestError);
    expect(failure).toMatchObject({ name: "UnrecoverableError", reason: "access_denied", httpStatus: 401 });
    expect(store.events.some((event) => event.type === "credential-error")).toBe(false);
  });

  it("retries and keeps the credential when a 401 cannot be confirmed", async () => {
    const { handler, harness, store } = buildPuller({
      ads: ({ url }) =>
        url.endsWith("customers:listAccessibleCustomers") ? jsonResponse(503, {}) : jsonResponse(401, { error: {} }),
    });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({
      name: "GooglePlatformError",
      reason: "GOOGLE_UNAVAILABLE",
    });
    expect(store.events.some((event) => event.type === "credential-error")).toBe(false);
  });

  it("marks a secret that cannot be decrypted or read, and never calls Google", async () => {
    for (const secretEnc of ["{not json", JSON.stringify({ client_email: "only@x.iam.gserviceaccount.com" })]) {
      const account = accountRecord({ credential: credentialRecord({ secretEnc }) });
      const { handler, harness, google, store } = buildPuller({ account });
      await expect(handler(pullData(), harness.context())).rejects.toBeInstanceOf(GoogleCredentialError);
      expect(store.events.at(-1)).toEqual({ type: "credential-error", code: "GOOGLE_KEY_INVALID" });
      expect(google.fetch).not.toHaveBeenCalled();
    }
  });

  it("marks a malformed MCC login id as an invalid credential", async () => {
    const account = accountRecord({ credential: credentialRecord({ meta: { login_customer_id: "mcc" } }) });
    const { handler, harness, store } = buildPuller({ account });
    await expect(handler(pullData(), harness.context())).rejects.toBeInstanceOf(GoogleCredentialError);
    expect(store.events.at(-1)).toEqual({ type: "credential-error", code: "GOOGLE_KEY_INVALID" });
  });

  it("stops a job whose Ad Account has no credential or a disabled one without marking anything", async () => {
    const none = buildPuller({ account: accountRecord({ credential: null }) });
    await expect(none.handler(pullData(), none.harness.context())).rejects.toBeInstanceOf(GoogleCredentialError);
    const disabled = buildPuller({ account: accountRecord({ credential: credentialRecord({ status: "disabled" }) }) });
    await expect(disabled.handler(pullData(), disabled.harness.context())).rejects.toMatchObject({
      code: "CREDENTIAL_DISABLED",
    });
    expect(none.store.events).toHaveLength(0);
    expect(disabled.store.events).toHaveLength(0);
  });
});

describe("other failures", () => {
  it("delays the job with the wait Google asks for when the quota is spent", async () => {
    const body = {
      error: { code: 429, details: [{ errors: [{ details: { quotaErrorDetails: { retryDelay: "45s" } } }] }] },
    };
    const { handler, harness } = buildPuller({ ads: () => jsonResponse(429, body) });
    const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RateLimitedError);
    expect(failure).toMatchObject({ retryAfterMs: 45_000, origin: "platform" });
  });

  it("names the shared project and logs which quota it was when the project quota is spent", async () => {
    const quotaErrorDetails = { rateScope: "DEVELOPER", rateName: "Daily operations", retryDelay: "1800s" };
    const error = { errorCode: { quotaError: "RESOURCE_EXHAUSTED" }, details: { quotaErrorDetails } };
    const { handler, harness, warnings } = buildPuller({
      ads: () => jsonResponse(429, { error: { code: 429, details: [{ errors: [error] }] } }),
    });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({
      retryAfterMs: 1_800_000,
      origin: "platform",
      quotaGroup: "example-project",
      dailyQuota: true,
    });
    expect([...harness.quotaGroups]).toEqual(["example-project"]);
    const logged = warnings.filter((message) => message.includes("quota error RESOURCE_EXHAUSTED, scope DEVELOPER"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(CUSTOMER);
  });

  it("falls back to a default wait when a 429 names none", async () => {
    const { handler, harness } = buildPuller({ ads: () => jsonResponse(429, { error: { code: 429 } }) });
    await expect(handler(pullData(), harness.context())).rejects.toMatchObject({ retryAfterMs: 60_000 });
  });

  it("lets BullMQ retry on a server error, a timeout status or a lost connection", async () => {
    for (const status of [500, 503, 408]) {
      const { handler, harness } = buildPuller({ ads: () => jsonResponse(status, {}) });
      const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);
      expect(failure).toMatchObject({ name: "GooglePlatformError", reason: "GOOGLE_UNAVAILABLE" });
    }
    const offline = buildPuller();
    offline.google.fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(offline.handler(pullData(), offline.harness.context())).rejects.toMatchObject({
      name: "GooglePlatformError",
    });
  });

  it("stops without retry on access denied and leaves the credential alone", async () => {
    const { handler, harness, store } = buildPuller({
      ads: () => jsonResponse(403, { error: { status: "PERMISSION_DENIED" } }),
    });
    const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GoogleRequestError);
    expect(failure).toMatchObject({ name: "UnrecoverableError", reason: "access_denied", httpStatus: 403 });
    expect(store.events.some((event) => event.type === "credential-error")).toBe(false);
  });

  it("stops without retry when Google rejects the query or answers with something that is not a page", async () => {
    const rejected = buildPuller({ ads: () => jsonResponse(400, { error: {} }) });
    await expect(rejected.handler(pullData(), rejected.harness.context())).rejects.toMatchObject({
      reason: "bad_request",
    });
    const garbled = buildPuller({ ads: () => jsonResponse(200, { results: "no" }) });
    await expect(garbled.handler(pullData(), garbled.harness.context())).rejects.toMatchObject({
      reason: "bad_response",
    });
  });

  it("stops without retry when the answer is larger than the client accepts", async () => {
    const { handler, harness, store } = buildPuller({
      ads: () => new Response("x".repeat(OVER_RESPONSE_CAP_BYTES), { status: 200 }),
    });
    const failure = await handler(pullData(), harness.context()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GoogleRequestError);
    expect(failure).toMatchObject({ name: "UnrecoverableError", reason: "response_too_large", httpStatus: null });
    expect(store.events.some((event) => event.type === "credential-error")).toBe(false);
  });

  it("stops between pages when the lock is lost", async () => {
    const controller = new AbortController();
    const { handler, harness, google } = buildPuller({
      ads: () => {
        controller.abort(new Error("lock lost"));
        return page([], "more");
      },
    });
    await expect(handler(pullData(), harness.context({ signal: controller.signal }))).rejects.toThrow("lock lost");
    expect(google.adsCalls).toHaveLength(1);
  });

  it("rejects a job for an unknown Ad Account, a bad kind, or hours out of range without calling Google", async () => {
    const unknown = buildPuller({ account: null });
    await expect(unknown.handler(pullData(), unknown.harness.context())).rejects.toThrow(
      `unknown google ad account ${CUSTOMER}`,
    );
    const badKind = buildPuller();
    await expect(badKind.handler(pullData({ kind: "cohort" }), badKind.harness.context())).rejects.toThrow(
      /invalid google pull job/,
    );
    await expect(badKind.handler(pullData({ hours: [24] }), badKind.harness.context())).rejects.toThrow(
      /invalid google pull job/,
    );
    await expect(
      buildPuller({ account: accountRecord({ timezone: "Mars/Olympus" }) }).handler(
        pullData(),
        badKind.harness.context(),
      ),
    ).rejects.toThrow(/unknown time zone/);
    expect(badKind.google.fetch).not.toHaveBeenCalled();
  });

  it("skips an Ad Account that is not tracked without touching Google or the watermarks", async () => {
    const { handler, harness, google, store } = buildPuller({ account: accountRecord({ isTracked: false }) });
    expect(await handler(pullData(), harness.context())).toEqual({ status: "skipped", reason: "account_not_tracked" });
    expect(google.fetch).not.toHaveBeenCalled();
    expect(store.events).toHaveLength(0);
  });
});
