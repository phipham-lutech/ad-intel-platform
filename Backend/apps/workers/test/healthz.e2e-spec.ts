import { Test } from "@nestjs/testing";
import request from "supertest";

import { HealthServer } from "../src/health.server";
import { WorkersModule } from "../src/workers.module";

describe("workers GET /healthz", () => {
  let server: HealthServer;
  let close: () => Promise<void>;

  beforeAll(async () => {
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
