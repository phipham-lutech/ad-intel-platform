import { TiktokClient } from "./client";
import { TiktokPlatformError } from "./errors";

import type { FetchLike } from "../http";

const APP = { appId: "7000000000000000001", secret: "fixture-app-secret-aaaaaaaa" };
const TOKEN = "fixture-access-token-bbbbbbbbbbbb";
const AUTH_CODE = "fixture-auth-code-cccccccccccc";
const BASE = "https://business-api.tiktok.com/open_api/v1.3";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function success(data: unknown): Response {
  return jsonResponse({ code: 0, message: "OK", request_id: "r", data });
}

function failure(code: number, message: string): Response {
  return jsonResponse({ code, message, request_id: "r" });
}

type FetchMock = jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

function respond(make: () => Response): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(() => Promise.resolve(make()));
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("phải bị từ chối");
}

function expectNoSecrets(error: unknown): void {
  const everything = [String(error), JSON.stringify(error), error instanceof Error ? (error.stack ?? "") : ""].join(
    "\n",
  );
  for (const secret of [TOKEN, APP.secret, AUTH_CODE]) expect(everything).not.toContain(secret);
}

describe("TiktokClient.read", () => {
  it("GET với query, token ở header Access-Token, trả data đã bóc", async () => {
    const fetchMock = respond(() => success({ list: [1] }));

    const data = await new TiktokClient({ fetch: fetchMock }).read(
      "oauth2/advertiser/get/",
      { app_id: APP.appId, secret: APP.secret },
      TOKEN,
    );

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    const parsed = new URL(String(url));
    expect(`${parsed.origin}${parsed.pathname}`).toBe(`${BASE}/oauth2/advertiser/get/`);
    expect(parsed.searchParams.get("app_id")).toBe(APP.appId);
    expect(init?.method).toBe("GET");
    expect(headerOf(init, "Access-Token")).toBe(TOKEN);
    expect(data).toEqual({ list: [1] });
  });

  it("token sai (mã 40105) ⇒ TIKTOK_TOKEN_REJECTED", async () => {
    const fetchMock = respond(() => failure(40105, "Access token is incorrect or has been revoked."));

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).read("x/", {}, TOKEN));

    expect(error).toBeInstanceOf(TiktokPlatformError);
    expect(error).toMatchObject({ reason: "TIKTOK_TOKEN_REJECTED" });
  });

  it("secret sai (mã 40000 nói về secret) ⇒ TIKTOK_APP_REJECTED", async () => {
    const fetchMock = respond(() => failure(40000, "The secret is inconsistent with the app_id's secret."));

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).read("x/", {}, TOKEN));

    expect(error).toMatchObject({ reason: "TIKTOK_APP_REJECTED" });
  });
});

