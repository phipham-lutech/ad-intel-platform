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
});
