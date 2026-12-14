import { ThumbnailFetchError, createThumbnailFetcher } from "./thumbnail-fetcher";

function respond(body: Uint8Array, init: { status?: number; type?: string | null; length?: string } = {}): Response {
  const headers = new Headers();
  if (init.type !== null) headers.set("content-type", init.type ?? "image/jpeg");
  if (init.length !== undefined) headers.set("content-length", init.length);
  return new Response(body, { status: init.status ?? 200, headers });
}

async function failure(promise: Promise<unknown>): Promise<ThumbnailFetchError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ThumbnailFetchError) return error;
    throw error;
  }
  throw new Error("expected the fetch to fail");
}

const URL_OK = "https://cdn.example.com/thumbs/a.jpg";

describe("thumbnail fetcher", () => {
  it("returns the image bytes", async () => {
    const fetcher = createThumbnailFetcher({ fetch: () => Promise.resolve(respond(new Uint8Array([1, 2, 3]))) });
    expect([...(await fetcher(URL_OK))]).toEqual([1, 2, 3]);
  });

  it("only downloads over https", async () => {
    const fetcher = createThumbnailFetcher({ fetch: () => Promise.resolve(respond(new Uint8Array([1]))) });
    expect((await failure(fetcher("http://cdn.example.com/a.jpg"))).code).toBe("invalid_url");
    expect((await failure(fetcher("file:///etc/passwd"))).code).toBe("invalid_url");
    expect((await failure(fetcher("not a url"))).code).toBe("invalid_url");
  });

  it("marks 4xx as permanent and 5xx or 429 as temporary", async () => {
    const statusFetcher = (status: number) =>
      createThumbnailFetcher({ fetch: () => Promise.resolve(respond(new Uint8Array(), { status })) });
    const gone = await failure(statusFetcher(404)(URL_OK));
    expect([gone.code, gone.retryable]).toEqual(["http_status", false]);
    const limited = await failure(statusFetcher(429)(URL_OK));
    expect(limited.retryable).toBe(true);
    const broken = await failure(statusFetcher(503)(URL_OK));
    expect(broken.retryable).toBe(true);
  });

  it("refuses a response that is not an image", async () => {
    const fetcher = createThumbnailFetcher({
      fetch: () => Promise.resolve(respond(new Uint8Array([1]), { type: "text/html" })),
    });
    expect((await failure(fetcher(URL_OK))).code).toBe("not_image");
  });

  it("stops at the size cap, by header or by counting the stream", async () => {
    const byHeader = createThumbnailFetcher({
      maxBytes: 10,
      fetch: () => Promise.resolve(respond(new Uint8Array([1]), { length: "11" })),
    });
    expect((await failure(byHeader(URL_OK))).code).toBe("too_large");
    const byStream = createThumbnailFetcher({
      maxBytes: 10,
      fetch: () => Promise.resolve(respond(new Uint8Array(11))),
    });
    expect((await failure(byStream(URL_OK))).code).toBe("too_large");
  });

  it("aborts when the host does not answer in time", async () => {
    const fetcher = createThumbnailFetcher({
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    });
    const error = await failure(fetcher(URL_OK));
    expect([error.code, error.retryable]).toEqual(["timeout", true]);
  });

  it("reports network errors as temporary", async () => {
    const fetcher = createThumbnailFetcher({ fetch: () => Promise.reject(new TypeError("fetch failed")) });
    const error = await failure(fetcher(URL_OK));
    expect([error.code, error.retryable]).toEqual(["network", true]);
  });
});
