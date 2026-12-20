import { ApiError } from "../../../app/api";

import type { Schemas } from "../../../api/client";

export type Purpose = Schemas["AiPurpose"];
export type LlmProvider = Schemas["LlmProvider"];
export type Effort = Schemas["LlmEffort"];
export type ModelOption = Schemas["LlmModelOption"];
export type PurposeItem = Schemas["AiPurposeSettingInput"];

export const PURPOSES: readonly Purpose[] = ["EVALUATION_EXPLAIN", "INSIGHT_DRAFT", "CREATIVE_ATTRIBUTES"];
export const PROVIDERS: readonly LlmProvider[] = ["anthropic", "gemini", "gemini_gateway", "openai"];
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

// Mirrors the gateway defaults (DEFAULT_LLM_MODELS, DEFAULT_ANTHROPIC_EFFORT) so picking a provider starts from the
// model the server would choose itself.
const DEFAULT_MODELS: Readonly<Record<LlmProvider, string>> = {
  anthropic: "claude-sonnet-5-5",
  gemini: "gemini-2.5-flash",
  gemini_gateway: "gemini-2.5-flash",
  openai: "gpt-4.1-mini",
};
export const DEFAULT_EFFORT: Effort = "low";

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
// numeric(12,4) of the daily budget: up to 8 integer digits and 4 decimals, never negative.
const BUDGET = /^\d{1,8}(\.\d{1,4})?$/;

export interface RouteDraft {
  provider: LlmProvider | "";
  model: string;
  modelCustom: boolean;
  effort: Effort | "";
  fallbackProvider: LlmProvider | "";
  fallbackModel: string;
  fallbackCustom: boolean;
  // Daily budget in USD as typed; "" = not set.
  budget: string;
}

export type Drafts = Record<Purpose, RouteDraft>;

export type RouteErrorCode = "required" | "invalidModel" | "sameAsMain" | "invalidBudget" | "rejected";
export type RouteField = "model" | "effort" | "fallback" | "budget";
export type RouteErrors = Partial<Record<RouteField, RouteErrorCode>>;

export const isKnownModel = (models: readonly ModelOption[], provider: LlmProvider, model: string): boolean =>
  models.some((option) => option.provider === provider && option.model === model);

export const modelsOf = (models: readonly ModelOption[], provider: LlmProvider): ModelOption[] =>
  models.filter((option) => option.provider === provider);

export const defaultModelFor = (models: readonly ModelOption[], provider: LlmProvider): string => {
  const preferred = DEFAULT_MODELS[provider];
  if (isKnownModel(models, provider, preferred)) return preferred;
  return modelsOf(models, provider)[0]?.model ?? preferred;
};

export const usesAnthropic = (draft: RouteDraft): boolean =>
  draft.provider === "anthropic" || draft.fallbackProvider === "anthropic";

export const toDraft = (setting: Schemas["AiPurposeSetting"], models: readonly ModelOption[]): RouteDraft => {
  const provider = setting.provider ?? "";
  const model = setting.model ?? "";
  const fallbackProvider = setting.fallback_provider ?? "";
  const fallbackModel = setting.fallback_model ?? "";
  return {
    provider,
    model,
    modelCustom: provider !== "" && model !== "" && !isKnownModel(models, provider, model),
    effort: setting.effort ?? "",
    fallbackProvider,
    fallbackModel,
    fallbackCustom:
      fallbackProvider !== "" && fallbackModel !== "" && !isKnownModel(models, fallbackProvider, fallbackModel),
    budget: setting.daily_budget_usd ?? "",
  };
};

export const draftsOf = (settings: Schemas["AiPurposeSettings"]): Drafts => {
  const byPurpose = new Map(settings.items.map((item) => [item.purpose, item]));
  const empty = (purpose: Purpose): Schemas["AiPurposeSetting"] => ({
    purpose,
    provider: null,
    model: null,
    effort: null,
    fallback_provider: null,
    fallback_model: null,
    daily_budget_usd: null,
    updated_at: null,
  });
  const entries = PURPOSES.map(
    (purpose) => [purpose, toDraft(byPurpose.get(purpose) ?? empty(purpose), settings.models)] as const,
  );
  return Object.fromEntries(entries) as Drafts;
};

const budgetOf = (draft: RouteDraft): string | null => (draft.budget.trim() === "" ? null : draft.budget.trim());

// "5", "5.0" and "5.0000" are the same limit.
const sameBudget = (left: string | null | undefined, right: string | null | undefined): boolean =>
  (left ?? null) === (right ?? null) ||
  (left != null && right != null && BUDGET.test(left) && BUDGET.test(right) && Number(left) === Number(right));

export const toItem = (purpose: Purpose, draft: RouteDraft, withBudget = true): PurposeItem => {
  const budget = withBudget ? { daily_budget_usd: budgetOf(draft) } : {};
  if (draft.provider === "") {
    return {
      purpose,
      provider: null,
      model: null,
      effort: null,
      fallback_provider: null,
      fallback_model: null,
      ...budget,
    };
  }
  const hasFallback = draft.fallbackProvider !== "";
  return {
    purpose,
    provider: draft.provider,
    model: draft.model.trim(),
    effort: usesAnthropic(draft) && draft.effort !== "" ? draft.effort : null,
    fallback_provider: hasFallback ? draft.fallbackProvider || null : null,
    fallback_model: hasFallback ? draft.fallbackModel.trim() : null,
    ...budget,
  };
};

