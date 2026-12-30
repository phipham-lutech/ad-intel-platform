import { asCredential, CredentialRequestCounter, type CredentialRequests } from "./credential-requests";

const META = "11111111-1111-4111-8111-111111111111";
const GOOGLE = "22222222-2222-4222-8222-222222222222";
const URL = "https://platform.example/report";

function setup(start = "2026-12-30T03:00:00Z") {
  const clock = { ms: Date.parse(start) };
  const stored: CredentialRequests[] = [];
  const warnings: string[] = [];
  const sink = {
    failing: false,
    add: (rows: readonly CredentialRequests[]): Promise<void> => {
      if (sink.failing) return Promise.reject(new Error("postgres is away"));
      stored.push(...rows.map((row) => ({ ...row })));
      return Promise.resolve();
    },
  };
  const counter = new CredentialRequestCounter(sink, {
    warn: (message) => warnings.push(message),
    fetch: () => Promise.resolve(new Response("{}")),
    now: () => clock.ms,
  });
  return { clock, counter, sink, stored, warnings };
}

describe("CredentialRequestCounter", () => {
  it("adds up the requests of each credential, also when their calls run at the same time", async () => {
    const { counter, stored } = setup();
    const send = counter.fetchFor();
    await Promise.all([
      asCredential(META, async () => {
        await send(URL);
        await send(URL);
      }),
      asCredential(GOOGLE, async () => {
        await send(URL);
      }),
    ]);
    await counter.flush();
    expect(stored).toEqual([
      { credentialId: META, day: "2026-12-30", requests: 2 },
      { credentialId: GOOGLE, day: "2026-12-30", requests: 1 },
    ]);
  });

  it("leaves out a request that no stored credential stands behind", async () => {
    const { counter, stored } = setup();
    await counter.fetchFor()(URL);
    await counter.fetchFor(() => null)(URL);
    await counter.flush();
    expect(stored).toEqual([]);
  });

  it("counts a request that fails", async () => {
    const { sink, stored } = setup();
    const counter = new CredentialRequestCounter(sink, {
      warn: () => undefined,
      fetch: () => Promise.reject(new Error("socket hang up")),
    });
    await expect(counter.fetchFor(() => META)(URL)).rejects.toThrow("socket hang up");
    await counter.flush();
    expect(stored).toMatchObject([{ credentialId: META, requests: 1 }]);
  });

  it("starts a new day at midnight in UTC+7", async () => {
    const { clock, counter, stored } = setup("2026-12-30T16:59:59Z");
    const send = counter.fetchFor(() => META);
    await send(URL);
    clock.ms += 1_000;
    await send(URL);
    await counter.flush();
    expect(stored.map((row) => row.day)).toEqual(["2026-12-30", "2026-12-31"]);
  });

  it("keeps the counts of a failed write for the next one", async () => {
    const { counter, sink, stored, warnings } = setup();
    const send = counter.fetchFor(() => META);
    await send(URL);
    sink.failing = true;
    await counter.flush();
    expect(warnings).toHaveLength(1);
    await send(URL);
    sink.failing = false;
    await counter.close();
    expect(stored).toEqual([{ credentialId: META, day: "2026-12-30", requests: 2 }]);
  });
});
