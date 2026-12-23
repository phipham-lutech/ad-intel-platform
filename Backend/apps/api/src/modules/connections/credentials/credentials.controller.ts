import { Body, Controller, HttpStatus, Param } from "@nestjs/common";

import { CredentialService } from "./credential.service";
import {
  Credential,
  CredentialInput,
  CredentialList,
  CredentialUpdate,
} from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { RequireStepUp } from "../../iam/step-up/require-step-up";

import type { CredentialView } from "./credential.service";
import type { AuditRecorder } from "../../iam/audit/audit.context";

@ContractTag("catalog")
@Controller()
export class CredentialsController {
  constructor(private readonly credentials: CredentialService) {}

  @RequirePermission("connections.view")
  @Endpoint.get("credentials", { operationId: "listCredentials", summary: "Credentials", response: CredentialList })
  list(): Promise<{ items: CredentialView[] }> {
    return this.credentials.list();
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.post("credentials", {
    operationId: "createCredential",
    summary: "Validate with the platform, encrypt and store (step-up)",
    response: Credential,
  })
  create(@Body() body: CredentialInput): Promise<CredentialView> {
    return this.credentials.create(body);
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.put("credentials/:id", {
    operationId: "replaceCredential",
    summary: "Replace a credential secret (step-up)",
    response: Credential,
    params: { id: { format: "uuid" } },
  })
  replace(@Param("id") id: string, @Body() body: CredentialInput): Promise<CredentialView> {
    return this.credentials.replace(id, body);
  }

  @RequirePermission("connections.manage")
  @Endpoint.patch("credentials/:id", {
    operationId: "updateCredential",
    summary: "Turn a credential off or on again; its secret and Ad Accounts stay",
    response: Credential,
    params: { id: { format: "uuid" } },
  })
  update(
    @Param("id") id: string,
    @Body() body: CredentialUpdate,
    @Audit() audit: AuditRecorder,
  ): Promise<CredentialView> {
    return this.credentials.update(id, body, audit);
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.delete("credentials/:id", {
    operationId: "deleteCredential",
    summary: "Delete a credential; its Ad Accounts and their history stay (step-up)",
    status: HttpStatus.NO_CONTENT,
    params: { id: { format: "uuid" } },
  })
  remove(@Param("id") id: string, @Audit() audit: AuditRecorder): Promise<void> {
    return this.credentials.remove(id, audit);
  }
}
