import type { EnrichmentCreative } from "./client";

export interface SyncLogger {
  info(message: string): void;
  warn(message: string): void;
}

export const silentLogger: SyncLogger = { info: () => undefined, warn: () => undefined };

export interface EnrichmentCursorState {
  updatedSince: string | null;
}

export interface EnrichmentCursorStore {
  load(): Promise<EnrichmentCursorState>;
  save(state: EnrichmentCursorState): Promise<void>;
}

export interface EnrichmentStagingStore {
  upsertMany(items: readonly EnrichmentCreative[]): Promise<number>;
}

export interface EnrichmentAlerts {
  raise(): Promise<void>;
  resolve(): Promise<void>;
}

export interface SqlExecutor {
  query(text: string, params: readonly unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}
