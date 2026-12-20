import { AnthropicConnector, ApiKeyLlmConnector, PROBE_MODEL } from "./llm.connector";
import { AuthError } from "../../../iam/auth/auth.errors";
import { CredentialRejectedError, PlatformUnavailableError } from "../../connections.errors";

import type { CredentialDraft } from "../../connections.schemas";
import type { FetchLike } from "@adintel/platform-clients";

const TOKEN = "gateway-token-0123456789";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function scripted(statuses: number[] | Error): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const queue = Array.isArray(statuses) ? [...statuses] : [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if (statuses instanceof Error) return Promise.reject(statuses);
    return Promise.resolve(new Response(JSON.stringify({ echoed: TOKEN }), { status: queue.shift() ?? 200 }));
  };
  return { fetch: fetchImpl, calls };
}

function gatewayDraft(secret: Record<string, string> = {}): CredentialDraft {
  return {
    provider: "anthropic",
    kind: "gateway",
    label: "Lutech gateway",
    secret: {
      base_url: "https://gateway.example.test/",
      auth_token: TOKEN,
      custom_headers: "X-Lutech-User: phuphi",
      ...secret,
    },
  };
}

describe("AnthropicConnector", () => {
  it("lists models with the Bearer token, custom headers and version, and stores the normalized secret", async () => {
    const fake = scripted([200]);
    const connection = await new AnthropicConnector(fake.fetch).validate(gatewayDraft());

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ url: "https://gateway.example.test/v1/models?limit=1", method: "GET" });
    expect(fake.calls[0]?.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      "X-Lutech-User": "phuphi",
      "anthropic-version": "2026-10-21",
    });
    expect(connection).toEqual({
      storedSecret: {
        base_url: "https://gateway.example.test",
        auth_token: TOKEN,
        custom_headers: "X-Lutech-User: phuphi",
      },
      meta: { base_url: "https://gateway.example.test" },
      accounts: [],
    });
  });

  it.each([404, 405])("falls back to a 1-token Messages call when /v1/models answers %d", async (status) => {
    const fake = scripted([status, 200]);
    await new AnthropicConnector(fake.fetch).validate(gatewayDraft());

    expect(fake.calls[1]).toMatchObject({ url: "https://gateway.example.test/v1/messages", method: "POST" });
    expect(fake.calls[1]?.body).toEqual({
      model: PROBE_MODEL,
      max_tokens: 1,
      messages: [{ role: "user", content: "ping" }],
    });
    expect(fake.calls[1]?.body).not.toHaveProperty("temperature");
  });

  it("rejects on 401 with the status as the only detail", async () => {
    const error = await new AnthropicConnector(scripted([401]).fetch)
      .validate(gatewayDraft())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CredentialRejectedError);
    expect(error).toMatchObject({ provider: "anthropic", platformErrorCode: "HTTP_401" });
    expect(String(error)).not.toContain(TOKEN);
  });

  it("rejects on 403 from the fallback probe", async () => {
    await expect(new AnthropicConnector(scripted([404, 403]).fetch).validate(gatewayDraft())).rejects.toBeInstanceOf(
      CredentialRejectedError,
    );
  });

  it("answers unavailable on 5xx and network errors without the token", async () => {
    await expect(new AnthropicConnector(scripted([502]).fetch).validate(gatewayDraft())).rejects.toBeInstanceOf(
      PlatformUnavailableError,
    );
    const offline = await new AnthropicConnector(scripted(new Error(`refused ${TOKEN}`)).fetch)
      .validate(gatewayDraft())
      .catch((caught: unknown) => caught);
    expect(offline).toBeInstanceOf(PlatformUnavailableError);
    expect(String(offline)).not.toContain(TOKEN);
  });

  it.each([
    ["plain http to a remote host", { base_url: "http://gateway.example.test" }, "secret.base_url"],
    ["a query string", { base_url: "https://gateway.example.test/?k=1" }, "secret.base_url"],
    ["a malformed header line", { custom_headers: "X-Lutech-User phuphi" }, "secret.custom_headers"],
    ["an Authorization header", { custom_headers: "Authorization: Bearer x" }, "secret.custom_headers"],
  ])("refuses %s before calling anything", async (_name, secret, field) => {
    const fake = scripted([200]);
    const error = await new AnthropicConnector(fake.fetch)
      .validate(gatewayDraft(secret))
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).getResponse()).toMatchObject({ params: { field } });
    expect(fake.calls).toHaveLength(0);
  });

  it("accepts plain http for a gateway on localhost and omits empty custom headers", async () => {
    const connection = await new AnthropicConnector(scripted([200]).fetch).validate(
      gatewayDraft({ base_url: "http://localhost:4000", custom_headers: "  " }),
    );
    expect(connection.storedSecret).toEqual({ base_url: "http://localhost:4000", auth_token: TOKEN });
  });
});

