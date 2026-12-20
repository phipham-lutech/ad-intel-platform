import type { LlmProvider } from "@adintel/llm-gateway";

export const LLM_KEY_REPOSITORY = Symbol("LLM_KEY_REPOSITORY");

export type LlmKeyStatus = "active" | "inactive" | "cooling" | "error";

// secret_enc is never part of a record: the only way to read it is findSecret, used by the test action.
export interface LlmKeyRecord {
  readonly id: string;
  readonly provider: LlmProvider;
  readonly label: string;
  readonly keyLast4: string;
  readonly model: string;
  readonly status: LlmKeyStatus;
  readonly cooldownUntil: Date | null;
  readonly lastErrorCode: string | null;
  readonly lastTestedAt: Date | null;
  readonly rpmLimit: number;
  readonly tpmLimit: number;
  readonly rpdLimit: number;
  readonly usedToday: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface LlmKeyCreate {
  readonly provider: LlmProvider;
  readonly label: string;
  readonly secretEnc: string;
  readonly keyLast4: string;
  readonly model: string;
  readonly rpmLimit: number;
  readonly tpmLimit: number;
  readonly rpdLimit: number;
  readonly now: Date;
}

export interface LlmKeyPatch {
  readonly label?: string;
  readonly model?: string;
  readonly status?: "active" | "inactive";
  readonly rpmLimit?: number;
  readonly tpmLimit?: number;
  readonly rpdLimit?: number;
  readonly now: Date;
}

export interface LlmKeySecretWrite {
  readonly secretEnc: string;
  readonly keyLast4: string;
  readonly now: Date;
}

// Outcome of a test call. `status: null` keeps the status (the provider could not answer); a key an admin turned off
// stays off whatever the outcome.
export interface LlmKeyTestOutcome {
  readonly status: "active" | "error" | null;
  readonly errorCode: string | null;
  readonly now: Date;
}

// Start of the quota day per provider: usedToday counts calls since then.
export type DaySince = Readonly<Record<LlmProvider, Date>>;

export class LlmKeyLabelTakenError extends Error {
  constructor() {
    super("llm key label already used for this provider");
    this.name = "LlmKeyLabelTakenError";
  }
}

export interface LlmKeyRepository {
  list(since: DaySince): Promise<LlmKeyRecord[]>;
  find(id: string, since: DaySince): Promise<LlmKeyRecord | null>;
  findSecret(id: string): Promise<{ provider: LlmProvider; secretEnc: string } | null>;
  // Throws LlmKeyLabelTakenError when (provider, label) exists.
  create(write: LlmKeyCreate, since: DaySince): Promise<LlmKeyRecord>;
  update(id: string, patch: LlmKeyPatch, since: DaySince): Promise<LlmKeyRecord | null>;
  replaceSecret(id: string, write: LlmKeySecretWrite, since: DaySince): Promise<LlmKeyRecord | null>;
  recordTest(id: string, outcome: LlmKeyTestOutcome, since: DaySince): Promise<LlmKeyRecord | null>;
  remove(id: string): Promise<boolean>;
}
