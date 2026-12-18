import { Test } from "@nestjs/testing";
import request from "supertest";

import { HealthServer } from "../src/health.server";
import { WorkersModule } from "../src/workers.module";

describe("workers GET /healthz", () => {
  let server: HealthServer;
  let close: () => Promise<void>;
  const saved = { DATABASE_URL: process.env.DATABASE_URL, REDIS_URL: process.env.REDIS_URL };

  beforeAll(async () => {
    // The probe does not need the ingestion pipeline, which CI would otherwise start from these two URLs.
    delete process.env.DATABASE_URL;
    delete process.env.REDIS_URL;
    const moduleRef = await Test.createTestingModule({ imports: [WorkersModule] })
      .overrideProvider(HealthServer)
      .useValue(new HealthServer(0))
      .compile();
    await moduleRef.init();
    server = moduleRef.get(HealthServer);
    close = () => moduleRef.close();
  });

  afterAll(async () => {
    await close();
    if (saved.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved.DATABASE_URL;
    if (saved.REDIS_URL === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = saved.REDIS_URL;
  });

  it("returns 200 with status ok", async () => {
    const response = await request(server.httpServer()).get("/healthz");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("returns 404 for unknown routes", async () => {
    const response = await request(server.httpServer()).get("/nope");
    expect(response.status).toBe(404);
  });
});
