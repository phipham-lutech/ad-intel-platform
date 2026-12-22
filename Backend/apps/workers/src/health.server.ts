import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";

const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

export interface HealthServerOptions {
  metrics?: () => Promise<string>;
  token?: string | null;
}

function bearerMatches(header: string | undefined, expected: string): boolean {
  const presented = Buffer.from(header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "");
  const wanted = Buffer.from(expected);
  return presented.length === wanted.length && timingSafeEqual(presented, wanted);
}

@Injectable()
export class HealthServer implements OnModuleInit, OnModuleDestroy {
  private readonly server: Server;

  constructor(
    private readonly port: number,
    private readonly options: HealthServerOptions = {},
  ) {
    this.server = createServer((req, res) => {
      if (req.method === "GET" && req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (req.method === "GET" && req.url === "/metrics" && this.options.metrics) {
        void this.serveMetrics(req, res, this.options.metrics);
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ statusCode: 404, message: "Not Found" }));
    });
  }

  private async serveMetrics(req: IncomingMessage, res: ServerResponse, metrics: () => Promise<string>): Promise<void> {
    const token = this.options.token ?? null;
    if (token !== null && !bearerMatches(req.headers.authorization, token)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ statusCode: 401, message: "Unauthorized" }));
      return;
    }
    try {
      const body = await metrics();
      res.writeHead(200, { "content-type": PROMETHEUS_CONTENT_TYPE, "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ statusCode: 500, message: "Metrics unavailable" }));
    }
  }

  httpServer(): Server {
    return this.server;
  }

  async onModuleInit(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, () => {
        this.server.off("error", reject);
        resolve();
      });
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.server.listening) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
      this.server.closeAllConnections();
    });
  }
}
