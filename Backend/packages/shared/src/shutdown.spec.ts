import { installGracefulShutdown, shutdownGraceMs } from "./shutdown";

type Handler = () => void;

function fakeSignals() {
  const handlers = new Map<string, Handler>();
  return {
    on: (signal: string, handler: Handler) => handlers.set(signal, handler),
    off: (signal: string) => handlers.delete(signal),
    emit: (signal: string) => {
      handlers.get(signal)?.();
    },
  };
}

function flush(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function setup(close: () => Promise<void>) {
  const signals = fakeSignals();
  const exit = jest.fn<undefined, [number]>();
  installGracefulShutdown({
    close,
    graceMs: 1000,
    log: { info: jest.fn(), error: jest.fn() },
    exit,
    signals: signals as unknown as Pick<NodeJS.Process, "on" | "off">,
  });
  return { signals, exit };
}

describe("installGracefulShutdown", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("closes once and exits 0, ignoring a signal that follows at once", async () => {
    const close = jest.fn(() => Promise.resolve());
    const { signals, exit } = setup(close);
    signals.emit("SIGINT");
    signals.emit("SIGTERM");
    await flush();
    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("exits 1 when close fails", async () => {
    const { signals, exit } = setup(() => Promise.reject(new Error("boom")));
    signals.emit("SIGTERM");
    await flush();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("exits at once on a later signal", () => {
    jest.useFakeTimers({ now: 0 });
    const { signals, exit } = setup(() => new Promise<void>(() => undefined));
    signals.emit("SIGINT");
    jest.setSystemTime(1500);
    signals.emit("SIGINT");
    expect(exit).toHaveBeenCalledWith(130);
  });

  it("exits 1 when close outlives the grace period", () => {
    jest.useFakeTimers({ now: 0 });
    const { signals, exit } = setup(() => new Promise<void>(() => undefined));
    signals.emit("SIGTERM");
    jest.advanceTimersByTime(11_001);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe("shutdownGraceMs", () => {
  it("reads seconds and falls back to the default", () => {
    expect(shutdownGraceMs({ SHUTDOWN_GRACE_SECONDS: "5" })).toBe(5000);
    expect(shutdownGraceMs({ SHUTDOWN_GRACE_SECONDS: "x" })).toBe(20000);
    expect(shutdownGraceMs({})).toBe(20000);
  });
});
