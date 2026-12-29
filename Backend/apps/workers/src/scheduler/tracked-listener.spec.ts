import { EventEmitter } from "node:events";

import { startTrackedAccountListener, TRACKED_CHANNEL } from "./tracked-listener";

import type { ListenClient } from "./channel-listener";

class FakeClient extends EventEmitter implements ListenClient {
  readonly queries: string[] = [];
  ended = false;

  constructor(private readonly failConnect = false) {
    super();
  }

  connect(): Promise<void> {
    return this.failConnect ? Promise.reject(new Error("connection refused")) : Promise.resolve();
  }

  query(sql: string): Promise<void> {
    this.queries.push(sql);
    return Promise.resolve();
  }

  end(): Promise<void> {
    this.ended = true;
    return Promise.resolve();
  }

  notify(channel: string, payload?: string): void {
    this.emit("notification", { processId: 1, channel, payload });
  }
}

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

function setup(failFirst = false) {
  const clients: FakeClient[] = [];
  const tracked: string[] = [];
  const warnings: string[] = [];
  const listener = startTrackedAccountListener({
    newClient: () => {
      const client = new FakeClient(failFirst && clients.length === 0);
      clients.push(client);
      return client;
    },
    onTracked: (id) => {
      tracked.push(id);
      return id === "boom" ? Promise.reject(new Error("queue down")) : Promise.resolve();
    },
    warn: (message) => warnings.push(message),
    retryMs: 1_000,
  });
  return { listener, clients, tracked, warnings };
}

describe("startTrackedAccountListener", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("listens on the channel and hands each tracked id to onTracked", async () => {
    const { listener, clients, tracked } = setup();
    await flush();

    clients[0]?.notify(TRACKED_CHANNEL, "acc-1");
    clients[0]?.notify("other_channel", "acc-2");
    clients[0]?.notify(TRACKED_CHANNEL);

    expect(clients[0]?.queries).toEqual([`LISTEN ${TRACKED_CHANNEL}`]);
    expect(tracked).toEqual(["acc-1"]);
    await listener.close();
    expect(clients[0]?.ended).toBe(true);
  });

  it("opens a new connection after a failed connect or a dropped one, and keeps listening", async () => {
    const { listener, clients, tracked, warnings } = setup(true);
    await flush();
    expect(clients).toHaveLength(1);
    expect(warnings).toEqual(["tracked Ad Account listener could not listen, listening again in 1000 ms"]);

    jest.advanceTimersByTime(1_000);
    await flush();
    clients[1]?.emit("error", new Error("server closed the connection"));
    clients[1]?.emit("end");
    jest.advanceTimersByTime(1_000);
    await flush();
    clients[2]?.notify(TRACKED_CHANNEL, "acc-3");

    expect(clients).toHaveLength(3);
    expect(clients[1]?.ended).toBe(true);
    expect(warnings).toHaveLength(2);
    expect(tracked).toEqual(["acc-3"]);
    await listener.close();
  });

  it("reports a failed onTracked without stopping, and opens nothing once closed", async () => {
    const { listener, clients, warnings } = setup();
    await flush();
    clients[0]?.notify(TRACKED_CHANNEL, "boom");
    await flush();
    expect(warnings).toEqual(["could not schedule the structure pull of the tracked Ad Account boom"]);

    await listener.close();
    clients[0]?.emit("end");
    jest.advanceTimersByTime(10_000);
    await flush();
    expect(clients).toHaveLength(1);
    expect(warnings).toHaveLength(1);
  });
});
