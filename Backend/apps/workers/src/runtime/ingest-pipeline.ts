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
  // Publish even when the payload is the one ingested last (a repair of wrong numbers).
  force?: boolean;
}

export type IngestResult =
  { status: "published"; sha256: string; r2Key: string; streamId: string } | { status: "unchanged"; sha256: string };

export interface UnchangedPull {
  source: IngestRawSource;
  accountId: string;
  kind: IngestRawKind;
  reportingDate: string;
  sha256: string;
  checkedAt: Date;
}

// Told when a pull fetched exactly the payload already written, so the store can record that the data was checked
// against the platform just now even though nothing was published.
export interface UnchangedListener {
  unchanged(pull: UnchangedPull): Promise<void>;
}

export class IngestPipeline {
  constructor(
    private readonly rawStore: RawStore,
    private readonly publisher: Pick<IngestPublisher, "publish">,
    private readonly clock: () => Date = () => new Date(),
    private readonly listener?: UnchangedListener,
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
    const saved = await this.rawStore.save(ref, input.payload, input.force);
    if (!saved.changed) {
      await this.listener?.unchanged({
        source: input.source,
        accountId: input.accountId,
        kind: input.kind,
        reportingDate: input.reportingDate,
        sha256: saved.sha256,
        checkedAt: input.fetchedAt ?? this.clock(),
      });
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
