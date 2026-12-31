import { LLM_MODEL_CATALOG, LLM_PROVIDERS, QUOTA_DAY_ZONE, startOfDayInZone } from "@adintel/llm-gateway";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { LLM_KEY_REPOSITORY, LlmKeyLabelTakenError } from "./llm-key.repository";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";
import { CredentialRejectedError, PlatformUnavailableError, connectionErrors } from "../connections.errors";
import { parseCredentialDraft, parseId } from "../connections.schemas";
import { CONNECTIONS_CLOCK, SECRET_CIPHER } from "../connections.tokens";
import { PLATFORM_CONNECTORS } from "../credentials/platform-connector";

import type { DaySince, LlmKeyRecord, LlmKeyRepository } from "./llm-key.repository";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { CredentialDraft } from "../connections.schemas";
import type { Clock, OptionalCipher } from "../connections.tokens";
import type { PlatformConnectors } from "../credentials/platform-connector";
import type { LlmProvider } from "@adintel/llm-gateway";

const PERMISSION = "connections.manage";
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const LIMIT_MAX = 10_000_000;

// The shape of the secret each provider needs; it matches the credential kinds the connectors already validate.
const SECRET_KIND: Readonly<Record<LlmProvider, string>> = {
  gemini: "api_key",
  gemini_gateway: "api_key",
  openai: "api_key",
  anthropic: "gateway",
};

// Starting limits for a new key. They only stop calls early on our side; a 429 from the provider is what counts.
const DEFAULT_LIMITS: Readonly<Record<LlmProvider, { rpm: number; tpm: number; rpd: number }>> = {
  gemini: { rpm: 60, tpm: 1_000_000, rpd: 1500 },
  gemini_gateway: { rpm: 60, tpm: 1_000_000, rpd: 1500 },
  openai: { rpm: 60, tpm: 150_000, rpd: 10_000 },
  anthropic: { rpm: 50, tpm: 400_000, rpd: 5000 },
};

export interface LlmKeyView {
  id: string;
  provider: LlmProvider;
  label: string;
  key_last4: string;
  model: string;
  status: LlmKeyRecord["status"];
  cooldown_until: string | null;
  last_error_code: string | null;
  last_tested_at: string | null;
  rpm_limit: number;
  tpm_limit: number;
  rpd_limit: number;
  used_today: number;
  created_at: string;
  updated_at: string;
}

// The only place a key becomes API output: no secret, no ciphertext.
export function toLlmKeyView(record: LlmKeyRecord): LlmKeyView {
  return {
    id: record.id,
    provider: record.provider,
    label: record.label,
    key_last4: record.keyLast4,
    model: record.model,
    status: record.status,
    cooldown_until: record.cooldownUntil === null ? null : record.cooldownUntil.toISOString(),
    last_error_code: record.lastErrorCode,
    last_tested_at: record.lastTestedAt === null ? null : record.lastTestedAt.toISOString(),
    rpm_limit: record.rpmLimit,
    tpm_limit: record.tpmLimit,
    rpd_limit: record.rpdLimit,
    used_today: record.usedToday,
    created_at: record.createdAt.toISOString(),
    updated_at: record.updatedAt.toISOString(),
  };
}

const label = z.string().trim().min(1).max(100);
const model = z.string().trim().regex(MODEL_ID);
const limit = z.number().int().min(1).max(LIMIT_MAX);
const secret = z.record(z.string().min(1).max(64), z.string().max(16_384));

const createSchema = z
  .object({
    provider: z.enum(LLM_PROVIDERS),
    label,
    model: model.optional(),
    secret,
    rpm_limit: limit.optional(),
    tpm_limit: limit.optional(),
    rpd_limit: limit.optional(),
  })
  .strict();

const updateSchema = z
  .object({
    label: label.optional(),
    model: model.optional(),
    status: z.enum(["active", "inactive"]).optional(),
    rpm_limit: limit.optional(),
    tpm_limit: limit.optional(),
    rpd_limit: limit.optional(),
  })
  .strict();

const secretSchema = z.object({ secret }).strict();
const draftSchema = z.object({ provider: z.enum(LLM_PROVIDERS), secret }).strict();