describe("ApiKeyLlmConnector", () => {
  const draft = (provider: "gemini" | "openai"): CredentialDraft => ({
    provider,
    kind: "api_key",
    label: provider,
    secret: { api_key: " key-0123456789 " },
  });

  it("checks a Gemini key with the key in a header, not in the URL", async () => {
    const fake = scripted([200]);
    const connection = await new ApiKeyLlmConnector("gemini", fake.fetch).validate(draft("gemini"));
    expect(fake.calls[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1");
    expect(fake.calls[0]?.headers["x-goog-api-key"]).toBe("key-0123456789");
    expect(connection.storedSecret).toEqual({ api_key: "key-0123456789" });
  });

  it("treats Gemini 400 (API_KEY_INVALID) as a rejected key", async () => {
    await expect(
      new ApiKeyLlmConnector("gemini", scripted([400]).fetch).validate(draft("gemini")),
    ).rejects.toMatchObject({ provider: "gemini", platformErrorCode: "HTTP_400" });
  });

  it("checks a gateway Gemini key at the base_url in its secret, with the key in a header", async () => {
    const fake = scripted([200]);
    const gateway = "https://gemini-gw.example.test/v1beta/";
    const draftGw: CredentialDraft = {
      provider: "gemini_gateway",
      kind: "api_key",
      label: "gateway",
      secret: { base_url: gateway, api_key: " key-0123456789 " },
    };
    const connection = await new ApiKeyLlmConnector("gemini_gateway", fake.fetch).validate(draftGw);
    expect(fake.calls[0]?.url).toBe("https://gemini-gw.example.test/v1beta/models?pageSize=1");
    expect(fake.calls[0]?.headers["x-goog-api-key"]).toBe("key-0123456789");
    expect(connection.storedSecret).toEqual({
      base_url: "https://gemini-gw.example.test/v1beta",
      api_key: "key-0123456789",
    });
  });

  it("treats a 400 from the gateway as a rejected gateway key, not as a Google key", async () => {
    const draftGw: CredentialDraft = {
      provider: "gemini_gateway",
      kind: "api_key",
      label: "gateway",
      secret: { base_url: "https://gemini-gw.example.test/v1beta", api_key: "key-0123456789" },
    };
    await expect(
      new ApiKeyLlmConnector("gemini_gateway", scripted([400]).fetch).validate(draftGw),
    ).rejects.toMatchObject({ provider: "gemini_gateway", platformErrorCode: "HTTP_400" });
  });

  it("checks an OpenAI key with Bearer and rejects on 401", async () => {
    const fake = scripted([401]);
    await expect(new ApiKeyLlmConnector("openai", fake.fetch).validate(draft("openai"))).rejects.toBeInstanceOf(
      CredentialRejectedError,
    );
    expect(fake.calls[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(fake.calls[0]?.headers.Authorization).toBe("Bearer key-0123456789");
  });
});
