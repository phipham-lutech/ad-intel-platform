import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";

import type { ChildProcess } from "node:child_process";

const CAN_LISTEN_SCRIPT =
  "require('node:net').createServer().on('error',()=>process.exit(1)).listen(0,'127.0.0.1',()=>process.exit(0))";

export function redisServerAvailable(): boolean {
  if (spawnSync("redis-server", ["--version"], { stdio: "ignore" }).status !== 0) return false;
  return spawnSync(process.execPath, ["-e", CAN_LISTEN_SCRIPT], { stdio: "ignore" }).status === 0;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

export interface RunningRedis {
  url: string;
  stop: () => Promise<void>;
}

export async function startRedisServer(): Promise<RunningRedis> {
  const port = await freePort();
  const child: ChildProcess = spawn(
    "redis-server",
    ["--port", String(port), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no"],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("redis-server did not start in time"));
    }, 10_000);
    child.once("error", reject);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Ready to accept connections")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return {
    url: `redis://127.0.0.1:${String(port)}`,
    stop: () =>
      new Promise<void>((resolve) => {
        child.once("exit", () => {
          resolve();
        });
        child.kill("SIGTERM");
      }),
  };
}
