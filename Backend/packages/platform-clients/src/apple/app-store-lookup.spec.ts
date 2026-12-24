import { APP_STORE_LOOKUP_CHUNK, AppStoreLookupClient } from "./app-store-lookup";
import { UpstreamError } from "../errors";

const LISTED = new Map([
  ["us:6446177789", "com.aichatbot.askmeall"],
  ["vn:6450000002", "com.example.vietnam"],
]);

// Answers like the Lookup API: only the numbers the storefront sells, as text/javascript.
function appStore() {
  return jest.fn((input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const country = url.searchParams.get("country") ?? "";
    const results = (url.searchParams.get("id") ?? "").split(",").flatMap((id) => {
      const bundleId = LISTED.get(`${country}:${id}`);
      return bundleId === undefined ? [] : [{ wrapperType: "software", trackId: Number(id), bundleId }];
    });
    const body = JSON.stringify({ resultCount: results.length, results });
    return Promise.resolve(new Response(body, { headers: { "content-type": "text/javascript" } }));
  });
}

describe("AppStoreLookupClient", () => {
  it("asks the US store for every number and Vietnam only for the rest", async () => {
    const fetchMock = appStore();
    const found = await new AppStoreLookupClient({ fetch: fetchMock }).bundleIds([
      "6446177789",
      "6450000002",
      "6450000003",
    ]);
    expect([...found]).toEqual([
      ["6446177789", "com.aichatbot.askmeall"],
      ["6450000002", "com.example.vietnam"],
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://itunes.apple.com/lookup?id=6446177789,6450000002,6450000003&country=us",
      "https://itunes.apple.com/lookup?id=6450000002,6450000003&country=vn",
    ]);
  });

  it("sends nothing that is not an App Store number", async () => {
    const fetchMock = appStore();
    expect((await new AppStoreLookupClient({ fetch: fetchMock }).bundleIds(["com.example.ios"])).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("splits a long list into chunks", async () => {
    const fetchMock = appStore();
    const ids = Array.from({ length: APP_STORE_LOOKUP_CHUNK + 1 }, (_, index) => String(7_000_000_000 + index));
    await new AppStoreLookupClient({ fetch: fetchMock }).bundleIds(ids);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["an HTTP error", () => Promise.resolve(new Response("", { status: 403 }))],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>"))],
    ["a body of another shape", () => Promise.resolve(new Response("{}"))],
    ["a network error", () => Promise.reject(new TypeError("boom"))],
  ])("reports %s as an upstream error", async (_name, answer) => {
    const client = new AppStoreLookupClient({ fetch: jest.fn(answer) });
    await expect(client.bundleIds(["6446177789"])).rejects.toBeInstanceOf(UpstreamError);
  });
});
