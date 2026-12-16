import { describe, expect, it } from "vitest";

import { ApiError } from "../../../app/api";

import { buildSecret, PROVIDER_SPECS, serverFieldError, specFor, validateSecret } from "./credentialSpecs";

describe("credential specs", () => {
  it("covers the five providers of the connection form", () => {
    expect(PROVIDER_SPECS.map((spec) => spec.provider)).toEqual([
      "meta",
      "google",
      "tiktok",
      "adjust",
      "ads_management",
    ]);
  });

  it("sends the provider kinds and secret fields the API accepts", () => {
    expect(PROVIDER_SPECS.map((spec) => [spec.provider, spec.kind, spec.fields.map((field) => field.key)])).toEqual([
      ["meta", "system_user_token", ["access_token", "app_id", "app_secret"]],
      ["google", "service_account", ["service_account_json", "login_customer_id"]],
      ["tiktok", "auth_code", ["app_id", "app_secret", "auth_code"]],
      ["adjust", "api_token", ["api_token"]],
      ["ads_management", "api_key", ["base_url", "api_key"]],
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

  it("trims values, drops empty fields and strips dashes from the MCC", () => {
    expect(
      buildSecret(specFor("google"), { service_account_json: ' {"a":1} ', login_customer_id: "123-456-7890" }),
    ).toEqual({ service_account_json: '{"a":1}', login_customer_id: "1234567890" });
    expect(buildSecret(specFor("adjust"), { api_token: " tok " })).toEqual({ api_token: "tok" });
  });
});
