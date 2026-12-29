import { startChannelListener, type ChannelListener, type ListenClient } from "./channel-listener";

// The channel the ad_accounts trigger notifies when an Ad Account starts being tracked; the payload is its id.
export const TRACKED_CHANNEL = "ad_account_tracked";

export interface TrackedListenerDeps {
  newClient: () => ListenClient;
  onTracked: (adAccountId: string) => Promise<unknown>;
  warn: (message: string, error?: unknown) => void;
  retryMs?: number;
}

// Hands every id notified on TRACKED_CHANNEL to `onTracked`. A lost notification only delays that Ad Account to the
// hourly structure-sync tick.
export function startTrackedAccountListener(deps: TrackedListenerDeps): ChannelListener {
  return startChannelListener({
    channel: TRACKED_CHANNEL,
    name: "tracked Ad Account",
    newClient: deps.newClient,
    warn: deps.warn,
    ...(deps.retryMs === undefined ? {} : { retryMs: deps.retryMs }),
    onNotify: (adAccountId) => {
      if (adAccountId === "") return;
      deps.onTracked(adAccountId).catch((error: unknown) => {
        deps.warn(`could not schedule the structure pull of the tracked Ad Account ${adAccountId}`, error);
      });
    },
  });
}
