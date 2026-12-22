import { describe, expect, it } from "vitest";

import { ApiError } from "../../../app/api";

import { buildSecret, kindsFor, PROVIDER_SPECS, serverFieldError, specFor, validateSecret } from "./credentialSpecs";

describe("credential specs", () => {
  it("covers the ad platforms, Adjust, Ads Management and the three LLM providers", () => {
    expect(PROVIDER_SPECS.map((spec) => spec.provider)).toEqual([
      "meta",
      "google",
      "tiktok",
      "adjust",
      "ads_management",
      "anthropic",
      "gemini",
      "gemini_gateway",
      "openai",
    ]);
  });

  it("sends the provider kinds and secret fields the API accepts", () => {
    expect(PROVIDER_SPECS.map((spec) => [spec.provider, spec.kind, spec.fields.map((field) => field.key)])).toEqual([
      ["meta", "system_user_token", ["access_token", "app_id", "app_secret"]],
      ["google", "service_account", ["service_account_json", "login_customer_id"]],
      ["tiktok", "auth_code", ["app_id", "app_secret", "auth_code"]],
      ["adjust", "api_token", ["api_token"]],
      ["ads_management", "api_key", ["base_url", "api_key"]],
      ["anthropic", "gateway", ["base_url", "auth_token", "custom_headers"]],
      ["gemini", "api_key", ["api_key"]],
      ["gemini_gateway", "api_key", ["base_url", "api_key"]],
      ["openai", "api_key", ["api_key"]],
    ]);
  });

  it("requires the Meta token, app ID and app secret", () => {
    expect(validateSecret(specFor("meta"), { access_token: "EAAB" })).toEqual({
      app_id: "required",
      app_secret: "required",
    });
  });

  it("requires Google service account JSON to be an object and the MCC to be 10 digits", () => {
    const spec = specFor("google");
    expect(validateSecret(spec, { service_account_json: "not json", login_customer_id: "1234567890" })).toEqual({
      service_account_json: "invalidJson",
    });
    expect(validateSecret(spec, { service_account_json: "[1]", login_customer_id: "1234567890" })).toEqual({
      service_account_json: "invalidJson",
    });
    expect(validateSecret(spec, { service_account_json: "{}", login_customer_id: "12" })).toEqual({
      login_customer_id: "invalidCustomerId",
    });
    expect(validateSecret(spec, { service_account_json: "{}" })).toEqual({ login_customer_id: "required" });
    expect(
      validateSecret(spec, { service_account_json: '{"client_email":"a@b"}', login_customer_id: "1234567890" }),
    ).toEqual({});
  });

  it("maps a server validation error to the field it names", () => {
    const rejected = (field: unknown): ApiError => new ApiError("VALIDATION_FAILED", { field }, 400);
    expect(serverFieldError(rejected("secret.app_id"))).toBe("app_id");
    expect(serverFieldError(rejected("label"))).toBe("label");
    expect(serverFieldError(rejected("kind"))).toBeNull();
    expect(serverFieldError(rejected(undefined))).toBeNull();
    expect(serverFieldError(new ApiError("CREDENTIAL_INVALID", { field: "secret.app_id" }, 422))).toBeNull();
    expect(serverFieldError(new Error("x"))).toBeNull();
  });

  it("requires an http(s) URL for Ads Management", () => {
    const spec = specFor("ads_management");
    expect(validateSecret(spec, { base_url: "ftp://x", api_key: "k" })).toEqual({ base_url: "invalidUrl" });
    expect(validateSecret(spec, { base_url: "https://ads.example.com", api_key: "k" })).toEqual({});
  });

  it("takes a gateway URL over https, or plain http only on localhost", () => {
    const spec = specFor("anthropic");
    const check = (base_url: string) => validateSecret(spec, { base_url, auth_token: "t" });
    expect(check("https://gateway.example.com")).toEqual({});
    expect(check("http://localhost:4000")).toEqual({});
    expect(check("http://gateway.example.com")).toEqual({ base_url: "invalidGatewayUrl" });
    expect(check("https://gateway.example.com/?k=1")).toEqual({ base_url: "invalidGatewayUrl" });
    expect(validateSecret(spec, {})).toEqual({ base_url: "required", auth_token: "required" });
  });

  it("accepts custom headers as Name: Value lines and refuses reserved or malformed ones", () => {
    const spec = specFor("anthropic");
    const check = (custom_headers: string) =>
      validateSecret(spec, { base_url: "https://g.example.com", auth_token: "t", custom_headers });
    expect(check("X-Lutech-User: someone\n\nX-Team: growth")).toEqual({});
    expect(check("X-Lutech-User someone")).toEqual({ custom_headers: "invalidHeaders" });
    expect(check("Authorization: Bearer x")).toEqual({ custom_headers: "invalidHeaders" });
    expect(check("X-Empty:")).toEqual({ custom_headers: "invalidHeaders" });
  });

  it("trims values, drops empty fields and strips dashes from the MCC", () => {
    expect(
      buildSecret(specFor("google"), { service_account_json: ' {"a":1} ', login_customer_id: "123-456-7890" }),
    ).toEqual({ service_account_json: '{"a":1}', login_customer_id: "1234567890" });
    expect(buildSecret(specFor("adjust"), { api_token: " tok " })).toEqual({ api_token: "tok" });
  });

  it("offers a pasted access token next to the auth code for TikTok only", () => {
    expect(kindsFor("tiktok")).toEqual(["auth_code", "access_token"]);
    expect(kindsFor("meta")).toEqual(["system_user_token"]);
    expect(specFor("tiktok").kind).toBe("auth_code");
    const spec = specFor("tiktok", "access_token");
    expect(spec.fields.map((field) => field.key)).toEqual(["app_id", "app_secret", "access_token"]);
    expect(specFor("meta", "access_token").kind).toBe("system_user_token");
    expect(buildSecret(spec, { app_id: "1", app_secret: "s", access_token: " tok " })).toEqual({
      app_id: "1",
      app_secret: "s",
      access_token: "tok",
    });
  });
});
