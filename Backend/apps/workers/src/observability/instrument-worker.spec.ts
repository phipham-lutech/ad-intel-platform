import { EventEmitter } from "node:events";

import { createLogger, createMetricsRegistry, IngestionMetrics, METRIC_NAMES, type LogSink } from "@adintel/shared";

import { instrumentWorker } from "./instrument-worker";

import type { Job, Worker } from "bullmq";

const LEAK = "EAABsbCS1iHgBO-leaked-token-value";

class Lines implements LogSink {
  readonly written: string[] = [];
  write(line: string): void {
    this.written.push(line);
  }
}

function fakeJob(fields: Partial<Record<string, unknown>>): Job {
  return {
    id: "7",
    name: "pull",
    queueName: "delivery-hot",
    attemptsMade: 1,
    opts: { attempts: 5 },
    timestamp: 1_000_000,
    finishedOn: 1_042_000,
    data: { accessToken: LEAK },
    ...fields,
  } as unknown as Job;
}

function setup(): { worker: EventEmitter; text: () => Promise<string>; lines: Lines } {
  const registry = createMetricsRegistry("workers");
  const lines = new Lines();
  const worker = new EventEmitter();
  instrumentWorker(
    worker as unknown as Worker,
    "delivery-hot",
    new IngestionMetrics(registry),
    createLogger({ service: "workers", destination: lines }),
  );
  return { worker, text: () => registry.metrics(), lines };
}

function sample(text: string, name: string, ...labels: string[]): number | undefined {
  const line = text
    .split("\n")
    .find((entry) => entry.startsWith(name) && labels.every((label) => entry.includes(label)));
  return line === undefined ? undefined : Number(line.slice(line.lastIndexOf(" ") + 1));
}

describe("instrumentWorker", () => {
  it("records enqueue-to-finish latency of a completed pull job under its tier", async () => {
    const { worker, text } = setup();
    worker.emit("completed", fakeJob({}));
    const body = await text();
    expect(sample(body, `${METRIC_NAMES.ingestionLatency}_sum`, 'tier="hot"')).toBe(42);
    expect(sample(body, METRIC_NAMES.ingestionJobs, 'tier="hot"', 'outcome="completed"')).toBe(1);
  });

  it("ignores scheduler ticks and queues that are not an ingestion tier", async () => {
    const registry = createMetricsRegistry("workers");
    const worker = new EventEmitter();
    const metrics = new IngestionMetrics(registry);
    const logger = createLogger({ service: "workers", destination: new Lines() });
    instrumentWorker(worker as unknown as Worker, "delivery-hot", metrics, logger);
    instrumentWorker(worker as unknown as Worker, "fx-daily", metrics, logger);
    worker.emit("completed", fakeJob({ name: "tick" }));
    const body = await registry.metrics();
    expect(sample(body, `${METRIC_NAMES.ingestionLatency}_count`, 'tier="hot"')).toBe(0);
  });

  it("counts only a final failure, not an attempt that will be retried", async () => {
    const { worker, text } = setup();
    worker.emit("failed", fakeJob({ attemptsMade: 2 }), new Error("429"));
    expect(sample(await text(), METRIC_NAMES.ingestionJobs, 'outcome="failed"')).toBeUndefined();
    worker.emit("failed", fakeJob({ attemptsMade: 5 }), new Error("boom"));
    expect(sample(await text(), METRIC_NAMES.ingestionJobs, 'tier="hot"', 'outcome="failed"')).toBe(1);
  });

  it("logs job outcomes without the job payload or credentials in the error", () => {
    const { worker, lines } = setup();
    worker.emit("completed", fakeJob({}));
    worker.emit("failed", fakeJob({ attemptsMade: 5 }), new Error(`request failed: access_token=${LEAK}`));
    const all = lines.written.join("");
    expect(all).not.toContain(LEAK);
    expect(all).toContain("job failed");
    expect(all).toContain("job completed");
  });
});
