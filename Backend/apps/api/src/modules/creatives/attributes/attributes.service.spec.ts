import { AttributesService } from "./attributes.service";
import { AttributeCatalogService } from "./catalog.service";
import { NamingService } from "./naming.service";
import { MemoryAttributeStore } from "./testing/memory-attribute-store";
import { AppScope } from "../../iam/rbac/app-scope";

import type { NamingConventionSpec } from "@adintel/shared";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "99999999-9999-4999-8999-999999999999";

const V1: NamingConventionSpec = {
  separator: "_",
  fields: [
    { attribute: "format", position: 1 },
    { attribute: "hook_type", position: 2 },
  ],
};

interface Fixture {
  store: MemoryAttributeStore;
  attributes: AttributesService;
  naming: NamingService;
}

function fixture(): Fixture {
  const store = new MemoryAttributeStore();
  const catalog = new AttributeCatalogService(store);
  const attributes = new AttributesService(store, catalog);
  const naming = new NamingService(store, catalog, attributes);
  return { store, attributes, naming };
}

function creative(store: MemoryAttributeStore, id: string, displayName: string, accounts = [ACCOUNT]): void {
  store.addCreative({ id, displayName, adAccountIds: accounts, appIds: [APP] });
}

const C1 = "c1000000-0000-4000-8000-000000000001";
const C2 = "c1000000-0000-4000-8000-000000000002";

