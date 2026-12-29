import type { AccessSnapshot } from "../access-context";
import type { AccessCache } from "../access.cache";

export interface CacheHarness {
  cache: AccessCache;
  // A second cache instance sharing the same store, to prove invalidation is visible across API processes.
  sibling?: AccessCache;
}

const snapshot = (permissions: AccessSnapshot["permissions"] = ["overview.view"]): AccessSnapshot => ({
  permissions,
  superAdmin: false,
  allApps: false,
  appIds: ["11111111-1111-4111-8111-111111111111"],
});

export function describeAccessCacheContract(name: string, setup: () => Promise<CacheHarness>): void {
  describe(`${name} access cache contract`, () => {
    let harness: CacheHarness;

    beforeEach(async () => {
      harness = await setup();
    });

    it("loads once and then serves the cached snapshot", async () => {
      const loader = jest.fn(() => Promise.resolve(snapshot()));
      expect(await harness.cache.load("u1", loader)).toEqual(snapshot());
      expect(await harness.cache.load("u1", loader)).toEqual(snapshot());
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it("never caches a missing user", async () => {
      const loader = jest.fn(() => Promise.resolve(null));
      expect(await harness.cache.load("ghost", loader)).toBeNull();
      expect(await harness.cache.load("ghost", loader)).toBeNull();
      expect(loader).toHaveBeenCalledTimes(2);
    });

    it("keeps users apart", async () => {
      await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      const other = await harness.cache.load("u2", () => Promise.resolve(snapshot(["audit.view"])));
      expect(other?.permissions).toEqual(["audit.view"]);
    });

    it("invalidateUser reloads that user only", async () => {
      await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      await harness.cache.load("u2", () => Promise.resolve(snapshot(["overview.view"])));
      await harness.cache.invalidateUser("u1");
      const reloaded = await harness.cache.load("u1", () => Promise.resolve(snapshot(["fx.view"])));
      const untouched = await harness.cache.load("u2", () => Promise.resolve(snapshot(["fx.view"])));
      expect(reloaded?.permissions).toEqual(["fx.view"]);
      expect(untouched?.permissions).toEqual(["overview.view"]);
    });

    it("invalidateAll reloads every user", async () => {
      await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      await harness.cache.load("u2", () => Promise.resolve(snapshot(["overview.view"])));
      await harness.cache.invalidateAll();
      for (const userId of ["u1", "u2"]) {
        const reloaded = await harness.cache.load(userId, () => Promise.resolve(snapshot(["fx.view"])));
        expect(reloaded?.permissions).toEqual(["fx.view"]);
      }
    });

    it("does not keep a snapshot that was loaded while an invalidation happened", async () => {
      const stale = await harness.cache.load("u1", async () => {
        await harness.cache.invalidateUser("u1");
        return snapshot(["users.update"]);
      });
      expect(stale?.permissions).toEqual(["users.update"]);
      const fresh = await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      expect(fresh?.permissions).toEqual(["overview.view"]);
    });

    it("does not keep a snapshot that was loaded while every user was invalidated", async () => {
      await harness.cache.load("u1", async () => {
        await harness.cache.invalidateAll();
        return snapshot(["users.update"]);
      });
      const fresh = await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      expect(fresh?.permissions).toEqual(["overview.view"]);
    });

    it("returns copies, so a caller cannot edit what is cached", async () => {
      const first = await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      first?.permissions.push("users.update");
      const second = await harness.cache.load("u1", () => Promise.resolve(snapshot(["fx.view"])));
      expect(second?.permissions).toEqual(["overview.view"]);
    });

    it("shares invalidation with a sibling instance on the same store", async () => {
      if (harness.sibling === undefined) return;
      await harness.cache.load("u1", () => Promise.resolve(snapshot(["overview.view"])));
      await harness.sibling.invalidateUser("u1");
      const reloaded = await harness.cache.load("u1", () => Promise.resolve(snapshot(["fx.view"])));
      expect(reloaded?.permissions).toEqual(["fx.view"]);
    });
  });
}
