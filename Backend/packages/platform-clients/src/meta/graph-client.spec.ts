import { appSecretProof } from "./app-secret-proof";
import { metaDetailOf } from "./error-ref";
import { GraphApiClient } from "./graph-client";
import { GraphApiError, MetaQuotaError } from "./graph-error";
import { APP_REGAIN_ESTIMATE_MS, SLOW_AT_PERCENT, type QuotaObservation } from "./quota";
import { fakeCredential, jsonResponse, newFetchMock } from "./test-support";

const logger = { info: jest.fn<undefined, [string]>(), warn: jest.fn<undefined, [string]>() };

beforeEach(() => {
  logger.warn.mockReset();
  logger.info.mockReset();
});

describe("appSecretProof", () => {
  it("là HMAC-SHA256 của access token với app secret, dạng hex", () => {
    const proof = appSecretProof("token", "app-secret");
    expect(proof).toMatch(/^[0-9a-f]{64}$/);
    expect(appSecretProof("token", "app-secret")).toBe(proof);
    expect(appSecretProof("khac", "app-secret")).not.toBe(proof);
  });
});

describe("GraphApiClient.get", () => {
  it("gắn access_token và appsecret_proof vào mọi request", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ data: [] }));
    const client = new GraphApiClient({ fetch: fetchMock });
    await client.get("act_1/campaigns", { fields: "id,name" }, fakeCredential());

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get("access_token")).toBe("tok");
    // Ký bằng secret của credential, không bằng META_APP_SECRET của config.
    expect(url.searchParams.get("appsecret_proof")).toBe(appSecretProof("tok", "fake-cred-secret"));
    expect(url.searchParams.get("fields")).toBe("id,name");
  });

  it("không bao giờ ghi token vào thông báo lỗi", async () => {
    const body = { error: { message: "Invalid OAuth token", code: 190, error_subcode: 463 } };
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse(body, 400));
    const client = new GraphApiClient({ fetch: fetchMock });

    const error = await client.get("me", {}, fakeCredential({ token: "SUPER_SECRET" })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraphApiError);
    expect((error as Error).message).not.toContain("SUPER_SECRET");
  });

  it("lỗi AUTH không retry", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { message: "x", code: 190 } }, 400));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("me", {}, fakeCredential())).rejects.toMatchObject({ kind: "AUTH" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lỗi TRANSIENT được retry rồi thành công", async () => {
    const fetchMock = newFetchMock()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "tạm", code: 2 } }, 500))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "1" }] }));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("me", {}, fakeCredential())).resolves.toEqual({ data: [{ id: "1" }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("hết lượt retry thì ném lỗi cuối cùng", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { message: "tạm", code: 2 } }, 500));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 2, baseDelayMs: 0 } });

    await expect(client.get("me", {}, fakeCredential())).rejects.toMatchObject({ kind: "TRANSIENT" });
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 lần đầu + 2 lần retry
  });
});

