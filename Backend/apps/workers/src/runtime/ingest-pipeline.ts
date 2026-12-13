import { IngestRaw, type IngestRawKind, type IngestRawSource } from "./contract";

import type { IngestPublisher } from "./ingest-publisher";
import type { RawPayloadRef, RawStore } from "./raw-store";

export interface IngestInput {
  source: IngestRawSource;
  accountId: string;
  kind: IngestRawKind;
  reportingDate: string;
  hours: number[];
  hourlyUnavailable: boolean;
  fxProvisional: boolean;
  payload: string | Uint8Array;
  part?: string;
  fetchedAt?: Date;
}

export type IngestResult =
  { status: "published"; sha256: string; r2Key: string; streamId: string } | { status: "unchanged"; sha256: string };

export class IngestPipeline {
  constructor(
    private readonly rawStore: RawStore,
    private readonly publisher: Pick<IngestPublisher, "publish">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async ingest(input: IngestInput, signal?: AbortSignal): Promise<IngestResult> {
    signal?.throwIfAborted();
    const ref: RawPayloadRef = {
      source: input.source,
      accountId: input.accountId,
      reportingDate: input.reportingDate,
      kind: input.kind,
      ...(input.part === undefined ? {} : { part: input.part }),
    };
    const saved = await this.rawStore.save(ref, input.payload);
    if (!saved.changed) {
      return { status: "unchanged", sha256: saved.sha256 };
    }
    signal?.throwIfAborted();
    const message = IngestRaw.parse({
      schema_version: 1,
      source: input.source,
      account_id: input.accountId,
      kind: input.kind,
      reporting_date: input.reportingDate,
      hours: input.hours,
      hourly_unavailable: input.hourlyUnavailable,
      r2_key: saved.r2Key,
      sha256: saved.sha256,
      fetched_at: (input.fetchedAt ?? this.clock()).toISOString(),
      fx_provisional: input.fxProvisional,
    });
    const streamId = await this.publisher.publish(message);
    await this.rawStore.remember(ref, saved.sha256);
    return { status: "published", sha256: saved.sha256, r2Key: saved.r2Key, streamId };
  }
}
