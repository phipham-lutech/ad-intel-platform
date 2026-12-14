import { Body, Controller, Param } from "@nestjs/common";

import { CredentialService } from "./credential.service";
import { Credential, CredentialInput, CredentialList } from "../../../openapi/contract/catalog.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { RequireStepUp } from "../../iam/step-up/require-step-up";

import type { CredentialView } from "./credential.service";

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
}
