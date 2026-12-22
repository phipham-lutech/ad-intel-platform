export const DEFAULT_SHUTDOWN_GRACE_SECONDS = 20;
const HARD_DEADLINE_MARGIN_MS = 10_000;
// A terminal Ctrl+C reaches the process directly and again through the wrapper script that forwards SIGTERM, so signals
// this close together are one request to stop, not a second one asking to force it.
const SIGNAL_DEBOUNCE_MS = 1_000;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export function shutdownGraceMs(source: Record<string, string | undefined> = process.env): number {
  const seconds = Number(source.SHUTDOWN_GRACE_SECONDS ?? DEFAULT_SHUTDOWN_GRACE_SECONDS);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_SHUTDOWN_GRACE_SECONDS) * 1000;
}

export interface ShutdownLog {
  info(message: string): void;
  error(message: string): void;
}

export interface GracefulShutdownOptions {
  close: () => Promise<void>;
  graceMs: number;
  log: ShutdownLog;
  exit?: (code: number) => void;
  signals?: Pick<NodeJS.Process, "on" | "off">;
}

// The first signal closes the app and exits 0 once it is closed. A later signal, more than a second after the first,
// exits at once. If closing outlives the grace period plus a margin, the process exits 1 instead of hanging.
export function installGracefulShutdown(options: GracefulShutdownOptions): () => void {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const signals = options.signals ?? process;
  let firstAt: number | null = null;

  const onSignal = (signal: string): void => {
    const now = Date.now();
    if (firstAt !== null) {
      if (now - firstAt > SIGNAL_DEBOUNCE_MS) {
        options.log.error(`${signal} again: exiting now`);
        exit(130);
      }
      return;
    }
    firstAt = now;
    options.log.info(`${signal} received: shutting down, Ctrl+C again to exit now`);
    const deadline = setTimeout(() => {
      options.log.error("shutdown did not finish in time: exiting");
      exit(1);
    }, options.graceMs + HARD_DEADLINE_MARGIN_MS);
    deadline.unref();
    options.close().then(
      () => {
        clearTimeout(deadline);
        exit(0);
      },
      (error: unknown) => {
        clearTimeout(deadline);
        options.log.error(`shutdown failed: ${error instanceof Error ? error.message : String(error)}`);
        exit(1);
      },
    );
  };

  const handlers = SIGNALS.map((signal) => {
    const handler = (): void => {
      onSignal(signal);
    };
    signals.on(signal, handler);
    return [signal, handler] as const;
  });
  return () => {
    for (const [signal, handler] of handlers) signals.off(signal, handler);
  };
}
