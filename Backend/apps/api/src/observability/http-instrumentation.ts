import type { HttpMetrics, Logger } from "@adintel/shared";

const UNMATCHED_ROUTE = "(unmatched)";

export interface ResponseHookRequest {
  method: string;
  routeOptions: { url?: string | undefined };
}

export interface ResponseHookReply {
  statusCode: number;
  elapsedTime: number;
}

export interface ResponseHookHost {
  addHook(
    name: "onResponse",
    hook: (request: ResponseHookRequest, reply: ResponseHookReply, done: () => void) => void,
  ): unknown;
}

// Records one metric sample and one log line per finished request. The route is the matched pattern; the raw url (which
// can carry ids and credentials in its query string) is never logged or used as a label.
export function instrumentHttp(host: ResponseHookHost, metrics: HttpMetrics, logger: Logger): void {
  host.addHook("onResponse", (request, reply, done) => {
    const route = request.routeOptions.url ?? UNMATCHED_ROUTE;
    metrics.observe(request.method, route, reply.statusCode, reply.elapsedTime / 1000);
    logger.info(
      {
        method: request.method,
        route,
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime * 1000) / 1000,
      },
      "request completed",
    );
    done();
  });
}
