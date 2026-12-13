import type { FetchLike } from "@adintel/platform-clients";

// The Adjust client only returns parsed rows, but a Raw Payload is the response as Adjust sent it. This wrapper hands
// the client an equivalent response and keeps the original text of the last successful call; one instance per call.
export class BodyCapture {
  private captured: string | null = null;

  constructor(private readonly inner: FetchLike) {}

  get body(): string | null {
    return this.captured;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const response = await this.inner(url, init);
    const text = await response.text();
    if (response.ok) {
      this.captured = text;
    }
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
