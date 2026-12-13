import { BodyCapture } from "./body-capture";

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

describe("BodyCapture", () => {
  it("returns a readable response and remembers the original body text", async () => {
    const capture = new BodyCapture(() => Promise.resolve(jsonResponse('{"rows":[ ]}')));
    const response = await capture.fetch("https://example.test/report");
    expect(await response.json()).toEqual({ rows: [] });
    expect(capture.body).toBe('{"rows":[ ]}');
  });

  it("keeps the status so the client still classifies failures", async () => {
    const capture = new BodyCapture(() => Promise.resolve(jsonResponse("denied", 401)));
    const response = await capture.fetch("https://example.test/report");
    expect(response.status).toBe(401);
    expect(response.ok).toBe(false);
  });

  it("does not keep the body of a failed response", async () => {
    const capture = new BodyCapture(() => Promise.resolve(jsonResponse("denied", 500)));
    await capture.fetch("https://example.test/report");
    expect(capture.body).toBeNull();
  });

  it("passes the url and init to the underlying fetch", async () => {
    const inner = jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(() =>
      Promise.resolve(jsonResponse("{}")),
    );
    const init = { method: "GET" };
    await new BodyCapture(inner).fetch("https://example.test/x", init);
    expect(inner).toHaveBeenCalledWith("https://example.test/x", init);
  });
});
