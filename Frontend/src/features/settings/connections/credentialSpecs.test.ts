import { describe, expect, it } from "vitest";

import { buildSecret, PROVIDER_SPECS, specFor, validateSecret } from "./credentialSpecs";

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

  it("requires both Meta secrets", () => {
    expect(validateSecret(specFor("meta"), { access_token: "EAAB" })).toEqual({ app_secret: "required" });
  });

  it("requires Google service account JSON to be an object and the MCC to be 10 digits when given", () => {
    const spec = specFor("google");
    expect(validateSecret(spec, { service_account_json: "not json" })).toEqual({ service_account_json: "invalidJson" });
    expect(validateSecret(spec, { service_account_json: "[1]" })).toEqual({ service_account_json: "invalidJson" });
    expect(validateSecret(spec, { service_account_json: "{}", login_customer_id: "12" })).toEqual({
      login_customer_id: "invalidCustomerId",
    });
    expect(validateSecret(spec, { service_account_json: '{"client_email":"a@b"}' })).toEqual({});
  });

  it("requires an http(s) URL for Ads Management", () => {
    const spec = specFor("ads_management");
    expect(validateSecret(spec, { base_url: "ftp://x", api_key: "k" })).toEqual({ base_url: "invalidUrl" });
    expect(validateSecret(spec, { base_url: "https://ads.example.com", api_key: "k" })).toEqual({});
  });

  it("trims values, drops empty optional fields and strips dashes from the MCC", () => {
    expect(
      buildSecret(specFor("google"), { service_account_json: ' {"a":1} ', login_customer_id: "123-456-7890" }),
    ).toEqual({ service_account_json: '{"a":1}', login_customer_id: "1234567890" });
    expect(buildSecret(specFor("google"), { service_account_json: "{}", login_customer_id: " " })).toEqual({
      service_account_json: "{}",
    });
  });
});
