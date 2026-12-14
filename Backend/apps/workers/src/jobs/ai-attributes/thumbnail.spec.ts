import { createThumbnailFetcher, ThumbnailError } from "./thumbnail";

function respond(body: Uint8Array | string, init: ResponseInit): typeof fetch {
  return () => Promise.resolve(new Response(body, init));
}

describe("createThumbnailFetcher", () => {
  it("returns the mime type and base64 body of an image", async () => {
    const fetcher = createThumbnailFetcher({
      fetch: respond(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg; charset=binary" } }),
    });
    await expect(fetcher("https://cdn.example/a.jpg")).resolves.toEqual({ mimeType: "image/jpeg", dataBase64: "AQID" });
  });

  it("never fetches a URL that is not https", async () => {
    const fetchSpy = jest.fn();
    const fetcher = createThumbnailFetcher({ fetch: fetchSpy });
    await expect(fetcher("http://cdn.example/a.jpg")).rejects.toMatchObject({ reason: "NOT_HTTPS" });
    await expect(fetcher("file:///etc/passwd")).rejects.toBeInstanceOf(ThumbnailError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a failed status, a non image body and a body over the size cap", async () => {
    const status = createThumbnailFetcher({ fetch: respond("gone", { status: 404 }) });
    await expect(status("https://cdn.example/a")).rejects.toMatchObject({ reason: "HTTP_STATUS" });
    const html = createThumbnailFetcher({ fetch: respond("<html>", { headers: { "content-type": "text/html" } }) });
    await expect(html("https://cdn.example/a")).rejects.toMatchObject({ reason: "NOT_IMAGE" });
    const big = createThumbnailFetcher({
      maxBytes: 2,
      fetch: respond(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }),
    });
    await expect(big("https://cdn.example/a")).rejects.toMatchObject({ reason: "TOO_LARGE" });
  });

  it("maps a network failure to NETWORK", async () => {
    const fetcher = createThumbnailFetcher({ fetch: () => Promise.reject(new Error("ECONNRESET")) });
    await expect(fetcher("https://cdn.example/a")).rejects.toMatchObject({ reason: "NETWORK" });
  });

  it("asks fetch not to follow redirects and follows only https hops itself", async () => {
    const seen: { url: string; redirect: RequestInit["redirect"] }[] = [];
    const hops: Record<string, Response> = {
      "https://cdn.example/a": new Response(null, { status: 302, headers: { location: "/b" } }),
      "https://cdn.example/b": new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } }),
    };
    const fetcher = createThumbnailFetcher({
      fetch: (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        seen.push({ url, redirect: init?.redirect });
        return Promise.resolve(hops[url] ?? new Response("missing", { status: 404 }));
      },
    });
    await expect(fetcher("https://cdn.example/a")).resolves.toEqual({ mimeType: "image/png", dataBase64: "AQ==" });
    expect(seen).toEqual([
      { url: "https://cdn.example/a", redirect: "manual" },
      { url: "https://cdn.example/b", redirect: "manual" },
    ]);
  });

  it("refuses a redirect to a URL that is not https and stops after too many hops", async () => {
    const downgrade = createThumbnailFetcher({
      fetch: () => Promise.resolve(new Response(null, { status: 301, headers: { location: "http://10.0.0.1/x" } })),
    });
    await expect(downgrade("https://cdn.example/a")).rejects.toMatchObject({ reason: "NOT_HTTPS" });
    const loop = jest.fn(() =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: "https://cdn.example/again" } })),
    );
    const looping = createThumbnailFetcher({ fetch: loop });
    await expect(looping("https://cdn.example/a")).rejects.toMatchObject({ reason: "TOO_MANY_REDIRECTS" });
    expect(loop.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("stops reading a body without content-length as soon as it passes the cap", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(4));
      },
    });
    const fetcher = createThumbnailFetcher({
      maxBytes: 10,
      fetch: () => Promise.resolve(new Response(stream, { headers: { "content-type": "image/png" } })),
    });
    await expect(fetcher("https://cdn.example/a")).rejects.toMatchObject({ reason: "TOO_LARGE" });
    expect(pulled).toBeLessThan(10);
  });
});
