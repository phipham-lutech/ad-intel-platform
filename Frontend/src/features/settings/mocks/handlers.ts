import { delay, http, HttpResponse } from "msw";

import { API_BASE_PATH } from "../../../api/client";
import { APPS } from "../../../app/mocks/fixtures";

import {
  ADMIN_ID,
  SEED_AD_ACCOUNTS,
  SEED_AI_PURPOSE_SETTINGS,
  SEED_CREDENTIALS,
  SEED_FORMULAS,
  SEED_LLM_KEYS,
  SEED_LLM_MODELS,
  SEED_NAMING,
  SEED_UNMAPPED,
  seedFxRates,
} from "./seed";

import type { Schemas } from "../../../api/client";
import type { HttpHandler } from "msw";

const ROOT = `*${API_BASE_PATH}`;

function matchesSearch(row: Schemas["AdAccount"], q: string | null): boolean {
  if (q === null) return true;
  const needle = q.toLowerCase();
  const compact = q.replace(/[-\s]/g, "").toLowerCase();
  return (
    row.name.toLowerCase().includes(needle) ||
    row.external_id.toLowerCase().includes(needle) ||
    row.external_id
      .replace(/-/g, "")
      .toLowerCase()
      .includes(compact === "" ? needle : compact)
  );
}
const STATUS_ORDER: readonly Schemas["AdAccount"]["platform_status"][] = ["active", "unknown", "inactive"];
const STEP_UP_MS = 10 * 60_000;
const MAX_DELAY_MS = 3000;
const SECRET_REJECTED = "invalid";
const WRONG_PASSWORD = "wrong";

const errorBody = (code: string, params: Record<string, unknown> = {}): Schemas["ErrorResponse"] => ({
  code,
  params,
});

const fail = (status: number, code: string, params?: Record<string, unknown>): Response =>
  HttpResponse.json(errorBody(code, params), { status });

// Mirrors SECRET_SHAPES in the API (connections.schemas.ts) so a form that drifts from it fails here too.
const SECRET_SHAPES: Readonly<Record<string, Readonly<Record<string, { required: string[]; optional: string[] }>>>> = {
  meta: { system_user_token: { required: ["access_token", "app_id", "app_secret"], optional: [] } },
  google: {
    service_account: { required: ["service_account_json", "login_customer_id"], optional: ["developer_token"] },
  },
  tiktok: {
    auth_code: { required: ["app_id", "app_secret", "auth_code"], optional: [] },
    access_token: { required: ["app_id", "app_secret", "access_token"], optional: [] },
  },
  adjust: { api_token: { required: ["api_token"], optional: ["app_token"] } },
  ads_management: { api_key: { required: ["base_url", "api_key"], optional: [] } },
  anthropic: { gateway: { required: ["base_url", "auth_token"], optional: ["custom_headers"] } },
  gemini: { api_key: { required: ["api_key"], optional: [] } },
  openai: { api_key: { required: ["api_key"], optional: [] } },
};

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

// Mirrors parseAiPurposeSettings in the API: the first rule broken names its field.
const invalidPurposeField = (items: readonly Schemas["AiPurposeSettingInput"][]): string | null => {
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    const at = (field: string): string => `items.${String(index)}.${field}`;
    if (seen.has(item.purpose)) return at("purpose");
    seen.add(item.purpose);
    if (item.daily_budget_usd != null && !/^\d{1,8}(\.\d{1,4})?$/.test(item.daily_budget_usd)) {
      return at("daily_budget_usd");
    }
    if (item.provider === null) {
      const extra = (["model", "effort", "fallback_provider", "fallback_model"] as const).find(
        (key) => item[key] !== null,
      );
      if (extra !== undefined) return at(extra);
      continue;
    }
    if (item.model === null || !MODEL_ID.test(item.model)) return at("model");
    if ((item.fallback_provider === null) !== (item.fallback_model === null)) {
      return at(item.fallback_provider === null ? "fallback_provider" : "fallback_model");
    }
    if (item.fallback_model !== null && !MODEL_ID.test(item.fallback_model)) return at("fallback_model");
    if (item.fallback_provider === item.provider && item.fallback_model === item.model) return at("fallback_model");
    const anthropic = item.provider === "anthropic" || item.fallback_provider === "anthropic";
    if (item.effort !== null && !anthropic) return at("effort");
  }
  return null;
};

