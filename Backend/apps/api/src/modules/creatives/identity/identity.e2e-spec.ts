import { randomUUID } from "node:crypto";

import { createIdentityTestApp } from "./testing/identity-test-app";
import { AnalyticsReadCache } from "../../analytics/analytics-read.cache";

import type { IdentityTestApp } from "./testing/identity-test-app";

describe("creative identity API", () => {
  let t: IdentityTestApp;
  let operator: Record<string, string>;
  let viewer: Record<string, string>;

  beforeEach(async () => {
    t = await createIdentityTestApp();
    operator = await t.addUser("operator", { roleCode: "operator", allApps: true });
    viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("lets the Creative list show a merge and a split at once", async () => {
    const read = jest.fn(() => Promise.resolve("rows"));
    const list = () => t.app.get(AnalyticsReadCache, { strict: false }).load("creative-list", {}, read);
    const target = t.creatives.addCreative("meta image");
    const source = t.creatives.addCreative("tiktok image");
    t.creatives.addMedia(target, { externalRef: "meta-1" });
    const moved = t.creatives.addMedia(source, { externalRef: "tt-1", platform: "tiktok" });
    await list();
    await list();
    expect(read).toHaveBeenCalledTimes(1);
    const merge = await t.post("/creatives/merge", operator, { target_id: target, source_ids: [source] });
    expect(merge.status).toBe(200);
    await list();
    expect(read).toHaveBeenCalledTimes(2);
    const split = await t.post(`/creatives/${target}/split`, operator, { platform_media_ids: [moved] });
    expect(split.status).toBeLessThan(300);
    await list();
    expect(read).toHaveBeenCalledTimes(3);
  });

  describe("POST /creatives/merge", () => {
    function seedTwo(): { target: string; source: string; mediaA: string; mediaB: string } {
      const target = t.creatives.addCreative("meta image");
      const source = t.creatives.addCreative("tiktok image");
      const mediaA = t.creatives.addMedia(target, { externalRef: "meta-1" });
      const mediaB = t.creatives.addMedia(source, { externalRef: "tt-1", platform: "tiktok" });
      return { target, source, mediaA, mediaB };
    }

    it("moves the sources' Platform Media into the target with manual links and removes the sources", async () => {
      const { target, source, mediaA, mediaB } = seedTwo();
      const response = await t.post("/creatives/merge", operator, { target_id: target, source_ids: [source] });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: target,
        platforms: ["meta", "tiktok"],
        platform_media: [
          { id: mediaA, link_source: "phash" },
          { id: mediaB, link_source: "manual", link_confidence: "1.000" },
        ],
      });
      expect(t.creatives.creativeOf(mediaB)).toBe(target);
      expect(t.creatives.creatives.has(source)).toBe(false);
      expect(t.creatives.media.get(mediaB)).toMatchObject({ linkSource: "manual", decidedBy: "operator" });
    });

    it("answers with a CreativeDetail whose metrics are pending until the Evaluation re-reads it", async () => {
      const { target, source } = seedTwo();
      const response = await t.post("/creatives/merge", operator, { target_id: target, source_ids: [source] });
      expect(response.body).toMatchObject({
        spend: "0",
        ipm: { value: null, pending: true },
        score: null,
        label: null,
        evaluations: [],
        latest_recommendation: null,
      });
    });

    it("writes one audit entry with the moved Platform Media", async () => {
      const { target, source, mediaB } = seedTwo();
      await t.post("/creatives/merge", operator, { target_id: target, source_ids: [source] });
      expect(t.audit.entries).toHaveLength(1);
      expect(t.audit.entries[0]).toMatchObject({
        permission: "creatives.merge_split",
        entityType: "creatives",
        entityId: target,
        actorUserId: "operator",
        after: { moved_platform_media_ids: [mediaB], removed_creative_ids: [source] },
      });
    });

    it("rejects a viewer, an anonymous caller and a missing CSRF token", async () => {
      const { target, source } = seedTwo();
      const body = { target_id: target, source_ids: [source] };
      expect((await t.post("/creatives/merge", viewer, body)).status).toBe(403);
      expect([401, 403]).toContain((await t.post("/creatives/merge", {}, body)).status);
      const withoutCsrf = await t.post("/creatives/merge", { cookie: operator.cookie ?? "" }, body);
      expect(withoutCsrf.status).toBe(403);
      expect(t.creatives.creatives.has(source)).toBe(true);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("validates the body", async () => {
      const { target, source } = seedTwo();
      const bad: unknown[] = [
        {},
        { target_id: "nope", source_ids: [source] },
        { target_id: target, source_ids: [] },
        { target_id: target, source_ids: [target] },
        { target_id: target, source_ids: [source, source] },
        { target_id: target, source_ids: ["nope"] },
      ];
      for (const body of bad) {
        const response = await t.post("/creatives/merge", operator, body);
        expect(response).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
      }
    });

    it("answers 404 when any Creative does not exist and changes nothing", async () => {
      const { target, source, mediaB } = seedTwo();
      const response = await t.post("/creatives/merge", operator, {
        target_id: target,
        source_ids: [source, randomUUID()],
      });
      expect(response).toMatchObject({ status: 404, body: { code: "CREATIVE_NOT_FOUND" } });
      expect(t.creatives.creativeOf(mediaB)).toBe(source);
    });

    it("hides Creatives outside the operator's App Scope behind the same 404", async () => {
      const appA = randomUUID();
      const appB = randomUUID();
      const scoped = await t.addUser("scoped", { roleCode: "operator", allApps: false, appIds: [appA] });
      const mine = t.creatives.addCreative("mine");
      t.creatives.addMedia(mine, { externalRef: "a", appId: appA });
      const theirs = t.creatives.addCreative("theirs");
      const theirMedia = t.creatives.addMedia(theirs, { externalRef: "b", appId: appB });
      const response = await t.post("/creatives/merge", scoped, { target_id: mine, source_ids: [theirs] });
      expect(response).toMatchObject({ status: 404, body: { code: "CREATIVE_NOT_FOUND" } });
      expect(t.creatives.creativeOf(theirMedia)).toBe(theirs);

      const sibling = t.creatives.addCreative("sibling");
      t.creatives.addMedia(sibling, { externalRef: "c", appId: appA });
      const ok = await t.post("/creatives/merge", scoped, { target_id: mine, source_ids: [sibling] });
      expect(ok.status).toBe(200);
    });
  });

  describe("POST /creatives/:id/split", () => {
    it("moves the chosen Platform Media to a new Creative with manual links", async () => {
      const creative = t.creatives.addCreative("two platforms");
      const keep = t.creatives.addMedia(creative, { externalRef: "meta-1" });
      const move = t.creatives.addMedia(creative, { externalRef: "tt-1", platform: "tiktok" });
      const response = await t.post(`/creatives/${creative}/split`, operator, { platform_media_ids: [move] });
      expect(response.status).toBe(201);
      const created = t.creatives.creativeOf(move);
      expect(created).toBeDefined();
      expect(created).not.toBe(creative);
      expect(t.creatives.creativeOf(keep)).toBe(creative);
      expect(response.body).toMatchObject({
        id: created,
        platform_media: [{ id: move, link_source: "manual", link_confidence: "1.000" }],
      });
      expect(t.creatives.media.get(move)?.decidedBy).toBe("operator");
      expect(t.audit.entries[0]).toMatchObject({
        entityId: creative,
        after: { new_creative_id: created, moved_platform_media_ids: [move] },
      });
    });

    it("refuses Platform Media that belong to another Creative", async () => {
      const creative = t.creatives.addCreative("one");
      t.creatives.addMedia(creative, { externalRef: "a" });
      t.creatives.addMedia(creative, { externalRef: "b" });
      const other = t.creatives.addCreative("other");
      const stranger = t.creatives.addMedia(other, { externalRef: "c" });
      const response = await t.post(`/creatives/${creative}/split`, operator, { platform_media_ids: [stranger] });
      expect(response).toMatchObject({
        status: 422,
        body: { code: "PLATFORM_MEDIA_NOT_IN_CREATIVE", params: { platform_media_ids: [stranger] } },
      });
      expect(t.creatives.creativeOf(stranger)).toBe(other);
    });

    it("refuses to move every Platform Media out of the Creative", async () => {
      const creative = t.creatives.addCreative("one");
      const only = t.creatives.addMedia(creative, { externalRef: "a" });
      const response = await t.post(`/creatives/${creative}/split`, operator, { platform_media_ids: [only] });
      expect(response).toMatchObject({ status: 422, body: { code: "SPLIT_EMPTIES_CREATIVE" } });
    });

    it("answers 404 for an unknown Creative and 400 for a bad id or body", async () => {
      const unknown = await t.post(`/creatives/${randomUUID()}/split`, operator, {
        platform_media_ids: [randomUUID()],
      });
      expect(unknown).toMatchObject({ status: 404, body: { code: "CREATIVE_NOT_FOUND" } });
      const badId = await t.post("/creatives/not-a-uuid/split", operator, { platform_media_ids: [randomUUID()] });
      expect(badId).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
      const emptyBody = await t.post(`/creatives/${randomUUID()}/split`, operator, { platform_media_ids: [] });
      expect(emptyBody).toMatchObject({ status: 400, body: { code: "VALIDATION_FAILED" } });
    });

    it("rejects a viewer", async () => {
      const creative = t.creatives.addCreative("one");
      const media = t.creatives.addMedia(creative, { externalRef: "a" });
      t.creatives.addMedia(creative, { externalRef: "b" });
      expect((await t.post(`/creatives/${creative}/split`, viewer, { platform_media_ids: [media] })).status).toBe(403);
    });
  });
});
