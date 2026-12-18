import { describe, expect, it } from "vitest";

import { ApiError } from "../../../app/api";
import { SEED_AI_PURPOSE_SETTINGS, SEED_LLM_MODELS } from "../mocks/seed";

import {
  changedItems,
  draftsOf,
  serverRouteError,
  toItem,
  validateRoute,
  withFallbackProvider,
  withProvider,
} from "./draft";

import type { RouteDraft } from "./draft";

const settings = { items: SEED_AI_PURPOSE_SETTINGS(), models: SEED_LLM_MODELS };
const EMPTY: RouteDraft = {
  provider: "",
  model: "",
  modelCustom: false,
  effort: "",
  fallbackProvider: "",
  fallbackModel: "",
  fallbackCustom: false,
};

describe("ai model drafts", () => {
  it("reads the saved routes and marks ids outside the catalog as custom", () => {
    const drafts = draftsOf({
      ...settings,
      items: settings.items.map((item) =>
        item.purpose === "CREATIVE_ATTRIBUTES" ? { ...item, model: "gemini-9-ultra" } : item,
      ),
    });
    expect(drafts.EVALUATION_EXPLAIN.provider).toBe("");
    expect(drafts.INSIGHT_DRAFT).toMatchObject({ provider: "anthropic", effort: "low", fallbackProvider: "gemini" });
    expect(drafts.CREATIVE_ATTRIBUTES).toMatchObject({ model: "gemini-9-ultra", modelCustom: true });
  });

  it("starts a provider from its default model and gives Claude a low effort", () => {
    const claude = withProvider(EMPTY, "anthropic", SEED_LLM_MODELS);
    expect(claude).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" });
    const gemini = withProvider(claude, "gemini", SEED_LLM_MODELS);
    expect(gemini).toMatchObject({ provider: "gemini", model: "gemini-2.5-flash", effort: "" });
    expect(withProvider(claude, "", SEED_LLM_MODELS)).toEqual(EMPTY);
  });

  it("keeps effort while Claude is the fallback and never picks the main model as fallback", () => {
    const gemini = withProvider(EMPTY, "gemini", SEED_LLM_MODELS);
    expect(withFallbackProvider(gemini, "anthropic", SEED_LLM_MODELS)).toMatchObject({ effort: "low" });
    const claude = withProvider(EMPTY, "anthropic", SEED_LLM_MODELS);
    expect(withFallbackProvider(claude, "anthropic", SEED_LLM_MODELS).fallbackModel).toBe("claude-haiku-5-5");
  });

  it("sends only the purposes that changed, with null fields for a reset", () => {
    const base = draftsOf(settings);
    expect(changedItems(base, base)).toEqual([]);
    const current = { ...base, INSIGHT_DRAFT: EMPTY };
    expect(changedItems(base, current)).toEqual([
      {
        purpose: "INSIGHT_DRAFT",
        provider: null,
        model: null,
        effort: null,
        fallback_provider: null,
        fallback_model: null,
      },
    ]);
  });

  it("drops effort from the payload when no Claude model is in the route", () => {
    const route = { ...withProvider(EMPTY, "openai", SEED_LLM_MODELS), effort: "high" as const };
    expect(toItem("INSIGHT_DRAFT", route).effort).toBeNull();
  });

  it("mirrors the server rules: model id, fallback differs from the main model", () => {
    const claude = withProvider(EMPTY, "anthropic", SEED_LLM_MODELS);
    expect(validateRoute({ ...claude, model: " " })).toEqual({ model: "required" });
    expect(validateRoute({ ...claude, model: "claude sonnet" })).toEqual({ model: "invalidModel" });
    expect(validateRoute({ ...claude, fallbackProvider: "anthropic", fallbackModel: "claude-sonnet-5-5" })).toEqual({
      fallback: "sameAsMain",
    });
    expect(validateRoute(EMPTY)).toEqual({});
  });

  it("maps items.<index>.<field> of a VALIDATION_FAILED back to the purpose sent at that index", () => {
    const sent = [toItem("CREATIVE_ATTRIBUTES", EMPTY), toItem("INSIGHT_DRAFT", EMPTY)];
    const rejected = (field: string) => new ApiError("VALIDATION_FAILED", { field }, 400);
    expect(serverRouteError(rejected("items.1.fallback_provider"), sent)).toEqual({
      purpose: "INSIGHT_DRAFT",
      field: "fallback",
    });
    expect(serverRouteError(rejected("items.0.effort"), sent)).toEqual({
      purpose: "CREATIVE_ATTRIBUTES",
      field: "effort",
    });
    expect(serverRouteError(rejected("items.5.model"), sent)).toBeNull();
    expect(serverRouteError(rejected("body"), sent)).toBeNull();
  });
});