describe("applyNaming", () => {
  it("assigns the parsed attributes and records the convention version", async () => {
    const { store, attributes } = fixture();
    const v1 = store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16");
    const outcome = await attributes.applyNaming(C1);
    expect(outcome).toMatchObject({ status: "assigned", versionId: v1.id });
    expect(store.attributes).toEqual([
      expect.objectContaining({ attribute: "format", value: "ugc", source: "naming", namingVersionId: v1.id }),
      expect.objectContaining({ attribute: "hook_type", value: "question", source: "naming", namingVersionId: v1.id }),
    ]);
  });

  it("leaves a name that does not match in the queue and assigns nothing", async () => {
    const { store, attributes } = fixture();
    store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_mystery_9x16");
    creative(store, C2, "no-separators-here");
    expect(await attributes.applyNaming(C1)).toEqual({ status: "queued" });
    expect(await attributes.applyNaming(C2)).toEqual({ status: "queued" });
    expect(store.attributes).toEqual([]);
    const queue = await attributes.listQueue({ limit: 10 });
    expect(queue.map((item) => item.creativeId)).toEqual([C1, C2]);
  });

  it("queues a creative whose Ad Account has no active convention", async () => {
    const { store, attributes } = fixture();
    creative(store, C1, "BS_UGC_question_9x16");
    expect(await attributes.applyNaming(C1)).toEqual({ status: "queued" });
  });

  it("keeps attributes split by an older version when the convention changes", async () => {
    const { store, attributes, naming } = fixture();
    const v1 = store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16");
    await attributes.applyNaming(C1);
    const v2 = await naming.create(
      {
        ad_account_id: ACCOUNT,
        separator: "_",
        fields: [
          { attribute: "format", position: 2 },
          { attribute: "hook_type", position: 1 },
        ],
      },
      USER,
    );
    expect(v2.version).toBe(2);
    expect(await attributes.applyNaming(C1)).toEqual({ status: "already_parsed" });
    expect(store.attributes.map((row) => [row.attribute, row.value, row.namingVersionId])).toEqual([
      ["format", "ugc", v1.id],
      ["hook_type", "question", v1.id],
    ]);
  });

  it("parses a creative that was in the queue with the new version", async () => {
    const { store, attributes, naming } = fixture();
    store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_question_UGC_9x16");
    expect(await attributes.applyNaming(C1)).toEqual({ status: "queued" });
    const v2 = await naming.create(
      {
        ad_account_id: ACCOUNT,
        separator: "_",
        fields: [
          { attribute: "format", position: 2 },
          { attribute: "hook_type", position: 1 },
        ],
      },
      USER,
    );
    expect(store.attributes.map((row) => [row.attribute, row.value, row.namingVersionId])).toEqual([
      ["format", "ugc", v2.id],
      ["hook_type", "question", v2.id],
    ]);
  });

  it("splits an NFD Vietnamese name exactly like its NFC form", async () => {
    const { store, attributes } = fixture();
    store.addConvention(ACCOUNT, V1);
    const nfc = "BS_UGC_Câu hỏi_9x16".normalize("NFC");
    creative(store, C1, nfc);
    creative(store, C2, nfc.normalize("NFD"));
    await attributes.applyNaming(C1);
    await attributes.applyNaming(C2);
    const values = (id: string): [string, string][] =>
      store.attributes.filter((row) => row.creativeId === id).map((row) => [row.attribute, row.value]);
    expect(values(C1)).toEqual([
      ["format", "ugc"],
      ["hook_type", "câu hỏi"],
    ]);
    expect(values(C2)).toEqual(values(C1));
  });

  it("reports an unknown creative", async () => {
    const { attributes } = fixture();
    expect(await attributes.applyNaming(C1)).toEqual({ status: "not_found" });
  });

  it("never mixes two versions when another run wrote naming rows after the first check", async () => {
    const { store, attributes } = fixture();
    const v1 = store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16");
    const v2 = store.addConvention(ACCOUNT, {
      separator: "_",
      fields: [
        { attribute: "format", position: 1 },
        { attribute: "aspect_ratio", position: 3 },
      ],
    });
    const check = store.hasNamingAttributes.bind(store);
    store.hasNamingAttributes = async (id: string): Promise<boolean> => {
      const seen = await check(id);
      await store.writeNaming(id, v1.id, [{ attribute: "format", value: "ugc" }]);
      return seen;
    };
    expect(await attributes.applyNaming(C1)).toEqual({ status: "already_parsed" });
    expect(store.attributes.map((row) => [row.attribute, row.namingVersionId])).toEqual([["format", v1.id]]);
    expect(v2.id).not.toBe(v1.id);
  });

  it("tries the conventions of each linked Ad Account", async () => {
    const { store, attributes } = fixture();
    store.addConvention(ACCOUNT, { separator: "-", fields: [{ attribute: "format", position: 0 }] });
    const other = store.addConvention(OTHER_ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16", [ACCOUNT, OTHER_ACCOUNT]);
    expect(await attributes.applyNaming(C1)).toMatchObject({ status: "assigned", versionId: other.id });
  });
});

describe("manual attributes", () => {
  const actor = (scope = AppScope.all()): { userId: string; appScope: AppScope } => ({ userId: USER, appScope: scope });

  it("wins over every other source in the effective view", async () => {
    const { store, attributes } = fixture();
    store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16");
    await attributes.applyNaming(C1);
    store.attributes.push({
      creativeId: C1,
      attribute: "format",
      source: "ai",
      value: "motion",
      confidence: "0.950",
      namingVersionId: null,
      decidedBy: null,
    });
    const { before, after } = await attributes.updateManual(
      C1,
      { attributes: [{ attribute: "format", value: "Motion" }] },
      actor(),
    );
    expect(before.find((row) => row.attribute === "format")).toMatchObject({ source: "naming", value: "ugc" });
    expect(after.find((row) => row.attribute === "format")).toMatchObject({
      source: "manual",
      value: "motion",
      confidence: "1.000",
    });
    expect(after.find((row) => row.attribute === "hook_type")).toMatchObject({ source: "naming" });
    expect(store.attributes.filter((row) => row.attribute === "format")).toHaveLength(3);
  });

  it("is not overwritten by a later naming parse", async () => {
    const { store, attributes } = fixture();
    store.addConvention(ACCOUNT, V1);
    creative(store, C1, "BS_UGC_question_9x16");
    await attributes.updateManual(C1, { attributes: [{ attribute: "format", value: "motion" }] }, actor());
    await attributes.applyNaming(C1);
    expect((await attributes.effective(C1)).find((row) => row.attribute === "format")).toMatchObject({
      source: "manual",
      value: "motion",
    });
  });

  it("stores hook_seconds as a number without the catalog", async () => {
    const { store, attributes } = fixture();
    creative(store, C1, "x");
    const { after } = await attributes.updateManual(
      C1,
      { attributes: [{ attribute: "hook_seconds", value: "3" }] },
      actor(),
    );
    expect(after).toEqual([{ attribute: "hook_seconds", value: "3", source: "manual", confidence: "1.000" }]);
  });

  it.each([
    [{ attributes: [{ attribute: "color", value: "red" }] }, "VALIDATION_FAILED"],
    [{ attributes: [{ attribute: "format", value: "mystery" }] }, "ATTRIBUTE_VALUE_NOT_IN_CATALOG"],
    [{ attributes: [{ attribute: "hook_seconds", value: "abc" }] }, "ATTRIBUTE_VALUE_INVALID"],
    [{ attributes: [{ attribute: "format", value: "   " }] }, "ATTRIBUTE_VALUE_INVALID"],
    [{ attributes: [{ attribute: "format", value: "a".repeat(65) }] }, "ATTRIBUTE_VALUE_INVALID"],
    [
      {
        attributes: [
          { attribute: "format", value: "ugc" },
          { attribute: "format", value: "motion" },
        ],
      },
      "VALIDATION_FAILED",
    ],
    [{ attributes: [] }, "VALIDATION_FAILED"],
  ])("rejects %j with %s and writes nothing", async (body, code) => {
    const { store, attributes } = fixture();
    creative(store, C1, "x");
    await expect(attributes.updateManual(C1, body, actor())).rejects.toMatchObject({
      response: expect.objectContaining({ code }) as unknown,
    });
    expect(store.attributes).toEqual([]);
  });

  it("answers CREATIVE_NOT_FOUND for an unknown id, a malformed id and a creative outside the App Scope", async () => {
    const { store, attributes } = fixture();
    creative(store, C1, "x");
    const body = { attributes: [{ attribute: "format", value: "ugc" }] };
    const expected = { response: expect.objectContaining({ code: "CREATIVE_NOT_FOUND" }) as unknown };
    await expect(attributes.updateManual(C2, body, actor())).rejects.toMatchObject(expected);
    await expect(attributes.updateManual("nope", body, actor())).rejects.toMatchObject(expected);
    await expect(
      attributes.updateManual(C1, body, actor(AppScope.only(["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]))),
    ).rejects.toMatchObject(expected);
    await expect(attributes.updateManual(C1, body, actor(AppScope.only([APP])))).resolves.toBeDefined();
  });
});

describe("naming conventions", () => {
  it("numbers versions per Ad Account, keeps one active and never edits an old version", async () => {
    const { store, naming } = fixture();
    store.adAccounts.add(ACCOUNT);
    const first = await naming.create(
      { ad_account_id: ACCOUNT, separator: "_", fields: V1.fields.map((f) => ({ ...f })) },
      USER,
    );
    const second = await naming.create(
      { ad_account_id: ACCOUNT, separator: "-", fields: [{ attribute: "cta", position: 0 }] },
      USER,
    );
    expect([first.version, second.version]).toEqual([1, 2]);
    const listed = await naming.list(ACCOUNT);
    expect(listed.map((row) => [row.version, row.status])).toEqual([
      [2, "active"],
      [1, "retired"],
    ]);
    expect(listed[1]).toMatchObject({ separator: "_", fields: V1.fields });
  });

  it.each([
    [{ separator: "_", fields: [{ attribute: "color", position: 0 }] }, "UNKNOWN_ATTRIBUTE"],
    [
      {
        separator: "_",
        fields: [
          { attribute: "format", position: 0 },
          { attribute: "cta", position: 0 },
        ],
      },
      "DUPLICATE_POSITION",
    ],
  ])("rejects an invalid convention %j", async (input, issue) => {
    const { store, naming } = fixture();
    store.adAccounts.add(ACCOUNT);
    await expect(naming.create({ ad_account_id: ACCOUNT, ...input }, USER)).rejects.toMatchObject({
      response: { code: "NAMING_CONVENTION_INVALID", params: expect.objectContaining({ issue }) as unknown },
    });
  });

  it("parses with a new version a creative that only has AI Attributes, since naming ranks above ai", async () => {
    const { store, naming } = fixture();
    creative(store, C1, "BS_UGC_question_9x16");
    store.attributes.push({
      creativeId: C1,
      attribute: "format",
      source: "ai",
      value: "motion",
      confidence: "0.900",
      namingVersionId: null,
      decidedBy: null,
    });
    const v1 = await naming.create({ ad_account_id: ACCOUNT, ...V1, fields: V1.fields.map((f) => ({ ...f })) }, USER);
    expect(
      store.attributes.filter((row) => row.source === "naming").map((row) => [row.attribute, row.namingVersionId]),
    ).toEqual([
      ["format", v1.id],
      ["hook_type", v1.id],
    ]);
  });

  it("loads the catalog once per queue run, not once per creative", async () => {
    const { store, naming } = fixture();
    creative(store, C1, "BS_UGC_question_9x16");
    creative(store, C2, "BS_motion_shock_9x16");
    const listValues = jest.spyOn(store, "listValues");
    await naming.create({ ad_account_id: ACCOUNT, ...V1, fields: V1.fields.map((f) => ({ ...f })) }, USER);
    expect(store.attributes.filter((row) => row.source === "naming")).toHaveLength(4);
    expect(listValues).toHaveBeenCalledTimes(1);
  });

  it("rejects an unknown Ad Account", async () => {
    const { naming } = fixture();
    await expect(
      naming.create({ ad_account_id: ACCOUNT, separator: "_", fields: [{ attribute: "format", position: 0 }] }, USER),
    ).rejects.toMatchObject({ response: { code: "AD_ACCOUNT_NOT_FOUND" } });
  });

  it("previews a name against one version with the catalog", async () => {
    const { store, naming } = fixture();
    const v1 = store.addConvention(ACCOUNT, V1);
    expect(await naming.preview(v1.id, { name: "BS_UGC_question_9x16" })).toEqual({
      matched: true,
      attributes: { format: "ugc", hook_type: "question" },
    });
    expect(await naming.preview(v1.id, { name: "BS_UGC_mystery" })).toEqual({ matched: false, attributes: {} });
    await expect(naming.preview("nope", { name: "x" })).rejects.toMatchObject({
      response: { code: "NAMING_CONVENTION_NOT_FOUND" },
    });
  });
});

describe("attribute catalog", () => {
  it("adds, retires and restores values; retired values are no longer accepted", async () => {
    const { store, attributes } = fixture();
    const catalog = new AttributeCatalogService(store);
    creative(store, C1, "x");
    await catalog.add("format", "  Livestream ", USER);
    await expect(catalog.add("format", "Livestream", USER)).rejects.toMatchObject({
      response: { code: "ATTRIBUTE_VALUE_EXISTS" },
    });
    const accept = (value: string): Promise<unknown> =>
      attributes.updateManual(
        C1,
        { attributes: [{ attribute: "format", value }] },
        { userId: USER, appScope: AppScope.all() },
      );
    await expect(accept("LIVESTREAM")).resolves.toBeDefined();
    expect((await attributes.effective(C1))[0]).toMatchObject({ value: "Livestream" });
    expect(await catalog.retire("format", "Livestream")).toBe(true);
    await expect(accept("Livestream")).rejects.toMatchObject({ response: { code: "ATTRIBUTE_VALUE_NOT_IN_CATALOG" } });
    expect(await catalog.restore("format", "Livestream")).toBe(true);
    await expect(accept("Livestream")).resolves.toBeDefined();
  });

  it("refuses a catalog for hook_seconds and for unknown attributes", async () => {
    const { store } = fixture();
    const catalog = new AttributeCatalogService(store);
    await expect(catalog.add("hook_seconds", "3", USER)).rejects.toMatchObject({
      response: { code: "ATTRIBUTE_VALUE_INVALID" },
    });
    await expect(catalog.add("color", "red", USER)).rejects.toMatchObject({
      response: { code: "ATTRIBUTE_VALUE_INVALID" },
    });
  });
});
