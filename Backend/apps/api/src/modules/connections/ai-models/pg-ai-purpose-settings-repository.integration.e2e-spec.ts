import { randomUUID } from "node:crypto";

import { SqlLlmSettingsSource } from "@adintel/llm-gateway";
import { SecretCipher } from "@adintel/platform-clients";
import { Pool } from "pg";

import { PgAiPurposeSettingsRepository } from "./pg-ai-purpose-settings-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../../iam/auth/testing/database-test-lock";

import type { DatabaseTestLock } from "../../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

if (!databaseUrl) console.warn("TEST_DATABASE_URL not set: ai purpose settings integration skipped");

const TAG = "ai007-it-";
const CIPHER = new SecretCipher(Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"));
const NOW = new Date("2026-12-19T03:00:00.000Z");

suite("ai_purpose_settings against real Postgres", () => {
  let pool: Pool;
  let lock: DatabaseTestLock;
  let userId: string;

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM ai_purpose_settings");
    await pool.query("DELETE FROM credentials WHERE meta ->> 'label' LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM roles WHERE code = 'ai007_it_role'");
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 2 });
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    await cleanup();
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name) VALUES ('ai007_it_role', 'AI settings test') RETURNING id",
    );
    const user = await pool.query<{ id: string }>(
      "INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, 'Tester', 'x', $2) RETURNING id",
      [`${TAG}${randomUUID()}@lutech.vn`, role.rows[0]?.id],
    );
    userId = user.rows[0]?.id ?? "";
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup();
    await lock.release();
    await pool.end();
  });

  it("upserts, resets and reads back the routes, then the gateway source sees them with the saved keys", async () => {
    const repository = new PgAiPurposeSettingsRepository(pool);
    await repository.apply(
      [
        {
          purpose: "INSIGHT_DRAFT",
          route: {
            provider: "anthropic",
            model: "claude-sonnet-5-5",
            effort: "low",
            fallback: { provider: "gemini", model: "gemini-2.5-flash" },
          },
        },
        {
          purpose: "CREATIVE_ATTRIBUTES",
          route: { provider: "gemini", model: "gemini-2.5-flash", effort: null, fallback: null },
        },
      ],
      userId,
      NOW,
    );
    await repository.apply(
      [
        {
          purpose: "INSIGHT_DRAFT",
          route: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium", fallback: null },
        },
        { purpose: "CREATIVE_ATTRIBUTES", route: null },
      ],
      userId,
      NOW,
    );

    await expect(repository.list()).resolves.toEqual([
      {
        purpose: "INSIGHT_DRAFT",
        provider: "anthropic",
        model: "claude-opus-5-5",
        effort: "medium",
        fallback: null,
        updatedAt: NOW,
      },
    ]);

    const secret = { base_url: "https://gateway.example.test", auth_token: "tok", custom_headers: "X-Lutech-User: u" };
    await pool.query(
      "INSERT INTO credentials (platform_code, kind, secret_enc, meta) VALUES ('anthropic', 'gateway', $1, $2::jsonb)",
      [CIPHER.encrypt(JSON.stringify(secret)), JSON.stringify({ label: `${TAG}gateway` })],
    );
    const settings = await new SqlLlmSettingsSource(pool, (stored) => CIPHER.decrypt(stored)).load();
    expect(settings.credentials.anthropic).toEqual({
      baseUrl: "https://gateway.example.test",
      authToken: "tok",
      customHeaders: { "X-Lutech-User": "u" },
    });
    expect(settings.purposes).toEqual([
      { purpose: "INSIGHT_DRAFT", provider: "anthropic", model: "claude-opus-5-5", effort: "medium", fallback: null },
    ]);
  });

  it("refuses effort on a route without anthropic at the database too", async () => {
    await expect(
      pool.query(
        "INSERT INTO ai_purpose_settings (purpose, provider, model, effort) " +
          "VALUES ('EVALUATION_EXPLAIN', 'gemini', 'm', 'low')",
      ),
    ).rejects.toThrow(/ai_purpose_settings_effort_needs_anthropic/);
  });
});