describe("GraphApiClient — Meta chặn hành vi", () => {
  const blockBody = {
    error: {
      code: 368,
      error_subcode: 1390008,
      message: "The action attempted has been deemed abusive or is otherwise disallowed",
      fbtrace_id: "AbC",
    },
  };

  it("GET gặp mã 368 ⇒ BEHAVIOR_BLOCK, đường đọc cũng không tự thử lại", async () => {
    const fetchMock = newFetchMock().mockImplementation(() => Promise.resolve(jsonResponse(blockBody, 400)));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("act_1/campaigns", {}, fakeCredential())).rejects.toMatchObject({
      kind: "BEHAVIOR_BLOCK",
      fbtraceId: "AbC",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("mã 200 kèm 'temporarily blocked' ⇒ BEHAVIOR_BLOCK, không phải AUTH", async () => {
    const body = { error: { code: 200, message: "You have been temporarily blocked from performing this action" } };
    const fetchMock = newFetchMock().mockImplementation(() => Promise.resolve(jsonResponse(body, 403)));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("123", {}, fakeCredential())).rejects.toMatchObject({
      kind: "BEHAVIOR_BLOCK",
      fbtraceId: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Đúng hình sự cố 24–25/10: `message` chỉ nói "không có quyền", chữ "temporarily blocked" nằm ở `error_user_msg`.
  it.each([10, 200])("HTTP 400 mã %i, chữ chặn chỉ ở error_user_msg ⇒ BEHAVIOR_BLOCK, gọi 1 lần", async (code) => {
    const body = {
      error: {
        code,
        message: "Application does not have permission for this action",
        error_user_msg: "You have been temporarily blocked from performing this action",
        fbtrace_id: "Inc2410",
      },
    };
    const fetchMock = newFetchMock().mockImplementation(() => Promise.resolve(jsonResponse(body, 400)));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("123", {}, fakeCredential())).rejects.toMatchObject({
      kind: "BEHAVIOR_BLOCK",
      fbtraceId: "Inc2410",
      metaCode: code,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("chữ chặn chỉ ở error_user_title ⇒ cũng BEHAVIOR_BLOCK", async () => {
    const body = {
      error: { code: 10, message: "Application does not have permission", error_user_title: "Temporarily Blocked" },
    };
    const fetchMock = newFetchMock().mockImplementation(() => Promise.resolve(jsonResponse(body, 400)));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    await expect(client.get("act_1/campaigns", {}, fakeCredential())).rejects.toMatchObject({ kind: "BEHAVIOR_BLOCK" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lỗi quota cũng giữ fbtraceId", async () => {
    const body = { error: { code: 4, message: "Application request limit reached", fbtrace_id: "Q1" } };
    const fetchMock = newFetchMock().mockImplementation(() => Promise.resolve(jsonResponse(body, 400)));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 3, baseDelayMs: 0 } });

    const error = await client.get("me", {}, fakeCredential()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({ fbtraceId: "Q1" });
  });
});

// `message` của lỗi là chuỗi cho log (tiền tố "Graph API", fbtrace_id); chi tiết cho người dùng là câu thô của Meta.
describe("GraphApiClient — câu thô của Meta cho chi tiết lỗi", () => {
  const body = {
    error: {
      code: 190,
      error_subcode: 463,
      message: "Error validating access token: Session has expired",
      error_user_msg: "Phiên đã hết hạn",
      fbtrace_id: "TrRaw1",
    },
  };

  it("lỗi thường: metaDetail.message là message + error_user_msg, không tiền tố, không fbtrace_id", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse(body, 400));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 0, baseDelayMs: 0 } });

    const error = await client.get("me/adaccounts", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(GraphApiError);
    const detail = metaDetailOf(error as GraphApiError);
    expect(detail.message).toBe("Error validating access token: Session has expired — Phiên đã hết hạn");
    expect(detail.message).not.toContain("Graph API");
    expect(detail.message).not.toContain("fbtrace_id");
    expect(detail.ref.fbtraceId).toBe("TrRaw1");
    // Chuỗi log giữ nguyên hình cũ.
    expect((error as GraphApiError).message).toBe(
      "Graph API 400: Error validating access token: Session has expired — Phiên đã hết hạn (fbtrace_id=TrRaw1)",
    );
  });

  it("lỗi quota (MetaQuotaError) cũng mang câu thô", async () => {
    const quota = { error: { code: 4, message: "Application request limit reached", fbtrace_id: "Q2" } };
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse(quota, 400));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 0, baseDelayMs: 0 } });

    const error = await client.get("me/adaccounts", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(metaDetailOf(error as GraphApiError).message).toBe("Application request limit reached");
  });

  it("lỗi dựng tay không có câu thô ⇒ rơi về message", () => {
    const error = new GraphApiError("Graph API 500: lỗi không rõ", "TRANSIENT", undefined, undefined, 500);

    expect(metaDetailOf(error).message).toBe("Graph API 500: lỗi không rõ");
  });
});

describe("GraphApiClient.get — lỗi mạng và timeout", () => {
  it("retry khi fetch ném lỗi mạng rồi trả kết quả", async () => {
    const fetchMock = newFetchMock()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValue(jsonResponse({ data: [1] }));
    const client = new GraphApiClient({ fetch: fetchMock, options: { baseDelayMs: 0 } });

    await expect(client.get("me", {}, fakeCredential())).resolves.toEqual({ data: [1] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("hết lượt retry thì ném GraphApiError TRANSIENT, không lộ URL/token", async () => {
    const fetchMock = newFetchMock().mockRejectedValue(new TypeError("fetch failed"));
    const client = new GraphApiClient({ fetch: fetchMock, options: { maxRetries: 1, baseDelayMs: 0 } });

    const error = await client.get("me", {}, fakeCredential({ token: "SUPER_SECRET" })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraphApiError);
    expect((error as GraphApiError).kind).toBe("TRANSIENT");
    expect((error as GraphApiError).message).not.toContain("SUPER_SECRET");
    expect((error as GraphApiError).message).not.toContain("graph.facebook.com");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gắn AbortSignal cho mọi request — kết nối treo không được giữ worker mãi", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({}));
    await new GraphApiClient({ fetch: fetchMock }).get("me", {}, fakeCredential());

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("GraphApiClient — quan sát quota và lỗi quota", () => {
  const NOW = new Date("2026-10-23T10:00:00.000Z");
  const BUC = "x-business-use-case-usage";

  function setup(fetchMock: jest.Mock, maxRetries = 3) {
    const recorder = { record: jest.fn<Promise<void>, [QuotaObservation]>().mockResolvedValue(undefined) };
    const options = { maxRetries, baseDelayMs: 0, now: () => NOW };
    const client = new GraphApiClient({ fetch: fetchMock, options, recorder, logger });
    return { client, recorder };
  }

  function recorded(recorder: { record: jest.Mock<Promise<void>, [QuotaObservation]> }): QuotaObservation | undefined {
    expect(recorder.record).toHaveBeenCalledTimes(1);
    return recorder.record.mock.calls[0]?.[0];
  }

  it("ghi quan sát ở response OK", async () => {
    const headers = { "x-app-usage": '{"call_count":40}' };
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ data: [] }, 200, headers));
    const { client, recorder } = setup(fetchMock);

    await client.get("me", {}, fakeCredential());

    const observation = recorded(recorder);
    expect(observation?.appUsagePercent).toBe(40);
    expect(observation?.blocked).toBeNull();
    expect(observation?.measuredAt).toEqual(NOW);
  });

  it("quan sát mang App ID của credential — mỗi app một ô quota (spec 2026-11-05 §5.5)", async () => {
    const headers = { "x-app-usage": '{"call_count":40}' };
    const { client, recorder } = setup(newFetchMock().mockResolvedValue(jsonResponse({ data: [] }, 200, headers)));

    await client.get("me", {}, fakeCredential({ appId: "app-own" }));

    expect(recorded(recorder)?.appId).toBe("app-own");
  });

  it("ghi quan sát ở response lỗi: 80004 + BUC ⇒ MetaQuotaError ACCOUNT, giờ mở lại theo phút Meta báo", async () => {
    const buc = JSON.stringify({ "1234": [{ call_count: 100, estimated_time_to_regain_access: 23 }] });
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { code: 80_004 } }, 400, { [BUC]: buc }));
    const { client, recorder } = setup(fetchMock);

    const error = await client.get("act_1234/campaigns", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({
      kind: "RATE_LIMIT",
      scope: "ACCOUNT",
      accountExternalId: "1234",
      retryAfterMs: 23 * 60_000,
      retryAtIsEstimate: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const observation = recorded(recorder);
    expect(observation?.blocked).toEqual({
      scope: "ACCOUNT",
      accountExternalId: "1234",
      regainAt: new Date(NOW.getTime() + 23 * 60_000),
      regainAtIsEstimate: false,
    });
    expect(observation?.accounts).toEqual([{ accountExternalId: "1234", usagePercent: 100, regainMinutes: 23 }]);
  });

  it("account trong BUC kèm tiền tố act_ ⇒ id bỏ tiền tố ở cả lỗi lẫn quan sát", async () => {
    const buc = JSON.stringify({ act_1234: [{ call_count: 100, estimated_time_to_regain_access: 5 }] });
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { code: 80_000 } }, 400, { [BUC]: buc }));
    const { client, recorder } = setup(fetchMock);

    const error = await client.get("120210000000001", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toMatchObject({ scope: "ACCOUNT", accountExternalId: "1234", retryAfterMs: 5 * 60_000 });
    expect(recorded(recorder)?.blocked?.accountExternalId).toBe("1234");
  });

  it("lỗi ACCOUNT không có BUC ⇒ account lấy từ đường dẫn act_ (bỏ tiền tố), giờ mở lại không biết", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { code: 80_004 } }, 400));
    const { client, recorder } = setup(fetchMock);

    const error = await client.get("act_5678/adsets", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toMatchObject({ scope: "ACCOUNT", accountExternalId: "5678", retryAt: null, retryAfterMs: null });
    expect(error).toMatchObject({ retryAtIsEstimate: false });
    expect(recorded(recorder)?.blocked).toEqual({
      scope: "ACCOUNT",
      accountExternalId: "5678",
      regainAt: null,
      regainAtIsEstimate: false,
    });
  });

  it("(#4) ném ngay, không retry: scope APP, giờ mở lại là ước lượng một cửa sổ", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { message: "limit", code: 4 } }, 400));
    const { client, recorder } = setup(fetchMock, 3);

    const error = await client.get("me", {}, fakeCredential()).catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({
      scope: "APP",
      accountExternalId: null,
      retryAt: new Date(NOW.getTime() + APP_REGAIN_ESTIMATE_MS),
      retryAtIsEstimate: true,
    });
    expect(recorded(recorder)?.blocked).toMatchObject({ scope: "APP", regainAtIsEstimate: true });
  });

  it("(#4) kèm BUC có số phút ⇒ vẫn ước lượng: BUC đo theo account, không phải giờ mở lại của app", async () => {
    const buc = JSON.stringify({ "1234": [{ call_count: 100, estimated_time_to_regain_access: 23 }] });
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { code: 4 } }, 400, { [BUC]: buc }));
    const { client, recorder } = setup(fetchMock);

    const error = await client.get("me", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({ scope: "APP", retryAfterMs: APP_REGAIN_ESTIMATE_MS, retryAtIsEstimate: true });
    expect(recorded(recorder)?.blocked).toEqual({
      scope: "APP",
      accountExternalId: null,
      regainAt: new Date(NOW.getTime() + APP_REGAIN_ESTIMATE_MS),
      regainAtIsEstimate: true,
    });
  });

  it("số phút mở lại lớn tới mức ra ngày không hợp lệ ⇒ coi như không có số (ACCOUNT ⇒ null)", async () => {
    const buc = JSON.stringify({ "1234": [{ call_count: 100, estimated_time_to_regain_access: 1e15 }] });
    const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ error: { code: 80_004 } }, 400, { [BUC]: buc }));
    const { client, recorder } = setup(fetchMock);

    const error = await client.get("act_1234/campaigns", {}, fakeCredential()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({
      scope: "ACCOUNT",
      accountExternalId: "1234",
      retryAt: null,
      retryAfterMs: null,
      retryAtIsEstimate: false,
    });
    expect(recorded(recorder)?.blocked?.regainAt).toBeNull();
  });

  it("429 không body ⇒ MetaQuotaError APP, gọi 1 lần", async () => {
    const fetchMock = newFetchMock().mockResolvedValue(new Response("", { status: 429 }));
    const { client } = setup(fetchMock, 3);

    const error = await client.get("me", {}, fakeCredential()).catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(MetaQuotaError);
    expect(error).toMatchObject({ scope: "APP", httpStatus: 429, retryAtIsEstimate: true });
  });

  it("TRANSIENT vẫn retry, mỗi response đều được ghi", async () => {
    const fetchMock = newFetchMock()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "tạm", code: 2 } }, 500))
      .mockResolvedValueOnce(jsonResponse({ data: [] }));
    const { client, recorder } = setup(fetchMock, 3);

    await expect(client.get("me", {}, fakeCredential())).resolves.toEqual({ data: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(recorder.record).toHaveBeenCalledTimes(2);
  });

  it("kho quota hỏng không làm hỏng lời gọi: record reject ⇒ get vẫn trả body, chỉ cảnh báo", async () => {
    const warn = logger.warn;
    try {
      const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({ data: [1] }));
      const { client, recorder } = setup(fetchMock);
      recorder.record.mockRejectedValue(new Error("redis down"));

      await expect(client.get("me", {}, fakeCredential())).resolves.toEqual({ data: [1] });
      // `record` không được await ⇒ chờ một vòng event loop để `.catch` kịp chạy.
      await new Promise((resolve) => setImmediate(resolve));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("redis down"));
    } finally {
      warn.mockClear();
    }
  });

  it("cảnh báo khi x-app-usage chạm ngưỡng, kể cả khi BUC còn thấp", async () => {
    const warn = logger.warn;
    try {
      const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({}, 200, { "x-app-usage": '{"call_count":80}' }));
      await setup(fetchMock).client.get("me", {}, fakeCredential());
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("80%"));
    } finally {
      warn.mockClear();
    }
  });

  it("x-app-usage trên 100%: log header thô kèm app của credential để chẩn đoán, không mang token", async () => {
    const warn = logger.warn;
    try {
      const raw = '{"call_count":6415,"total_cputime":3,"total_time":4}';
      const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({}, 200, { "x-app-usage": raw }));
      const credential = fakeCredential({ appId: "app-hot", token: "SUPER_SECRET" });
      await setup(fetchMock).client.get("act_1/campaigns", {}, credential);

      const lines = warn.mock.calls.map((call) => call[0]);
      const line = lines.find((text) => text.includes(raw));
      expect(line).toBeDefined();
      expect(line).toContain("app-hot");
      expect(line).toContain("act_1/campaigns");
      expect(lines.join("\n")).not.toContain("SUPER_SECRET");
    } finally {
      warn.mockClear();
    }
  });

  it("x-app-usage đúng 100% không log header thô", async () => {
    const warn = logger.warn;
    try {
      const raw = '{"call_count":100}';
      const fetchMock = newFetchMock().mockResolvedValue(jsonResponse({}, 200, { "x-app-usage": raw }));
      await setup(fetchMock).client.get("me", {}, fakeCredential());
      expect(warn.mock.calls.some((call) => call[0].includes(raw))).toBe(false);
    } finally {
      warn.mockClear();
    }
  });

  it("ngưỡng cảnh báo là SLOW_AT_PERCENT cố định: 75% cảnh báo, 74% thì không", async () => {
    const warn = logger.warn;
    try {
      const at = (pct: number) => jsonResponse({}, 200, { "x-app-usage": `{"call_count":${String(pct)}}` });
      await setup(newFetchMock().mockResolvedValue(at(74))).client.get("me", {}, fakeCredential());
      expect(warn).not.toHaveBeenCalled();
      await setup(newFetchMock().mockResolvedValue(at(SLOW_AT_PERCENT))).client.get("me", {}, fakeCredential());
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`ngưỡng ${String(SLOW_AT_PERCENT)}%`));
    } finally {
      warn.mockClear();
    }
  });
});
