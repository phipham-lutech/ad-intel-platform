import type { Notification } from "pg";

// The channel the ad_accounts trigger notifies when an Ad Account starts being tracked; the payload is its id.
export const TRACKED_CHANNEL = "ad_account_tracked";
const DEFAULT_RETRY_MS = 5_000;

// The part of a pg Client the listener uses: one connection that stays open for LISTEN.
export interface ListenClient {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  on(event: "notification", listener: (message: Notification) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  end(): Promise<void>;
}

export interface TrackedListenerDeps {
  newClient: () => ListenClient;
  onTracked: (adAccountId: string) => Promise<unknown>;
  warn: (message: string, error?: unknown) => void;
  retryMs?: number;
}

export interface TrackedListener {
  close(): Promise<void>;
}

// Listens on TRACKED_CHANNEL and hands every id to `onTracked`. It never fails the process: a connection that cannot
// open or drops is opened again after `retryMs`. A notification sent while it is down is lost, which only delays that
// Ad Account to the hourly structure-sync tick.
export function startTrackedAccountListener(deps: TrackedListenerDeps): TrackedListener {
  const retryMs = deps.retryMs ?? DEFAULT_RETRY_MS;
  let closed = false;
  let client: ListenClient | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const scheduleRetry = (): void => {
    if (closed || retry !== null) return;
    retry = setTimeout(() => {
      retry = null;
      void open();
    }, retryMs);
  };

  const drop = (current: ListenClient, reason: string, error?: unknown): void => {
    if (client !== current) return;
    client = null;
    current.end().catch(() => undefined);
    if (closed) return;
    deps.warn(`tracked Ad Account listener ${reason}, listening again in ${String(retryMs)} ms`, error);
    scheduleRetry();
  };

  const open = async (): Promise<void> => {
    if (closed) return;
    const current = deps.newClient();
    client = current;
    current.on("notification", (message) => {
      if (message.channel !== TRACKED_CHANNEL || !message.payload) return;
      const adAccountId = message.payload;
      deps.onTracked(adAccountId).catch((error: unknown) => {
        deps.warn(`could not schedule the structure pull of the tracked Ad Account ${adAccountId}`, error);
      });
    });
    current.on("error", (error) => {
      drop(current, "lost its connection", error);
    });
    current.on("end", () => {
      drop(current, "connection ended");
    });
    try {
      await current.connect();
      await current.query(`LISTEN ${TRACKED_CHANNEL}`);
    } catch (error) {
      drop(current, "could not listen", error);
    }
  };

  void open();
  return {
    close: async () => {
      closed = true;
      if (retry !== null) clearTimeout(retry);
      retry = null;
      const current = client;
      client = null;
      await current?.end().catch(() => undefined);
    },
  };
}
