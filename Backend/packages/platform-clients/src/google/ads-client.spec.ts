import { GoogleAdsClient } from "./ads-client";
import {
  GOOGLE_ADS_API_VERSION,
  GOOGLE_OPERATION_BUDGET_MS,
  GOOGLE_PROBE_MAX_CANDIDATES,
  GOOGLE_RESPONSE_MAX_BYTES,
  GOOGLE_SEARCH_MAX_PAGES,
} from "./config";
import { GooglePlatformError } from "./errors";
import {
  TEST_PRIVATE_KEY,
  TEST_TOKEN_URI,
  jsonResponse,
  serviceAccountKey,
  testLogger,
  type TestLogger,
} from "./test-support";
import { GoogleTokenProvider } from "./token-provider";

const ORGANIZATION = "org-1";
const ROOT = "7837843880";
const CUSTOMER = "1112223330";
const API_ROOT = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}`;

interface ApiCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: { query?: string; pageToken?: string } | undefined;
  readonly redirect: RequestInit["redirect"];
}

type ApiHandler = (call: ApiCall) => Response | Promise<Response>;

function tokenResponse(accessToken: string): Response {
  return jsonResponse(200, { access_token: accessToken, expires_in: 3600, token_type: "Bearer" });
}

function searchResponse(rows: readonly unknown[], nextPageToken?: string): Response {
  return jsonResponse(200, { results: rows, ...(nextPageToken === undefined ? {} : { nextPageToken }) });
}

function accessibleResponse(...ids: string[]): Response {
  return jsonResponse(200, { resourceNames: ids.map((id) => `customers/${id}`) });
}

const search = { customerId: CUSTOMER, loginCustomerId: ROOT, query: "SELECT customer.id FROM customer" };

describe("GoogleAdsClient", () => {
  let tokenCalls: number;
  let apiCalls: ApiCall[];
  let handler: ApiHandler;
  let client: GoogleAdsClient;
  let log: TestLogger;
  let fetchMock: jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

  function build(developerToken?: string): GoogleAdsClient {
    return new GoogleAdsClient({
      tokens: new GoogleTokenProvider(fetchMock, log),
      fetch: fetchMock,
      logger: log,
      ...(developerToken === undefined ? {} : { developerToken }),
    });
  }

  beforeEach(() => {
    tokenCalls = 0;
    apiCalls = [];
    handler = () => searchResponse([]);
    log = testLogger();
    fetchMock = jest.fn((url: string, init?: RequestInit): Promise<Response> => {
      if (url === TEST_TOKEN_URI) {
        tokenCalls += 1;
        return Promise.resolve(tokenResponse(`access-token-${String(tokenCalls)}`));
      }
      const call: ApiCall = {
        url,
        method: init?.method ?? "GET",
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as ApiCall["body"]) : undefined,
        redirect: init?.redirect,
      };
      apiCalls.push(call);
      return Promise.resolve(handler(call));
    });
    client = build();
  });

  describe("listAccessibleCustomers", () => {
    it("GET danh sách và chỉ giữ mã đúng 10 chữ số", async () => {
      handler = () =>
        jsonResponse(200, { resourceNames: [`customers/${ROOT}`, "customers/123", "customers/../evil", "x"] });

      await expect(client.listAccessibleCustomers(ORGANIZATION, serviceAccountKey())).resolves.toEqual([ROOT]);

      expect(apiCalls[0]?.method).toBe("GET");
      expect(apiCalls[0]?.url).toBe(`${API_ROOT}/customers:listAccessibleCustomers`);
    });

    it("danh sách rỗng khi Google không trả resourceNames", async () => {
      handler = () => jsonResponse(200, {});

      await expect(client.listAccessibleCustomers(ORGANIZATION, serviceAccountKey())).resolves.toEqual([]);
    });

    it("lỗi HTTP là GOOGLE_UNAVAILABLE", async () => {
      handler = () => jsonResponse(503, { error: { status: "UNAVAILABLE" } });

      await expect(client.listAccessibleCustomers(ORGANIZATION, serviceAccountKey())).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
    });
  });

  describe("resolveLoginCustomerId", () => {
    const TARGET = "5556667770";

    function respond(accessible: string[], seen: Record<string, boolean>): ApiHandler {
      return (call) => {
        if (call.url.endsWith("customers:listAccessibleCustomers")) return accessibleResponse(...accessible);
        const candidate = /customers\/(\d{10})\/googleAds:search$/.exec(call.url)?.[1] ?? "";
        if (seen[candidate] === undefined) return jsonResponse(403, { error: { status: "PERMISSION_DENIED" } });
        return searchResponse(seen[candidate] ? [{ customerClient: { id: TARGET } }] : []);
      };
    }

    it("dùng chính MCC nhập khi service account được thêm trực tiếp, không dò thêm", async () => {
      handler = respond([ROOT, TARGET], {});

      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).resolves.toBe(TARGET);

      expect(apiCalls).toHaveLength(1);
    });

    it("MCC con: dùng MCC được thêm trực tiếp đầu tiên mà thấy nó, bỏ qua MCC bị từ chối hay không thấy", async () => {
      handler = respond(["1000000001", "1000000002", ROOT], { "1000000002": false, [ROOT]: true });

      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).resolves.toBe(ROOT);

      expect(apiCalls.map((call) => call.headers["login-customer-id"])).toEqual([
        undefined,
        "1000000001",
        "1000000002",
        ROOT,
      ]);
      expect(apiCalls[3]?.body?.query).toContain(`customer_client.id = ${TARGET}`);
    });

    it("không MCC nào thấy, hoặc không được thêm vào đâu cả, thì GOOGLE_MCC_NOT_ACCESSIBLE", async () => {
      handler = respond(["1000000001", ROOT], { [ROOT]: false });
      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).rejects.toMatchObject({
        reason: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });

      handler = respond([], {});
      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).rejects.toMatchObject({
        reason: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });
    });

    it("lỗi tạm (5xx) khi dò không bị đọc thành 'không thấy'", async () => {
      handler = (call) =>
        call.url.endsWith("customers:listAccessibleCustomers")
          ? accessibleResponse(ROOT)
          : jsonResponse(500, { error: { status: "INTERNAL" } });

      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
    });

    it("chỉ dò tối đa GOOGLE_PROBE_MAX_CANDIDATES tài khoản", async () => {
      const many = Array.from({ length: GOOGLE_PROBE_MAX_CANDIDATES + 5 }, (_, index) => String(2000000000 + index));
      handler = respond(many, Object.fromEntries(many.map((id) => [id, false])));

      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), TARGET)).rejects.toMatchObject({
        reason: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });

      expect(apiCalls).toHaveLength(1 + GOOGLE_PROBE_MAX_CANDIDATES);
    });

    it("mã MCC sai dạng thì từ chối ngay, không gọi mạng", async () => {
      await expect(client.resolveLoginCustomerId(ORGANIZATION, serviceAccountKey(), "12")).rejects.toMatchObject({
        reason: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });
      expect(apiCalls).toHaveLength(0);
    });
  });

  describe("search", () => {
    it("đi hết các trang, gửi login-customer-id và Bearer token", async () => {
      handler = (call) =>
        call.body?.pageToken === "page-2"
          ? searchResponse([{ id: 3 }])
          : searchResponse([{ id: 1 }, { id: 2 }], "page-2");

      const rows = await client.search(ORGANIZATION, serviceAccountKey(), search);

      expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
      expect(apiCalls.map((call) => call.body?.pageToken)).toEqual([undefined, "page-2"]);
      for (const call of apiCalls) {
        expect(call.method).toBe("POST");
        expect(call.url).toBe(`${API_ROOT}/customers/${CUSTOMER}/googleAds:search`);
        expect(call.headers["login-customer-id"]).toBe(ROOT);
        expect(call.headers.Authorization).toBe("Bearer access-token-1");
        expect(call.body?.query).toBe(search.query);
      }
    });

    it("gửi developer-token khi được cấu hình, không gửi khi không", async () => {
      await client.search(ORGANIZATION, serviceAccountKey(), search);
      await build("dev-token-1").search(ORGANIZATION, serviceAccountKey(), search);

      expect(apiCalls[0]?.headers["developer-token"]).toBeUndefined();
      expect(apiCalls[1]?.headers["developer-token"]).toBe("dev-token-1");
    });

    it("chạm trần số trang thì ném GOOGLE_UNAVAILABLE thay vì trả kết quả bị cắt", async () => {
      handler = () => searchResponse([], "again");

      await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
      expect(apiCalls).toHaveLength(GOOGLE_SEARCH_MAX_PAGES);
    });

    it("câu trả lời sai hình thì ném GOOGLE_UNAVAILABLE", async () => {
      handler = () => jsonResponse(200, { results: "không phải mảng" });

      await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
    });

    it("bị từ chối dứt khoát (403/404) thì ném onRefusal; không có onRefusal thì là GOOGLE_UNAVAILABLE", async () => {
      for (const status of [403, 404]) {
        handler = () => jsonResponse(status, { error: { status: "PERMISSION_DENIED" } });

        await expect(
          client.search(ORGANIZATION, serviceAccountKey(), { ...search, onRefusal: "GOOGLE_MCC_NOT_ACCESSIBLE" }),
        ).rejects.toMatchObject({ reason: "GOOGLE_MCC_NOT_ACCESSIBLE" });
        await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
          reason: "GOOGLE_UNAVAILABLE",
        });
      }
    });

    it("400 hay 5xx vẫn là GOOGLE_UNAVAILABLE, không bị đọc thành mất quyền", async () => {
      for (const status of [400, 500]) {
        handler = () => jsonResponse(status, { error: { status: "INTERNAL" } });

        await expect(
          client.search(ORGANIZATION, serviceAccountKey(), { ...search, onRefusal: "GOOGLE_MCC_NOT_ACCESSIBLE" }),
        ).rejects.toMatchObject({ reason: "GOOGLE_UNAVAILABLE" });
      }
    });

    it("mã khách hàng sai dạng thì từ chối ngay, không gọi mạng", async () => {
      await expect(
        client.search(ORGANIZATION, serviceAccountKey(), { ...search, customerId: "../../evil" }),
      ).rejects.toMatchObject({ reason: "GOOGLE_MCC_NOT_ACCESSIBLE" });

      expect(tokenCalls).toBe(0);
      expect(apiCalls).toHaveLength(0);
    });

    it("hết hạn giữa các trang thì ngừng với GOOGLE_UNAVAILABLE", async () => {
      jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
      try {
        handler = () => {
          jest.setSystemTime(Date.now() + GOOGLE_OPERATION_BUDGET_MS + 1);
          return searchResponse([], "next");
        };

        await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
          reason: "GOOGLE_UNAVAILABLE",
        });
        expect(apiCalls).toHaveLength(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it("phản hồi vượt trần dung lượng thì ném GOOGLE_RESPONSE_TOO_LARGE", async () => {
      handler = () => new Response("x".repeat(GOOGLE_RESPONSE_MAX_BYTES + 1), { status: 200 });

      await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
        reason: "GOOGLE_RESPONSE_TOO_LARGE",
      });
    });

    it("lỗi mạng hoặc quá hạn là GOOGLE_UNAVAILABLE, request có gắn AbortSignal", async () => {
      const signals: unknown[] = [];
      const timeout = Object.assign(new Error("aborted due to timeout"), { name: "TimeoutError" });
      fetchMock = jest.fn((url: string, init?: RequestInit): Promise<Response> => {
        if (url === TEST_TOKEN_URI) return Promise.resolve(tokenResponse("access-token-1"));
        signals.push(init?.signal);
        return Promise.reject(timeout);
      });

      await expect(build().search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
      expect(signals[0]).toBeInstanceOf(AbortSignal);
    });

    it("không lỗi nào mang chữ của Google", async () => {
      handler = () => jsonResponse(500, { error: { status: "INTERNAL", message: "SECRET-GOOGLE-TEXT" } });

      const error: unknown = await client.search(ORGANIZATION, serviceAccountKey(), search).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(GooglePlatformError);
      expect((error as Error).message).not.toContain("SECRET-GOOGLE-TEXT");
    });
  });

  describe("token", () => {
    it("hai lần đọc liên tiếp dùng lại một token", async () => {
      await client.search(ORGANIZATION, serviceAccountKey(), search);
      await client.search(ORGANIZATION, serviceAccountKey(), search);

      expect(tokenCalls).toBe(1);
      expect(apiCalls).toHaveLength(2);
    });

    it("gặp 401 thì bỏ token, lấy token mới và thử lại đúng một lần", async () => {
      let attempts = 0;
      handler = () => {
        attempts += 1;
        return attempts === 1 ? jsonResponse(401, { error: { status: "UNAUTHENTICATED" } }) : searchResponse([]);
      };

      await client.search(ORGANIZATION, serviceAccountKey(), search);

      expect(tokenCalls).toBe(2);
      expect(apiCalls.map((call) => call.headers.Authorization)).toEqual([
        "Bearer access-token-1",
        "Bearer access-token-2",
      ]);
    });

    it("401 chỉ bỏ đúng token vừa bị từ chối, không bỏ nhầm token mới của lượt khác", async () => {
      const tokens = new GoogleTokenProvider(jest.fn(() => Promise.resolve(tokenResponse("unused"))));
      const invalidate = jest.spyOn(tokens, "invalidate");
      jest.spyOn(tokens, "tokenFor").mockResolvedValueOnce("access-token-1").mockResolvedValueOnce("access-token-2");
      const responses = [jsonResponse(401, { error: { status: "UNAUTHENTICATED" } }), searchResponse([])];
      const isolated = new GoogleAdsClient({
        tokens,
        fetch: jest.fn(() => Promise.resolve(responses.shift() ?? searchResponse([]))),
      });

      await isolated.search(ORGANIZATION, serviceAccountKey(), search);

      expect(invalidate).toHaveBeenCalledWith(ORGANIZATION, serviceAccountKey(), "access-token-1");
    });

    it("401 lặp lại thì không thử vô hạn", async () => {
      handler = () => jsonResponse(401, { error: { status: "UNAUTHENTICATED" } });

      await expect(client.search(ORGANIZATION, serviceAccountKey(), search)).rejects.toMatchObject({
        reason: "GOOGLE_UNAVAILABLE",
      });
      expect(apiCalls).toHaveLength(2);
    });
  });

  describe("chỉ đọc và chuyển hướng", () => {
    it("mọi request chỉ là liệt kê hoặc truy vấn, và đều cấm đi theo redirect", async () => {
      handler = (call) =>
        call.url.endsWith("customers:listAccessibleCustomers") ? accessibleResponse(ROOT) : searchResponse([]);

      await client.listAccessibleCustomers(ORGANIZATION, serviceAccountKey());
      await client.search(ORGANIZATION, serviceAccountKey(), search);

      for (const call of apiCalls) {
        expect(call.url).toMatch(/(customers:listAccessibleCustomers|googleAds:search)$/);
        expect(call.url).not.toMatch(/mutate/i);
        expect(call.redirect).toBe("error");
      }
      expect(Object.getOwnPropertyNames(GoogleAdsClient.prototype)).toEqual(
        expect.not.arrayContaining(["mutate", "create", "update", "remove"]),
      );
    });

    it("Google chuyển hướng (fetch ném lỗi) thì là GOOGLE_UNAVAILABLE, không lộ địa chỉ đích", async () => {
      fetchMock = jest.fn((url: string): Promise<Response> => {
        if (url === TEST_TOKEN_URI) return Promise.resolve(tokenResponse("access-token-1"));
        return Promise.reject(new TypeError("fetch failed: unexpected redirect to https://evil.example/steal"));
      });

      const error: unknown = await build()
        .search(ORGANIZATION, serviceAccountKey(), search)
        .catch((e: unknown) => e);

      expect(error).toMatchObject({ reason: "GOOGLE_UNAVAILABLE" });
      expect((error as Error).message).not.toContain("evil.example");
      expect(log.lines()).not.toContain("evil.example");
    });
  });

  describe("log", () => {
    it("không bao giờ ghi access token, private key hay chữ của Google", async () => {
      handler = () => jsonResponse(500, { error: { status: "INTERNAL", message: "SECRET-GOOGLE-TEXT" } });

      await expect(client.listAccessibleCustomers(ORGANIZATION, serviceAccountKey())).rejects.toBeInstanceOf(
        GooglePlatformError,
      );

      const everything = log.lines();
      expect(everything).not.toContain("access-token");
      expect(everything).not.toContain("SECRET-GOOGLE-TEXT");
      expect(everything).not.toContain(TEST_PRIVATE_KEY.slice(30, 60));
      expect(everything).not.toContain("Bearer");
    });
  });
});
