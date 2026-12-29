import { recoverCredentials } from "./recover";

import type { FailedCredential, RecoveryStore } from "./store";

const credential = (id: string): FailedCredential => ({
  id,
  platform: "google",
  secretEnc: `enc:${id}`,
  meta: {},
  errorCode: "GOOGLE_TOKEN_REJECTED",
});

function memoryStore(ids: string[], replaced: string[] = []): { store: RecoveryStore; active: string[] } {
  const active: string[] = [];
  return {
    active,
    store: {
      failed: () => Promise.resolve(ids.map(credential)),
      reactivate: ({ id }) => {
        if (replaced.includes(id)) return Promise.resolve(false);
        active.push(id);
        return Promise.resolve(true);
      },
    },
  };
}

describe("recoverCredentials", () => {
  it("sets a credential back to active once its platform accepts it again", async () => {
    const { store, active } = memoryStore(["hk"]);
    const lines: string[] = [];
    const info = (line: string) => lines.push(line);
    const report = await recoverCredentials({ store, probe: () => Promise.resolve(), info });
    expect(active).toEqual(["hk"]);
    expect(report).toEqual({ recovered: ["hk"], stillFailing: [] });
    expect(lines).toEqual([
      "google credential hk (GOOGLE_TOKEN_REJECTED) is accepted again and was set back to active",
    ]);
  });

  it("leaves a credential that is still refused and goes on with the others", async () => {
    const { store, active } = memoryStore(["revoked", "hk"]);
    const probe = ({ id }: FailedCredential): Promise<void> =>
      id === "revoked" ? Promise.reject(new Error("refused")) : Promise.resolve();
    const report = await recoverCredentials({ store, probe, info: () => undefined });
    expect(active).toEqual(["hk"]);
    expect(report).toEqual({ recovered: ["hk"], stillFailing: ["revoked"] });
  });

  it("does not report a credential an admin changed during the check", async () => {
    const { store } = memoryStore(["hk"], ["hk"]);
    const report = await recoverCredentials({ store, probe: () => Promise.resolve(), info: () => undefined });
    expect(report).toEqual({ recovered: [], stillFailing: [] });
  });
});