describe("TiktokClient.exchangeAuthCode", () => {
  it("POST oauth2/access_token với app id, secret và mã uỷ quyền trong body JSON; trả token và scope", async () => {
    const fetchMock = respond(() =>
      success({ access_token: TOKEN, scope: [17000000, 1], advertiser_ids: ["7000000000000000101"] }),
    );

    const grant = await new TiktokClient({ fetch: fetchMock }).exchangeAuthCode(APP, AUTH_CODE);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/oauth2/access_token/`);
    expect(init.method).toBe("POST");
    expect(headerOf(init, "Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({ app_id: APP.appId, secret: APP.secret, auth_code: AUTH_CODE });
    expect(grant).toEqual({ accessToken: TOKEN, scopes: [17000000, 1] });
  });

  it("mã uỷ quyền dùng một lần ⇒ bị TikTok từ chối thì gọi đúng MỘT lần, không thử lại", async () => {
    const fetchMock = respond(() =>
      failure(40002, "The value: the input data is invalid for the associated parameter."),
    );

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).exchangeAuthCode(APP, AUTH_CODE));

    expect(error).toMatchObject({ reason: "TIKTOK_AUTH_CODE_REJECTED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("app id / secret sai ⇒ TIKTOK_APP_REJECTED", async () => {
    const fetchMock = respond(() =>
      failure(40002, "The app_id does not exist or the secret key provided is incorrect."),
    );

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).exchangeAuthCode(APP, AUTH_CODE));

    expect(error).toMatchObject({ reason: "TIKTOK_APP_REJECTED" });
  });

  it.each([
    ["5xx", () => Promise.resolve(new Response("oops", { status: 503 }))],
    ["mạng đứt", () => Promise.reject(new TypeError("fetch failed"))],
    ["body không phải JSON", () => Promise.resolve(new Response("<html>", { status: 200 }))],
  ])("%s ⇒ TIKTOK_UNAVAILABLE và vẫn chỉ MỘT lần gọi (mã có thể đã bị đốt, không đoán)", async (_label, handler) => {
    const fetchMock = jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(handler);

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).exchangeAuthCode(APP, AUTH_CODE));

    expect(error).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("thành công nhưng thiếu access_token ⇒ TIKTOK_UNAVAILABLE", async () => {
    const fetchMock = respond(() => success({ scope: [1] }));

    const error = await rejection(new TiktokClient({ fetch: fetchMock }).exchangeAuthCode(APP, AUTH_CODE));

    expect(error).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });
});

describe("thời gian chờ và độ kín của lỗi", () => {
  it("mỗi lệnh gọi mang AbortSignal để chặn treo", async () => {
    const fetchMock = respond(() => success({}));
    const client = new TiktokClient({ fetch: fetchMock });

    await client.read("x/", {}, TOKEN);
    await client.exchangeAuthCode(APP, AUTH_CODE).catch(() => undefined);

    for (const [, init] of fetchMock.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("quá thời gian chờ ⇒ TIKTOK_UNAVAILABLE", async () => {
    const hangingFetch: FetchLike = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const client = new TiktokClient({ fetch: hangingFetch, timeoutMs: 20 });

    expect(await rejection(client.read("x/", {}, TOKEN))).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
    expect(await rejection(client.exchangeAuthCode(APP, AUTH_CODE))).toMatchObject({ reason: "TIKTOK_UNAVAILABLE" });
  });

  it("lỗi mạng mà chữ của nó chứa URL, token, secret ⇒ lỗi ném ra không chứa bất kỳ thứ nào trong số đó", async () => {
    const leaky = new TypeError(
      `fetch failed ${BASE}/oauth2/advertiser/get/?app_id=${APP.appId}&secret=${APP.secret} ${TOKEN} ${AUTH_CODE}`,
    );
    const client = new TiktokClient({ fetch: () => Promise.reject(leaky) });

    expectNoSecrets(await rejection(client.read("x/", {}, TOKEN)));
    expectNoSecrets(await rejection(client.exchangeAuthCode(APP, AUTH_CODE)));
  });

  it("TikTok vọng lại giá trị gửi lên trong message ⇒ lỗi ném ra không mang message đó", async () => {
    const fetchMock = respond(() => failure(40002, `app_id: parsing "${APP.secret}" ${TOKEN} ${AUTH_CODE}`));
    const client = new TiktokClient({ fetch: fetchMock });

    expectNoSecrets(await rejection(client.read("x/", {}, TOKEN)));
    expectNoSecrets(await rejection(client.exchangeAuthCode(APP, AUTH_CODE)));
  });

  it("5xx kèm body chứa token ⇒ lỗi ném ra không chứa token", async () => {
    const fetchMock = respond(() => new Response(`upstream said ${TOKEN} ${APP.secret}`, { status: 500 }));
    const client = new TiktokClient({ fetch: fetchMock });

    expectNoSecrets(await rejection(client.read("x/", {}, TOKEN)));
    expectNoSecrets(await rejection(client.exchangeAuthCode(APP, AUTH_CODE)));
  });
});

describe("phạm vi của client", () => {
  it("chỉ có đổi token OAuth và đọc — không có method ghi object quảng cáo", () => {
    const methods = Object.getOwnPropertyNames(TiktokClient.prototype).filter((name) => name !== "constructor");

    expect(methods.sort()).toEqual(["exchangeAuthCode", "read"]);
  });
});
