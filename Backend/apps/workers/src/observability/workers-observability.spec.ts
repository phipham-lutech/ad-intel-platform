import { INGESTION_TIERS, METRIC_NAMES, type LogSink, type StreamSource } from "@adintel/shared";

import { WorkersObservability } from "./workers-observability";

const silent: LogSink = { write: () => undefined };
const streams: StreamSource = {
  groups: () => Promise.resolve([{ name: "data-core", lag: 3, pending: 1 }]),
  length: () => Promise.resolve(10),
};

describe("WorkersObservability", () => {
  it("lists every workers-owned metric on its registry", async () => {
    const observability = new WorkersObservability({ destination: silent, streams, streamNames: ["ingest.raw"] });
    const text = await observability.registry.metrics();
    for (const tier of INGESTION_TIERS) {
      expect(text).toContain(`${METRIC_NAMES.ingestionLatency}_count{service="workers",tier="${tier}"} 0`);
    }
    expect(text).toContain(`${METRIC_NAMES.streamLag}{stream="ingest.raw",group="data-core",service="workers"} 3`);
    expect(text).toContain(`${METRIC_NAMES.streamPending}{stream="ingest.raw",group="data-core",service="workers"} 1`);
  });

  it("still serves the ingestion metrics when no redis stream source is configured", async () => {
    const observability = new WorkersObservability({ destination: silent });
    const text = await observability.registry.metrics();
    expect(text).toContain(METRIC_NAMES.ingestionLatency);
    expect(text).not.toContain(`${METRIC_NAMES.streamLag}{`);
  });
});
