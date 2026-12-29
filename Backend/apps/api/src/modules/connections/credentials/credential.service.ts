import { Inject, Injectable } from "@nestjs/common";

import { CREDENTIAL_REPOSITORY } from "./credential.repository";
import { PLATFORM_CONNECTORS } from "./platform-connector";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";
import { CredentialRejectedError, PlatformUnavailableError, connectionErrors } from "../connections.errors";
import { credentialUpdateSchema, parseCredentialDraft, parseId } from "../connections.schemas";
import { CONNECTIONS_CLOCK, SECRET_CIPHER } from "../connections.tokens";

import type { CredentialRecord, CredentialRepository, CredentialWrite } from "./credential.repository";
import type { PlatformConnectors } from "./platform-connector";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { CredentialDraft } from "../connections.schemas";
import type { Clock, OptionalCipher } from "../connections.tokens";

const PERMISSION = "connections.manage";

export interface CredentialView {
  id: string;
  provider: string;
  kind: string;
  label: string;
  status: string;
  last_error_code: string | null;
  last_error_at: string | null;
  rotated_at: string | null;
  created_at: string;
}

// The only place a credential becomes API output. secret_enc and meta are never read into a record, so none can leak.
export function toCredentialView(record: CredentialRecord): CredentialView {
  return {
    id: record.id,
    provider: record.provider,
    kind: record.kind,
    label: record.label,
    status: record.status,
    last_error_code: record.lastErrorCode,
    last_error_at: record.lastErrorAt === null ? null : record.lastErrorAt.toISOString(),
    rotated_at: record.rotatedAt === null ? null : record.rotatedAt.toISOString(),
    created_at: record.createdAt.toISOString(),
  };
}

@Injectable()
export class CredentialService {
  constructor(
    @Inject(CREDENTIAL_REPOSITORY) private readonly credentials: CredentialRepository,
    @Inject(PLATFORM_CONNECTORS) private readonly connectors: PlatformConnectors,
    @Inject(SECRET_CIPHER) private readonly cipher: OptionalCipher,
    @Inject(CONNECTIONS_CLOCK) private readonly now: Clock,
  ) {}

  async list(): Promise<{ items: CredentialView[] }> {
    return { items: (await this.credentials.list()).map(toCredentialView) };
  }

  async create(body: unknown): Promise<CredentialView> {
    const draft = parseCredentialDraft(body);
    const write = await this.prepare(draft);
    return toCredentialView(await this.credentials.create(write));
  }

  async replace(id: string, body: unknown): Promise<CredentialView> {
    const credentialId = parseId(id, "id");
    const draft = parseCredentialDraft(body);
    const existing = await this.credentials.find(credentialId);
    if (existing === null) throw connectionErrors.credentialNotFound();
    if (existing.provider !== draft.provider) throw authErrors.validation("provider");
    const write = await this.prepare(draft);
    const replaced = await this.credentials.replace(credentialId, write);
    if (replaced === null) throw connectionErrors.credentialNotFound();
    return toCredentialView(replaced);
  }

  // Off keeps the secret and the Ad Accounts; the workers skip both until it is on again. Turning it on forgets the
  // last error, so the stored secret must at least decrypt. It does not call the platform: a secret the platform
  // refuses is marked as an error by the next pull.
  async update(id: string, body: unknown, audit: AuditRecorder): Promise<CredentialView> {
    const credentialId = parseId(id, "id");
    const { status } = parseBody(credentialUpdateSchema, body);
    const before = await this.credentials.find(credentialId);
    if (before !== null && status === "active") await this.assertReadable(before);
    const after = before === null ? null : await this.credentials.setStatus(credentialId, status);
    if (before === null || after === null) throw connectionErrors.credentialNotFound();
    const view = toCredentialView(after);
    audit({ permission: PERMISSION, entityId: credentialId, before: toCredentialView(before), after: view });
    return view;
  }

  async remove(id: string, audit: AuditRecorder): Promise<void> {
    const credentialId = parseId(id, "id");
    const before = await this.credentials.find(credentialId);
    if (before === null || !(await this.credentials.remove(credentialId))) throw connectionErrors.credentialNotFound();
    audit({ permission: PERMISSION, entityId: credentialId, before: toCredentialView(before), after: null });
  }

  private async assertReadable({ id, provider }: CredentialRecord): Promise<void> {
    if (this.cipher === null) throw connectionErrors.credentialStoreUnavailable();
    const secretEnc = await this.credentials.secretOf(id);
    if (secretEnc === null) throw connectionErrors.credentialNotFound();
    try {
      this.cipher.decrypt(secretEnc);
    } catch {
      throw connectionErrors.credentialInvalid(provider, "SECRET_UNREADABLE");
    }
  }

  // Validates against the platform first; nothing is encrypted or stored unless the platform accepted the credential.
  private async prepare(draft: CredentialDraft): Promise<CredentialWrite> {
    if (this.cipher === null) throw connectionErrors.credentialStoreUnavailable();
    try {
      const connection = await this.connectors[draft.provider].validate(draft);
      return {
        provider: draft.provider,
        kind: draft.kind,
        label: draft.label,
        secretEnc: this.cipher.encrypt(JSON.stringify(connection.storedSecret)),
        meta: connection.meta,
        accounts: connection.accounts,
        now: this.now(),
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
}