const invalidCredentialField = (body: Schemas["CredentialInput"]): string | null => {
  const shape = SECRET_SHAPES[body.provider]?.[body.kind];
  if (shape === undefined) return "kind";
  if (body.label.trim() === "") return "label";
  for (const name of Object.keys(body.secret)) {
    if (!shape.required.includes(name) && !shape.optional.includes(name)) return `secret.${name}`;
  }
  const missing = shape.required.find((name) => (body.secret[name] ?? "").trim() === "");
  return missing === undefined ? null : `secret.${missing}`;
};

const LLM_KEY_DEFAULTS: Readonly<
  Record<Schemas["LlmProvider"], { model: string; rpm: number; tpm: number; rpd: number }>
> = {
  gemini: { model: "gemini-2.5-flash", rpm: 60, tpm: 1_000_000, rpd: 1500 },
  gemini_gateway: { model: "gemini-2.5-flash", rpm: 60, tpm: 1_000_000, rpd: 1500 },
  openai: { model: "gpt-5.1-mini", rpm: 60, tpm: 150_000, rpd: 10_000 },
  anthropic: { model: "claude-sonnet-5-5", rpm: 50, tpm: 400_000, rpd: 5000 },
};

const LLM_KEY_KIND: Readonly<Record<Schemas["LlmProvider"], string>> = {
  gemini: "api_key",
  gemini_gateway: "api_key",
  openai: "api_key",
  anthropic: "gateway",
};

// Mirrors the API: the first rule broken names its field, secrets as "secret.<key>".
const invalidLlmKeySecret = (provider: Schemas["LlmProvider"], secret: Record<string, string>): string | null => {
  const shape = SECRET_SHAPES[provider]?.[LLM_KEY_KIND[provider]];
  if (shape === undefined) return "provider";
  for (const name of Object.keys(secret)) {
    if (!shape.required.includes(name) && !shape.optional.includes(name)) return `secret.${name}`;
  }
  const missing = shape.required.find((name) => (secret[name] ?? "").trim() === "");
  return missing === undefined ? null : `secret.${missing}`;
};

const last4Of = (secret: Record<string, string>): string => {
  const value = secret["api_key"] ?? secret["auth_token"] ?? "";
  return value.slice(-4);
};

const nextId = (() => {
  let counter = 0;
  return (): string => {
    counter += 1;
    return `9a1c4e70-2b5d-4f38-8e6a-${String(counter).padStart(12, "0")}`;
  };
})();

const controls = async (request: Request): Promise<Response | null> => {
  const wait = Number(request.headers.get("x-mock-delay"));
  if (Number.isFinite(wait) && wait > 0) await delay(Math.min(wait, MAX_DELAY_MS));
  return request.headers.has("x-mock-error") ? fail(500, "MOCK_FORCED_ERROR") : null;
};

export interface SettingsMock {
  handlers: HttpHandler[];
  grantStepUp: () => void;
}

