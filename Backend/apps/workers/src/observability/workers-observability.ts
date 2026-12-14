import {
  createLogger,
  createMetricsRegistry,
  IngestionMetrics,
  registerStreamLagMetrics,
  secretsFromEnv,
  type Logger,
  type Registry,
  type LogSink,
  type StreamSource,
} from "@adintel/shared";

import { INGEST_RAW_STREAM } from "../runtime/ingest-publisher";

export interface WorkersObservabilityOptions {
  destination?: LogSink;
  streams?: StreamSource;
  streamNames?: readonly string[];
}

export function createWorkersLogger(destination?: LogSink): Logger {
  return createLogger({
    service: "workers",
    secrets: secretsFromEnv(process.env),
    ...(destination === undefined ? {} : { destination }),
  });
}

export class WorkersObservability {
  readonly registry: Registry;
  readonly logger: Logger;
  readonly ingestion: IngestionMetrics;

  constructor(options: WorkersObservabilityOptions = {}) {
    this.registry = createMetricsRegistry("workers");
    this.logger = createWorkersLogger(options.destination);
    this.ingestion = new IngestionMetrics(this.registry);
    if (options.streams) {
      registerStreamLagMetrics(
        this.registry,
        options.streams,
        options.streamNames ?? [INGEST_RAW_STREAM],
        (collector, error) => {
          this.logger.warn({ collector, err: error }, "metric collector failed");
        },
      );
    }
  }
}