const sameItem = (left: PurposeItem, right: PurposeItem): boolean =>
  left.provider === right.provider &&
  left.model === right.model &&
  left.effort === right.effort &&
  left.fallback_provider === right.fallback_provider &&
  left.fallback_model === right.fallback_model &&
  sameBudget(left.daily_budget_usd, right.daily_budget_usd);

// The budget is sent only when it changed: an item without it keeps the stored limit on the server.
export const changedItems = (base: Drafts, current: Drafts): PurposeItem[] =>
  PURPOSES.flatMap((purpose) => {
    const before = toItem(purpose, base[purpose]);
    const after = toItem(purpose, current[purpose]);
    if (sameItem(before, after)) return [];
    const budgetMoved = !sameBudget(before.daily_budget_usd, after.daily_budget_usd);
    return [budgetMoved ? after : toItem(purpose, current[purpose], false)];
  });

// Picking a provider starts from its default model and keeps the route valid: effort only when Claude is in the
// route, and a fallback never equal to the main model.
export const withProvider = (
  draft: RouteDraft,
  provider: LlmProvider | "",
  models: readonly ModelOption[],
): RouteDraft => {
  if (provider === "") {
    return {
      provider,
      model: "",
      modelCustom: false,
      effort: "",
      fallbackProvider: "",
      fallbackModel: "",
      fallbackCustom: false,
      budget: draft.budget,
    };
  }
  const next: RouteDraft = { ...draft, provider, model: defaultModelFor(models, provider), modelCustom: false };
  if (next.fallbackProvider === provider && next.fallbackModel === next.model) {
    next.fallbackProvider = "";
    next.fallbackModel = "";
    next.fallbackCustom = false;
  }
  return normalizeEffort(next);
};

export const withFallbackProvider = (
  draft: RouteDraft,
  provider: LlmProvider | "",
  models: readonly ModelOption[],
): RouteDraft => {
  if (provider === "")
    return normalizeEffort({ ...draft, fallbackProvider: "", fallbackModel: "", fallbackCustom: false });
  const candidates = modelsOf(models, provider).filter(
    (option) => !(provider === draft.provider && option.model === draft.model),
  );
  const preferred = defaultModelFor(models, provider);
  const model = provider === draft.provider && preferred === draft.model ? (candidates[0]?.model ?? "") : preferred;
  return normalizeEffort({ ...draft, fallbackProvider: provider, fallbackModel: model, fallbackCustom: false });
};

const normalizeEffort = (draft: RouteDraft): RouteDraft => {
  if (!usesAnthropic(draft)) return { ...draft, effort: "" };
  return draft.effort === "" ? { ...draft, effort: DEFAULT_EFFORT } : draft;
};

const checkModel = (model: string): RouteErrorCode | null => {
  const trimmed = model.trim();
  if (trimmed === "") return "required";
  return MODEL_ID.test(trimmed) ? null : "invalidModel";
};

export const validateRoute = (draft: RouteDraft): RouteErrors => {
  const errors: RouteErrors = {};
  const budget = draft.budget.trim();
  if (budget !== "" && !BUDGET.test(budget)) errors.budget = "invalidBudget";
  if (draft.provider === "") return errors;
  const model = checkModel(draft.model);
  if (model !== null) errors.model = model;
  if (draft.fallbackProvider !== "") {
    const fallback = checkModel(draft.fallbackModel);
    if (fallback !== null) errors.fallback = fallback;
    else if (draft.fallbackProvider === draft.provider && draft.fallbackModel.trim() === draft.model.trim()) {
      errors.fallback = "sameAsMain";
    }
  }
  return errors;
};

const SERVER_FIELD = /^items\.(\d+)\.([a-z_]+)$/;
const FIELD_OF: Readonly<Record<string, RouteField>> = {
  provider: "model",
  model: "model",
  effort: "effort",
  fallback_provider: "fallback",
  fallback_model: "fallback",
  daily_budget_usd: "budget",
};

// VALIDATION_FAILED names "items.<index>.<field>" of the body sent; the index points into `sent`.
export const serverRouteError = (
  error: unknown,
  sent: readonly PurposeItem[],
): { purpose: Purpose; field: RouteField } | null => {
  if (!(error instanceof ApiError) || error.code !== "VALIDATION_FAILED") return null;
  const field = error.params["field"];
  const match = typeof field === "string" ? SERVER_FIELD.exec(field) : null;
  if (match === null) return null;
  const purpose = sent[Number(match[1])]?.purpose;
  const route = FIELD_OF[match[2] ?? ""];
  return purpose === undefined || route === undefined ? null : { purpose, field: route };
};

export const priceOf = (
  models: readonly ModelOption[],
  provider: LlmProvider | "",
  model: string,
): ModelOption | null =>
  provider === ""
    ? null
    : (models.find((option) => option.provider === provider && option.model === model.trim()) ?? null);
