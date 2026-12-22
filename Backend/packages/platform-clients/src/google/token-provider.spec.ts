import { GOOGLE_RESPONSE_MAX_BYTES } from "./config";
import { GooglePlatformError } from "./errors";
import { TEST_PRIVATE_KEY, TEST_TOKEN_URI, jsonResponse, serviceAccountKey } from "./test-support";
import { GoogleTokenProvider } from "./token-provider";

const ORGANIZATION = "org-1";
const NOW = new Date("2026-11-26T08:00:00.000Z");

function tokenResponse(accessToken: string, expiresIn = 3600): Response {
  return jsonResponse(200, { access_token: accessToken, expires_in: expiresIn, token_type: "Bearer" });
}

async function reasonOf(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    if (error instanceof GooglePlatformError) return error.reason;
    throw error;
  }
  throw new Error("không ném lỗi");
}

describe("GoogleTokenProvider", () => {
  let fetchMock: jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;
  let provider: GoogleTokenProvider;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }).setSystemTime(NOW);
    fetchMock = jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>();
    provider = new GoogleTokenProvider(fetchMock);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("POST form JWT bearer tới token_uri của khoá", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-1"));

    await expect(provider.tokenFor(ORGANIZATION, serviceAccountKey())).resolves.toBe("token-1");

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(TEST_TOKEN_URI);
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    const form = new URLSearchParams(init?.body as string);
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(form.get("assertion")?.split(".")).toHaveLength(3);
  });

  it("dùng lại token trong cache cho đến hết hạn trừ 60 giây", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-1")).mockResolvedValueOnce(tokenResponse("token-2"));
    const key = serviceAccountKey();

    await provider.tokenFor(ORGANIZATION, key);
    jest.setSystemTime(NOW.getTime() + (3600 - 61) * 1000);
    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    jest.setSystemTime(NOW.getTime() + (3600 - 59) * 1000);
    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cache tách theo tổ chức", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-a")).mockResolvedValueOnce(tokenResponse("token-b"));
    const key = serviceAccountKey();

    await expect(provider.tokenFor("org-a", key)).resolves.toBe("token-a");
    await expect(provider.tokenFor("org-b", key)).resolves.toBe("token-b");
  });

  it("cache tách theo service account trong cùng tổ chức, hai khoá không đá token của nhau", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-a")).mockResolvedValueOnce(tokenResponse("token-b"));
    const first = serviceAccountKey();
    const second = serviceAccountKey({ clientEmail: "other@example-project.iam.gserviceaccount.com" });

    await expect(provider.tokenFor(ORGANIZATION, first)).resolves.toBe("token-a");
    await expect(provider.tokenFor(ORGANIZATION, second)).resolves.toBe("token-b");
    await expect(provider.tokenFor(ORGANIZATION, first)).resolves.toBe("token-a");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("thay secret của cùng service account thì bỏ token cũ dù chưa invalidate", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-1")).mockResolvedValueOnce(tokenResponse("token-2"));

    await provider.tokenFor(ORGANIZATION, serviceAccountKey());
    const replaced = serviceAccountKey({ privateKey: `${TEST_PRIVATE_KEY}\n` });

    await expect(provider.tokenFor(ORGANIZATION, replaced)).resolves.toBe("token-2");
  });

  it("invalidate buộc lấy token mới cho đúng service account đó", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("token-1"))
      .mockResolvedValueOnce(tokenResponse("token-other"))
      .mockResolvedValueOnce(tokenResponse("token-2"));
    const key = serviceAccountKey();
    const other = serviceAccountKey({ clientEmail: "other@example-project.iam.gserviceaccount.com" });

    await provider.tokenFor(ORGANIZATION, key);
    await provider.tokenFor(ORGANIZATION, other);
    provider.invalidate(ORGANIZATION, key);

    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-2");
    await expect(provider.tokenFor(ORGANIZATION, other)).resolves.toBe("token-other");
  });

  it("invalidateOrganization bỏ token của mọi service account trong tổ chức (tắt nền tảng)", async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse("token-1"))
      .mockResolvedValueOnce(tokenResponse("token-a"))
      .mockResolvedValueOnce(tokenResponse("token-2"))
      .mockResolvedValueOnce(tokenResponse("token-a2"));
    const key = serviceAccountKey();

    await provider.tokenFor(ORGANIZATION, key);
    await provider.tokenFor("org-a", key);
    provider.invalidateOrganization(ORGANIZATION);

    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-2");
    await expect(provider.tokenFor("org-a", key)).resolves.toBe("token-a");
  });

  it("invalidate kèm token bị từ chối chỉ bỏ cache khi cache còn đúng token đó", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-1")).mockResolvedValueOnce(tokenResponse("token-2"));
    const key = serviceAccountKey();

    await provider.tokenFor(ORGANIZATION, key);
    provider.invalidate(ORGANIZATION, key, "token-cũ-đã-bị-thay");
    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-1");

    provider.invalidate(ORGANIZATION, key, "token-1");
    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-2");
  });

  it("expires_in bất thường bị kẹp về 1 giờ, không cache vô hạn", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-1", 10 ** 9)).mockResolvedValueOnce(tokenResponse("token-2"));
    const key = serviceAccountKey();

    await provider.tokenFor(ORGANIZATION, key);
    jest.setSystemTime(NOW.getTime() + (3600 - 59) * 1000);

    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-2");
  });

  it.each([0, -5, "3600"])("expires_in %p là câu trả lời không dùng được", async (expiresIn) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { access_token: "token-1", expires_in: expiresIn }));

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, serviceAccountKey()))).toBe("GOOGLE_UNAVAILABLE");
  });

  it("cache và lượt đang chạy không đọc được từ bên ngoài", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse("token-secret-1"));

    await provider.tokenFor(ORGANIZATION, serviceAccountKey());

    expect(Object.keys(provider)).not.toEqual(expect.arrayContaining(["cache", "inFlight"]));
    expect(JSON.stringify(provider)).not.toContain("token-secret-1");
  });

  it("phản hồi vượt trần dung lượng là GOOGLE_RESPONSE_TOO_LARGE", async () => {
    const oversized = new Response("x".repeat(GOOGLE_RESPONSE_MAX_BYTES + 1), { status: 200 });
    fetchMock.mockResolvedValueOnce(oversized);

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, serviceAccountKey()))).toBe("GOOGLE_RESPONSE_TOO_LARGE");
  });

  it("hai lượt đồng thời chỉ đổi token một lần", async () => {
    fetchMock.mockResolvedValue(tokenResponse("token-1"));
    const key = serviceAccountKey();

    const [first, second] = await Promise.all([
      provider.tokenFor(ORGANIZATION, key),
      provider.tokenFor(ORGANIZATION, key),
    ]);

    expect([first, second]).toEqual(["token-1", "token-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("Google từ chối khoá (400 invalid_grant) là GOOGLE_KEY_REJECTED và không cache", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." }))
      .mockResolvedValueOnce(tokenResponse("token-1"));
    const key = serviceAccountKey();

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, key))).toBe("GOOGLE_KEY_REJECTED");
    await expect(provider.tokenFor(ORGANIZATION, key)).resolves.toBe("token-1");
  });

  it.each([500, 503])("HTTP %i là GOOGLE_UNAVAILABLE", async (status) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, { error: "backend_error" }));

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, serviceAccountKey()))).toBe("GOOGLE_UNAVAILABLE");
  });

  it("lỗi mạng là GOOGLE_UNAVAILABLE", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, serviceAccountKey()))).toBe("GOOGLE_UNAVAILABLE");
  });

  it("câu trả lời 200 nhưng thiếu access_token là GOOGLE_UNAVAILABLE", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token_type: "Bearer" }));

    expect(await reasonOf(provider.tokenFor(ORGANIZATION, serviceAccountKey()))).toBe("GOOGLE_UNAVAILABLE");
  });

  it("không ghi khoá, assertion hay body của Google vào lỗi", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: "invalid_grant", error_description: "SECRET-TEXT" }));

    try {
      await provider.tokenFor(ORGANIZATION, serviceAccountKey());
      throw new Error("không ném lỗi");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      expect(message).not.toContain("SECRET-TEXT");
      expect(message).not.toContain(TEST_PRIVATE_KEY.slice(30, 60));
    }
  });
});
