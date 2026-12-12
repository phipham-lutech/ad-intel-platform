import { createServer, type Server } from "node:http";

import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";

@Injectable()
export class HealthServer implements OnModuleInit, OnModuleDestroy {
  private readonly server: Server;

  constructor(private readonly port: number) {
    this.server = createServer((req, res) => {
      if (req.method === "GET" && req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ statusCode: 404, message: "Not Found" }));
    });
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
    });
  }
}