function defaultModel(provider: LlmProvider): string {
  const entry = LLM_MODEL_CATALOG.find((candidate) => candidate.provider === provider);
  if (entry === undefined) throw new Error(`no model in the catalog for ${provider}`);
  return entry.model;
}

function lastFour(stored: Readonly<Record<string, string>>): string {
  const value = stored.api_key ?? stored.auth_token ?? "";
  return value.slice(-4);
}

// One shared pool: every admin with connections.manage sees and changes the same keys.
@Injectable()
export class LlmKeyService {
  constructor(
    @Inject(LLM_KEY_REPOSITORY) private readonly keys: LlmKeyRepository,
    @Inject(PLATFORM_CONNECTORS) private readonly connectors: PlatformConnectors,
    @Inject(SECRET_CIPHER) private readonly cipher: OptionalCipher,
    @Inject(CONNECTIONS_CLOCK) private readonly now: Clock,
  ) {}

  async list(): Promise<{ items: LlmKeyView[] }> {
    return { items: (await this.keys.list(this.since())).map(toLlmKeyView) };
  }

  async create(body: unknown, audit: AuditRecorder): Promise<LlmKeyView> {
    const input = parseBody(createSchema, body);
    const draft = this.draftOf(input.provider, input.label, input.secret);
    const prepared = await this.validate(draft);
    const defaults = DEFAULT_LIMITS[input.provider];
    try {
      const created = await this.keys.create(
        {
          provider: input.provider,
          label: input.label,
          secretEnc: prepared.secretEnc,
          keyLast4: prepared.keyLast4,
          model: input.model ?? defaultModel(input.provider),
          rpmLimit: input.rpm_limit ?? defaults.rpm,
          tpmLimit: input.tpm_limit ?? defaults.tpm,
          rpdLimit: input.rpd_limit ?? defaults.rpd,
          now: this.now(),
        },
        this.since(),
      );
      const view = toLlmKeyView(created);
      audit({ permission: PERMISSION, entityId: view.id, before: null, after: view });
      return view;
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  async update(id: string, body: unknown, audit: AuditRecorder): Promise<LlmKeyView> {
    const keyId = parseId(id, "id");
    const input = parseBody(updateSchema, body);
    if (Object.keys(input).length === 0) throw authErrors.validation("body");
    const before = await this.require(keyId);
    try {
      const updated = await this.keys.update(
        keyId,
        {
          ...(input.label === undefined ? {} : { label: input.label }),
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.status === undefined ? {} : { status: input.status }),
          ...(input.rpm_limit === undefined ? {} : { rpmLimit: input.rpm_limit }),
          ...(input.tpm_limit === undefined ? {} : { tpmLimit: input.tpm_limit }),
          ...(input.rpd_limit === undefined ? {} : { rpdLimit: input.rpd_limit }),
          now: this.now(),
        },
        this.since(),
      );
      if (updated === null) throw connectionErrors.llmKeyNotFound();
      const view = toLlmKeyView(updated);
      audit({ permission: PERMISSION, entityId: keyId, before: toLlmKeyView(before), after: view });
      return view;
    } catch (error) {
      throw this.mapWriteError(error);
    }
  }

  // Replaces the secret after the provider accepted the new one. The key is active again and its error is cleared.
  async replaceSecret(id: string, body: unknown, audit: AuditRecorder): Promise<LlmKeyView> {
    const keyId = parseId(id, "id");
    const input = parseBody(secretSchema, body);
    const before = await this.require(keyId);
    const draft = this.draftOf(before.provider, before.label, input.secret);
    const prepared = await this.validate(draft);
    const replaced = await this.keys.replaceSecret(
      keyId,
      { secretEnc: prepared.secretEnc, keyLast4: prepared.keyLast4, now: this.now() },
      this.since(),
    );
    if (replaced === null) throw connectionErrors.llmKeyNotFound();
    const view = toLlmKeyView(replaced);
    audit({ permission: PERMISSION, entityId: keyId, before: toLlmKeyView(before), after: view });
    return view;
  }

  // Calls the provider with the stored secret and records the result on the key. A provider that cannot answer says
  // nothing about the key, so its status stays, and so does the reason of a key in error. The answer always carries the
  // result of this test.
  async test(id: string): Promise<LlmKeyView> {
    const keyId = parseId(id, "id");
    if (this.cipher === null) throw connectionErrors.credentialStoreUnavailable();
    const stored = await this.keys.findSecret(keyId);
    if (stored === null) throw connectionErrors.llmKeyNotFound();
    const now = this.now();
    let outcome: { status: "active" | "error" | null; errorCode: string | null };
    const draft = this.storedDraft(stored.provider, stored.secretEnc);
    if (draft === null) {
      outcome = { status: "error", errorCode: "decrypt_failed" };
    } else {
      try {
        await this.connectors[stored.provider].validate(draft);
        outcome = { status: "active", errorCode: null };
      } catch (error) {
        if (error instanceof CredentialRejectedError) outcome = { status: "error", errorCode: "invalid_key" };
        else if (error instanceof PlatformUnavailableError) outcome = { status: null, errorCode: "transient" };
        else throw error;
      }
    }
    const tested = await this.keys.recordTest(keyId, { ...outcome, now }, this.since());
    if (tested === null) throw connectionErrors.llmKeyNotFound();
    return toLlmKeyView({ ...tested, lastErrorCode: outcome.errorCode });
  }

  // Tries a secret that is not saved yet (the add form). Nothing is stored; a refused key answers 422.
  async testDraft(body: unknown): Promise<{ ok: true }> {
    const input = parseBody(draftSchema, body);
    await this.validate(this.draftOf(input.provider, "draft", input.secret));
    return { ok: true };
  }

  async remove(id: string, audit: AuditRecorder): Promise<void> {
    const keyId = parseId(id, "id");
    const before = await this.require(keyId);
    if (!(await this.keys.remove(keyId))) throw connectionErrors.llmKeyNotFound();
    audit({ permission: PERMISSION, entityId: keyId, before: toLlmKeyView(before), after: null });
  }

  private async require(id: string): Promise<LlmKeyRecord> {
    const record = await this.keys.find(id, this.since());
    if (record === null) throw connectionErrors.llmKeyNotFound();
    return record;
  }

  private since(): DaySince {
    const now = this.now();
    return {
      gemini: startOfDayInZone(now, QUOTA_DAY_ZONE.gemini),
      gemini_gateway: startOfDayInZone(now, QUOTA_DAY_ZONE.gemini_gateway),
      openai: startOfDayInZone(now, QUOTA_DAY_ZONE.openai),
      anthropic: startOfDayInZone(now, QUOTA_DAY_ZONE.anthropic),
    };
  }

  private draftOf(provider: LlmProvider, name: string, fields: Readonly<Record<string, string>>): CredentialDraft {
    return parseCredentialDraft({ provider, kind: SECRET_KIND[provider], label: name, secret: fields });
  }

  // null when the stored secret cannot be decrypted or is not the expected shape.
  private storedDraft(provider: LlmProvider, secretEnc: string): CredentialDraft | null {
    if (this.cipher === null) return null;
    try {
      const fields = JSON.parse(this.cipher.decrypt(secretEnc)) as Record<string, string>;
      return this.draftOf(provider, "stored", fields);
    } catch {
      return null;
    }
  }

  // Validates with the provider first; nothing is encrypted or stored unless the provider accepted the secret.
  private async validate(draft: CredentialDraft): Promise<{ secretEnc: string; keyLast4: string }> {
    if (this.cipher === null) throw connectionErrors.credentialStoreUnavailable();
    try {
      const connection = await this.connectors[draft.provider].validate(draft);
      return {
        secretEnc: this.cipher.encrypt(JSON.stringify(connection.storedSecret)),
        keyLast4: lastFour(connection.storedSecret),
      };
    } catch (error) {
      if (error instanceof CredentialRejectedError) {
        throw connectionErrors.credentialInvalid(error.provider, error.platformErrorCode);
      }
      if (error instanceof PlatformUnavailableError)
        throw connectionErrors.platformUnavailable(error.provider, error.platformErrorCode);
      throw error;
    }
  }

  private mapWriteError(error: unknown): unknown {
    return error instanceof LlmKeyLabelTakenError ? connectionErrors.llmKeyLabelTaken() : error;
  }
}