export const createSettingsMock = (now: () => Date = () => new Date()): SettingsMock => {
  let stepUpUntil = 0;
  const credentials = SEED_CREDENTIALS.map((row) => ({ ...row }));
  const llmKeys = SEED_LLM_KEYS.map((row) => ({ ...row }));
  const adAccounts = SEED_AD_ACCOUNTS.map((row) => ({ ...row }));
  const apps: Schemas["App"][] = APPS.map((row) => ({ ...row, ad_accounts: [...row.ad_accounts] }));
  const naming = SEED_NAMING.map((row) => ({ ...row }));
  const formulas = SEED_FORMULAS();
  const fx = seedFxRates(now());
  let unmapped = SEED_UNMAPPED();
  const revenueSettings = new Map<string, Schemas["RevenueSettings"]>();
  let aiSettings = SEED_AI_PURPOSE_SETTINGS();

  const needsStepUp = (): Response | null => (stepUpUntil > Date.now() ? null : fail(401, "STEP_UP_REQUIRED"));

  const handlers: HttpHandler[] = [
    http.post(`${ROOT}/auth/step-up`, async ({ request }) => {
      const body = (await request.json()) as Schemas["StepUpRequest"];
      if (body.password === WRONG_PASSWORD) return fail(401, "INVALID_CREDENTIALS");
      stepUpUntil = Date.now() + STEP_UP_MS;
      return HttpResponse.json({ expires_at: new Date(stepUpUntil).toISOString() });
    }),

    http.get(`${ROOT}/credentials`, async ({ request }) => {
      const forced = await controls(request);
      return forced ?? HttpResponse.json({ items: credentials });
    }),
    http.post(`${ROOT}/credentials`, async ({ request }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["CredentialInput"];
      const invalidField = invalidCredentialField(body);
      if (invalidField !== null) return fail(400, "VALIDATION_FAILED", { field: invalidField });
      if (Object.values(body.secret).some((value) => value.includes(SECRET_REJECTED))) {
        return fail(422, "CREDENTIAL_INVALID", { platform: "meta", platform_error_code: "META_190" });
      }
      const created: Schemas["Credential"] = {
        id: nextId(),
        provider: body.provider,
        kind: body.kind,
        label: body.label,
        status: "active",
        last_error_code: null,
        last_error_at: null,
        rotated_at: null,
        created_at: now().toISOString(),
      };
      credentials.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.put(`${ROOT}/credentials/:id`, async ({ request, params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["CredentialInput"];
      const invalidField = invalidCredentialField(body);
      if (invalidField !== null) return fail(400, "VALIDATION_FAILED", { field: invalidField });
      if (Object.values(body.secret).some((value) => value.includes(SECRET_REJECTED))) {
        return fail(422, "CREDENTIAL_INVALID", { platform: "meta", platform_error_code: "META_190" });
      }
      const index = credentials.findIndex((row) => row.id === params["id"]);
      const current = credentials[index];
      if (current === undefined) return fail(404, "NOT_FOUND");
      const next: Schemas["Credential"] = {
        ...current,
        label: body.label,
        status: "active",
        last_error_code: null,
        last_error_at: null,
        rotated_at: now().toISOString(),
      };
      credentials[index] = next;
      return HttpResponse.json(next);
    }),

    http.patch(`${ROOT}/credentials/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["CredentialUpdate"];
      const index = credentials.findIndex((row) => row.id === params["id"]);
      const current = credentials[index];
      if (current === undefined) return fail(404, "CREDENTIAL_NOT_FOUND");
      const next: Schemas["Credential"] = {
        ...current,
        status: body.status,
        last_error_code: body.status === "active" ? null : current.last_error_code,
        last_error_at: body.status === "active" ? null : current.last_error_at,
      };
      credentials[index] = next;
      return HttpResponse.json(next);
    }),
    http.delete(`${ROOT}/credentials/:id`, ({ params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const index = credentials.findIndex((row) => row.id === params["id"]);
      if (index < 0) return fail(404, "CREDENTIAL_NOT_FOUND");
      credentials.splice(index, 1);
      return new HttpResponse(null, { status: 204 });
    }),

    http.get(`${ROOT}/llm-keys`, async ({ request }) => {
      const forced = await controls(request);
      return forced ?? HttpResponse.json({ items: llmKeys });
    }),
    http.post(`${ROOT}/llm-keys/test-draft`, async ({ request }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["LlmKeyDraftTestInput"];
      if (Object.values(body.secret).some((value) => value.includes(SECRET_REJECTED))) {
        return fail(422, "CREDENTIAL_INVALID");
      }
      return HttpResponse.json({ ok: true });
    }),
    http.post(`${ROOT}/llm-keys`, async ({ request }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["LlmKeyInput"];
      if (body.label.trim() === "") return fail(400, "VALIDATION_FAILED", { field: "label" });
      const invalidField = invalidLlmKeySecret(body.provider, body.secret);
      if (invalidField !== null) return fail(400, "VALIDATION_FAILED", { field: invalidField });
      if (llmKeys.some((row) => row.provider === body.provider && row.label === body.label.trim())) {
        return fail(409, "LLM_KEY_LABEL_TAKEN");
      }
      if (Object.values(body.secret).some((value) => value.includes(SECRET_REJECTED))) {
        return fail(422, "CREDENTIAL_INVALID");
      }
      const defaults = LLM_KEY_DEFAULTS[body.provider];
      const stamp = now().toISOString();
      const created: Schemas["LlmKey"] = {
        id: nextId(),
        provider: body.provider,
        label: body.label.trim(),
        key_last4: last4Of(body.secret),
        model: body.model ?? defaults.model,
        status: "active",
        cooldown_until: null,
        last_error_code: null,
        last_tested_at: stamp,
        rpm_limit: body.rpm_limit ?? defaults.rpm,
        tpm_limit: body.tpm_limit ?? defaults.tpm,
        rpd_limit: body.rpd_limit ?? defaults.rpd,
        used_today: 0,
        created_at: stamp,
        updated_at: stamp,
      };
      llmKeys.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${ROOT}/llm-keys/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["LlmKeyUpdate"];
      const index = llmKeys.findIndex((row) => row.id === params["id"]);
      const current = llmKeys[index];
      if (current === undefined) return fail(404, "LLM_KEY_NOT_FOUND");
      if (body.label !== undefined && body.label.trim() === "")
        return fail(400, "VALIDATION_FAILED", { field: "label" });
      const label = body.label?.trim() ?? current.label;
      if (llmKeys.some((row) => row.id !== current.id && row.provider === current.provider && row.label === label)) {
        return fail(409, "LLM_KEY_LABEL_TAKEN");
      }
      // Turning a key on clears a cooldown or an error, like the API does.
      const revived = body.status === "active" ? { cooldown_until: null, last_error_code: null } : {};
      const next: Schemas["LlmKey"] = {
        ...current,
        label,
        model: body.model ?? current.model,
        rpm_limit: body.rpm_limit ?? current.rpm_limit,
        tpm_limit: body.tpm_limit ?? current.tpm_limit,
        rpd_limit: body.rpd_limit ?? current.rpd_limit,
        status: body.status ?? current.status,
        ...revived,
        updated_at: now().toISOString(),
      };
      llmKeys[index] = next;
      return HttpResponse.json(next);
    }),
    http.put(`${ROOT}/llm-keys/:id/secret`, async ({ request, params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["LlmKeySecretInput"];
      const index = llmKeys.findIndex((row) => row.id === params["id"]);
      const current = llmKeys[index];
      if (current === undefined) return fail(404, "LLM_KEY_NOT_FOUND");
      const invalidField = invalidLlmKeySecret(current.provider, body.secret);
      if (invalidField !== null) return fail(400, "VALIDATION_FAILED", { field: invalidField });
      if (Object.values(body.secret).some((value) => value.includes(SECRET_REJECTED))) {
        return fail(422, "CREDENTIAL_INVALID");
      }
      const next: Schemas["LlmKey"] = {
        ...current,
        key_last4: last4Of(body.secret),
        status: "active",
        cooldown_until: null,
        last_error_code: null,
        last_tested_at: now().toISOString(),
        updated_at: now().toISOString(),
      };
      llmKeys[index] = next;
      return HttpResponse.json(next);
    }),
    http.post(`${ROOT}/llm-keys/:id/test`, ({ params }) => {
      const index = llmKeys.findIndex((row) => row.id === params["id"]);
      const current = llmKeys[index];
      if (current === undefined) return fail(404, "LLM_KEY_NOT_FOUND");
      // A key that already failed with invalid_key keeps failing until its secret is replaced.
      const broken = current.last_error_code === "invalid_key";
      const stamp = now().toISOString();
      const next: Schemas["LlmKey"] = {
        ...current,
        last_tested_at: stamp,
        updated_at: stamp,
        ...(broken
          ? { status: "error" as const, last_error_code: "invalid_key" as const }
          : current.status === "error" || current.status === "cooling"
            ? { status: "active" as const, cooldown_until: null, last_error_code: null }
            : {}),
      };
      llmKeys[index] = next;
      return HttpResponse.json(next);
    }),
    http.delete(`${ROOT}/llm-keys/:id`, ({ params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const index = llmKeys.findIndex((row) => row.id === params["id"]);
      if (index < 0) return fail(404, "LLM_KEY_NOT_FOUND");
      llmKeys.splice(index, 1);
      return new HttpResponse(null, { status: 204 });
    }),

    http.get(`${ROOT}/ad-accounts`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const url = new URL(request.url);
      const platform = url.searchParams.get("platform");
      const tracked = url.searchParams.get("is_tracked");
      const items = adAccounts
        .filter(
          (row) =>
            (platform === null || row.platform === platform) &&
            (tracked === null || String(row.is_tracked) === tracked) &&
            matchesSearch(row, url.searchParams.get("q")),
        )
        .sort(
          (a, b) =>
            Number(b.is_tracked) - Number(a.is_tracked) ||
            STATUS_ORDER.indexOf(a.platform_status) - STATUS_ORDER.indexOf(b.platform_status),
        );
      return HttpResponse.json({ items, next_cursor: null, total: items.length });
    }),
    http.get(`${ROOT}/ad-accounts/summary`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const withStatus = (status: Schemas["AdAccount"]["platform_status"]) =>
        adAccounts.filter((row) => row.platform_status === status).length;
      return HttpResponse.json({
        total: adAccounts.length,
        active: withStatus("active"),
        inactive: withStatus("inactive"),
        unknown: withStatus("unknown"),
        tracked: adAccounts.filter((row) => row.is_tracked).length,
      } satisfies Schemas["AdAccountSummary"]);
    }),
    http.post(`${ROOT}/ad-accounts/tracking`, async ({ request }) => {
      const body = (await request.json()) as Schemas["AdAccountBulkTrack"];
      let updated = 0;
      adAccounts.forEach((row, index) => {
        const inScope =
          (body.platform === undefined || row.platform === body.platform) &&
          (body.current_is_tracked === undefined || row.is_tracked === body.current_is_tracked) &&
          matchesSearch(row, body.q ?? null);
        if (!inScope || row.is_tracked === body.is_tracked) return;
        if (body.is_tracked && row.platform_status === "inactive") return;
        adAccounts[index] = { ...row, is_tracked: body.is_tracked };
        updated += 1;
      });
      return HttpResponse.json({ updated });
    }),
    http.patch(`${ROOT}/ad-accounts/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["AdAccountUpdate"];
      const index = adAccounts.findIndex((row) => row.id === params["id"]);
      const current = adAccounts[index];
      if (current === undefined) return fail(404, "NOT_FOUND");
      const next = { ...current, is_tracked: body.is_tracked };
      adAccounts[index] = next;
      return HttpResponse.json(next);
    }),

    http.get(`${ROOT}/apps`, async ({ request }) => {
      const forced = await controls(request);
      return forced ?? HttpResponse.json({ items: apps, next_cursor: null });
    }),
    http.post(`${ROOT}/apps`, async ({ request }) => {
      const body = (await request.json()) as Schemas["AppInput"];
      const created: Schemas["App"] = {
        id: nextId(),
        store_id: body.store_id,
        os: body.os,
        name: body.name,
        monetization: body.monetization,
        cohort_primary_age: body.cohort_primary_age ?? "d7",
        adjust_app_token: null,
        adjust_token_source: null,
        campaign_count: 0,
        ad_accounts: [],
      };
      apps.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.put(`${ROOT}/apps/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["AppInput"];
      const index = apps.findIndex((row) => row.id === params["id"]);
      const current = apps[index];
      if (current === undefined) return fail(404, "NOT_FOUND");
      const next: Schemas["App"] = {
        ...current,
        store_id: body.store_id,
        os: body.os,
        name: body.name,
        monetization: body.monetization,
        cohort_primary_age: body.cohort_primary_age ?? current.cohort_primary_age,
      };
      apps[index] = next;
      return HttpResponse.json(next);
    }),
    http.get(`${ROOT}/apps/:id/revenue-settings`, async ({ request, params }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const id = String(params["id"]);
      if (!apps.some((row) => row.id === id)) return fail(404, "APP_NOT_FOUND");
      return HttpResponse.json(
        revenueSettings.get(id) ?? {
          app_id: id,
          price_basis: "gross_incl_tax",
          tax_rate: "0",
          refund_rate: "0",
          iap_verified: false,
          fees: [],
        },
      );
    }),
    http.put(`${ROOT}/apps/:id/revenue-settings`, async ({ request, params }) => {
      const id = String(params["id"]);
      if (!apps.some((row) => row.id === id)) return fail(404, "APP_NOT_FOUND");
      const body = (await request.json()) as Schemas["RevenueSettingsInput"];
      const saved: Schemas["RevenueSettings"] = { ...body, app_id: id };
      revenueSettings.set(id, saved);
      return HttpResponse.json(saved);
    }),
    http.get(`${ROOT}/adjust-mappings`, () =>
      HttpResponse.json({
        items: apps.map((app): Schemas["AdjustMapping"] => ({
          app_id: app.id,
          app_name: app.name,
          os: app.os,
          adjust_app_token: app.adjust_app_token,
          adjust_token_source: app.adjust_token_source,
        })),
      }),
    ),
    http.post(`${ROOT}/adjust-mappings/sync`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      // One App of each outcome: matched, left to choose, not found.
      const [first, second, ...rest] = apps.filter((app) => app.adjust_app_token === null);
      const evidence = { same_store_id: false, campaign_count: 22, install_count: 8599 };
      const unmatched = (app: Schemas["App"]) => ({
        app_id: app.id,
        app_name: app.name,
        store_id: app.store_id,
        os: app.os,
        candidates: [] as Schemas["AdjustTokenCandidate"][],
      });
      if (first !== undefined) {
        apps[apps.indexOf(first)] = { ...first, adjust_app_token: "synctoken001", adjust_token_source: "auto" };
      }
      const result: Schemas["AdjustTokenSync"] = {
        matched:
          first === undefined
            ? []
            : [
                {
                  app_id: first.id,
                  app_name: first.name,
                  os: first.os,
                  adjust_app_token: "synctoken001",
                  adjust_app_name: `${first.name} Adjust`,
                  ...evidence,
                },
              ],
        unmatched: [
          ...(second === undefined
            ? []
            : [
                {
                  ...unmatched(second),
                  candidates: [
                    { adjust_app_token: "choice000001", adjust_app_name: "Choice A", ...evidence, campaign_count: 1 },
                    {
                      adjust_app_token: "choice000002",
                      adjust_app_name: "Choice B",
                      same_store_id: true,
                      campaign_count: 0,
                      install_count: 0,
                    },
                  ],
                },
              ]),
          ...rest.map(unmatched),
        ],
      };
      return HttpResponse.json(result);
    }),
    http.put(`${ROOT}/adjust-mappings/:app_id`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["AdjustMappingInput"];
      const index = apps.findIndex((row) => row.id === params["app_id"]);
      const current = apps[index];
      if (current === undefined) return fail(404, "NOT_FOUND");
      apps[index] = { ...current, adjust_app_token: body.adjust_app_token, adjust_token_source: "manual" };
      return HttpResponse.json({
        app_id: current.id,
        app_name: current.name,
        os: current.os,
        adjust_app_token: body.adjust_app_token,
        adjust_token_source: "manual",
      });
    }),
    http.get(`${ROOT}/unmapped-campaigns`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const params = new URL(request.url).searchParams;
      const offset = Number(params.get("cursor") ?? 0);
      const end = offset + Number(params.get("limit") ?? 50);
      return HttpResponse.json({
        items: unmapped.slice(offset, end),
        next_cursor: end < unmapped.length ? String(end) : null,
        total: unmapped.length,
      });
    }),
    http.put(`${ROOT}/campaigns/:id/app`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["CampaignAppAssignment"];
      const campaign = unmapped.find((row) => row.id === params["id"]);
      unmapped = unmapped.filter((row) => row.id !== params["id"]);
      const appIndex = apps.findIndex((row) => row.id === body.app_id);
      const app = apps[appIndex];
      if (campaign !== undefined && app !== undefined) {
        const account = adAccounts.find((row) => row.platform === campaign.platform);
        const listed = app.ad_accounts.find((row) => row.id === account?.id);
        const others = app.ad_accounts.filter((row) => row !== listed);
        apps[appIndex] = {
          ...app,
          campaign_count: app.campaign_count + 1,
          ad_accounts:
            account === undefined
              ? app.ad_accounts
              : [
                  ...others,
                  {
                    id: account.id,
                    platform: account.platform,
                    external_id: account.external_id,
                    name: account.name,
                    is_tracked: account.is_tracked,
                    campaign_count: (listed?.campaign_count ?? 0) + 1,
                  },
                ].sort((a, b) => b.campaign_count - a.campaign_count || a.name.localeCompare(b.name)),
        };
      }
      return HttpResponse.json({
        campaign_id: String(params["id"]),
        app_id: body.app_id,
        app_mapping_source: "manual",
      });
    }),

    http.get(`${ROOT}/naming-conventions`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const accountId = new URL(request.url).searchParams.get("ad_account_id");
      return HttpResponse.json({
        items: naming.filter((row) => accountId === null || row.ad_account_id === accountId),
      });
    }),
    http.post(`${ROOT}/naming-conventions`, async ({ request }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["NamingConventionInput"];
      const version =
        Math.max(0, ...naming.filter((row) => row.ad_account_id === body.ad_account_id).map((row) => row.version)) + 1;
      for (const row of naming) {
        if (row.ad_account_id === body.ad_account_id && row.status === "active") row.status = "retired";
      }
      const created: Schemas["NamingConvention"] = {
        id: nextId(),
        ad_account_id: body.ad_account_id,
        version,
        separator: body.separator,
        fields: body.fields,
        status: "active",
        created_at: now().toISOString(),
      };
      naming.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.post(`${ROOT}/naming-conventions/:id/preview`, async ({ request, params }) => {
      const body = (await request.json()) as Schemas["NamingPreviewRequest"];
      const convention = naming.find((row) => row.id === params["id"]);
      if (convention === undefined) return fail(404, "NOT_FOUND");
      const tokens = body.name.split(convention.separator);
      const attributes: Record<string, string> = {};
      let matched = convention.fields.length > 0;
      for (const field of convention.fields) {
        const token = tokens[field.position];
        if (token === undefined || token === "") matched = false;
        else attributes[field.attribute] = token;
      }
      return HttpResponse.json({ matched, attributes: matched ? attributes : {} });
    }),

    http.get(`${ROOT}/formula-versions`, async ({ request }) => {
      const forced = await controls(request);
      return forced ?? HttpResponse.json({ items: formulas });
    }),
    http.post(`${ROOT}/formula-versions`, async ({ request }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["FormulaVersionInput"];
      if (body.os === null) return fail(400, "VALIDATION_FAILED", { field: "os" });
      const created: Schemas["FormulaVersion"] = {
        id: nextId(),
        app_id: body.app_id,
        os: body.os,
        weights: body.weights,
        thresholds: body.thresholds,
        status: "draft",
        created_by: ADMIN_ID,
        activated_at: null,
      };
      formulas.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.post(`${ROOT}/formula-versions/:id/activate`, ({ params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const target = formulas.find((row) => row.id === params["id"]);
      if (target === undefined) return fail(404, "NOT_FOUND");
      for (const row of formulas) {
        if (row.app_id === target.app_id && row.os === target.os && row.status === "active") row.status = "retired";
      }
      target.status = "active";
      target.activated_at = now().toISOString();
      return HttpResponse.json(target);
    }),

    http.get(`${ROOT}/ai-purpose-settings`, async ({ request }) => {
      const forced = await controls(request);
      return forced ?? HttpResponse.json({ items: aiSettings, models: SEED_LLM_MODELS });
    }),
    http.put(`${ROOT}/ai-purpose-settings`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const body = (await request.json()) as Schemas["AiPurposeSettingsInput"];
      const invalidField = invalidPurposeField(body.items);
      if (invalidField !== null) return fail(400, "VALIDATION_FAILED", { field: invalidField });
      const at = now().toISOString();
      aiSettings = aiSettings.map((current) => {
        const item = body.items.find((candidate) => candidate.purpose === current.purpose);
        if (item === undefined) return current;
        const budget = item.daily_budget_usd === undefined ? current.daily_budget_usd : item.daily_budget_usd;
        return { ...item, daily_budget_usd: budget, updated_at: item.provider === null ? null : at };
      });
      return HttpResponse.json({ items: aiSettings, models: SEED_LLM_MODELS });
    }),

    http.get(`${ROOT}/fx-rates`, async ({ request }) => {
      const forced = await controls(request);
      if (forced) return forced;
      const params = new URL(request.url).searchParams;
      const from = params.get("from") ?? "";
      const to = params.get("to") ?? "9999-12-31";
      const source = params.get("source_currency");
      const items = fx.filter(
        (row) => row.rate_date >= from && row.rate_date <= to && (source === null || row.source_currency === source),
      );
      return HttpResponse.json({ items });
    }),
    http.put(`${ROOT}/fx-rates/:date`, async ({ request, params }) => {
      const denied = needsStepUp();
      if (denied) return denied;
      const body = (await request.json()) as Schemas["FxRateOverride"];
      const date = String(params["date"]);
      const next: Schemas["FxRate"] = {
        rate_date: date,
        source_currency: body.source_currency,
        target_currency: body.target_currency,
        rate: body.rate,
        provider: "manual",
        is_override: true,
        provisional: false,
        fetched_at: now().toISOString(),
      };
      const index = fx.findIndex(
        (row) =>
          row.rate_date === date &&
          row.source_currency === body.source_currency &&
          row.target_currency === body.target_currency,
      );
      if (index === -1) fx.push(next);
      else fx[index] = next;
      return HttpResponse.json(next);
    }),
  ];

  return {
    handlers,
    grantStepUp: () => {
      stepUpUntil = Date.now() + STEP_UP_MS;
    },
  };
};
