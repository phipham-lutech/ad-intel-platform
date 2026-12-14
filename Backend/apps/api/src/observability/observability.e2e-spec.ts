import { createLogger, METRIC_NAMES, type LogSink } from "@adintel/shared";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

import { AppModule } from "../app.module";
import { APP_LOGGER, METRICS_DB, METRICS_TOKEN } from "./observability.tokens";
import { configureApiPrefix } from "../openapi/api-prefix";

import type { QueryExecutor } from "@adintel/shared";

const LEAKED_TOKEN = "EAABsbCS1iHgBO-leaked-token-value";

class Lines implements LogSink {
  readonly written: string[] = [];
  write(line: string): void {
    this.written.push(line);
  }
}

const database: QueryExecutor = {
  query: (text) => {
    if (text.includes("ingestion_watermarks")) return Promise.resolve({ rows: [{ value: "4" }] });
    if (text.includes("anomaly_holds")) return Promise.resolve({ rows: [{ value: "1" }] });
    return Promise.resolve({ rows: [{ purpose: "INSIGHT_DRAFT", value: "0.750000" }] });
  },
};

async function createApp(options: { token?: string; lines: Lines }): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(METRICS_DB)
    .useValue(database)
    .overrideProvider(METRICS_TOKEN)
    .useValue(options.token ?? null)
    .overrideProvider(APP_LOGGER)
    .useValue(createLogger({ service: "api", destination: options.lines, level: "info" }))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  configureApiPrefix(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("api observability", () => {
  const lines = new Lines();
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp({ lines });
  });

  afterAll(async () => {
    await app.close();
  });

  it("exposes every api-owned metric on /metrics outside the api prefix", async () => {
    await app.inject({ method: "GET", url: "/healthz" });
    const response = await app.inject({ method: "GET", url: "/metrics" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/plain");
    const body = response.body;
    expect(body).toMatch(new RegExp(`^${METRIC_NAMES.gapsOpen}\\{[^}]*\\} 4$`, "m"));
    expect(body).toMatch(new RegExp(`^${METRIC_NAMES.anomalyHoldsOpen}\\{[^}]*\\} 1$`, "m"));
    expect(body).toMatch(new RegExp(`^${METRIC_NAMES.aiCostDaily}\\{[^}]*purpose="INSIGHT_DRAFT"[^}]*\\} 0.75$`, "m"));
    expect(body).toMatch(new RegExp(`^${METRIC_NAMES.httpDuration}_count\\{[^}]*route="/healthz"[^}]*\\} 1$`, "m"));
    expect(body).toContain('service="api"');
  });

  it("labels requests by route pattern and never by raw url", async () => {
    await app.inject({ method: "GET", url: `/healthz?access_token=${LEAKED_TOKEN}` });
    await app.inject({ method: "GET", url: "/no-such-route-123" });
    const body = (await app.inject({ method: "GET", url: "/metrics" })).body;
    expect(body).not.toContain(LEAKED_TOKEN);
    expect(body).not.toContain("no-such-route-123");
  });

  it("logs one structured line per request without query strings or credentials", async () => {
    await app.inject({
      method: "GET",
      url: `/healthz?access_token=${LEAKED_TOKEN}`,
      headers: { authorization: `Bearer ${LEAKED_TOKEN}`, cookie: `sid=${LEAKED_TOKEN}` },
    });
    const all = lines.written.join("");
    expect(all).not.toContain(LEAKED_TOKEN);
    const entry = lines.written
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((record) => record.msg === "request completed" && record.route === "/healthz");
    expect(entry).toMatchObject({ service: "api", method: "GET", status: 200 });
    expect(typeof entry?.durationMs).toBe("number");
  });
});

describe("api /metrics access token", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp({ token: "scrape-token-value", lines: new Lines() });
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects scrapes without the bearer token", async () => {
    expect((await app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(401);
    const wrong = await app.inject({ method: "GET", url: "/metrics", headers: { authorization: "Bearer nope" } });
    expect(wrong.statusCode).toBe(401);
  });

  it("serves scrapes that present the bearer token and keeps /healthz open", async () => {
    const ok = await app.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer scrape-token-value" },
    });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
  });
});
