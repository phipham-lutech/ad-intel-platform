import { Body, Controller, HttpStatus, Param } from "@nestjs/common";

import { LlmKeyService } from "./llm-key.service";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import {
  LlmKey,
  LlmKeyDraftTestInput,
  LlmKeyDraftTestResult,
  LlmKeyInput,
  LlmKeyList,
  LlmKeySecretInput,
  LlmKeyUpdate,
} from "../../../openapi/contract/llm-keys.contract";
import { Audit } from "../../iam/audit/audit.context";
import { RequirePermission } from "../../iam/rbac/access.decorators";
import { RequireStepUp } from "../../iam/step-up/require-step-up";

import type { LlmKeyView } from "./llm-key.service";
import type { AuditRecorder } from "../../iam/audit/audit.context";

// The one shared pool of AI keys (ADR 0016). Secrets are write-only: no response carries one.
@ContractTag("catalog")
@Controller()
export class LlmKeysController {
  constructor(private readonly keys: LlmKeyService) {}

  @RequirePermission("connections.view")
  @Endpoint.get("llm-keys", { operationId: "listLlmKeys", summary: "AI keys in the pool", response: LlmKeyList })
  list(): Promise<{ items: LlmKeyView[] }> {
    return this.keys.list();
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.post("llm-keys/test-draft", {
    operationId: "testLlmKeyDraft",
    summary: "Try a key that is not saved yet; nothing is stored (step-up)",
    response: LlmKeyDraftTestResult,
    status: HttpStatus.OK,
  })
  testDraft(@Body() body: LlmKeyDraftTestInput): Promise<{ ok: true }> {
    return this.keys.testDraft(body);
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.post("llm-keys", {
    operationId: "createLlmKey",
    summary: "Check the key with the provider, encrypt and add it to the pool (step-up)",
    response: LlmKey,
  })
  create(@Body() body: LlmKeyInput, @Audit() audit: AuditRecorder): Promise<LlmKeyView> {
    return this.keys.create(body, audit);
  }

  @RequirePermission("connections.manage")
  @Endpoint.patch("llm-keys/:id", {
    operationId: "updateLlmKey",
    summary: "Rename, change model or limits, turn a key on or off",
    response: LlmKey,
    params: { id: { format: "uuid" } },
  })
  update(@Param("id") id: string, @Body() body: LlmKeyUpdate, @Audit() audit: AuditRecorder): Promise<LlmKeyView> {
    return this.keys.update(id, body, audit);
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.put("llm-keys/:id/secret", {
    operationId: "replaceLlmKeySecret",
    summary: "Replace the secret of a key; the key is active again (step-up)",
    response: LlmKey,
    params: { id: { format: "uuid" } },
  })
  replaceSecret(
    @Param("id") id: string,
    @Body() body: LlmKeySecretInput,
    @Audit() audit: AuditRecorder,
  ): Promise<LlmKeyView> {
    return this.keys.replaceSecret(id, body, audit);
  }

  @RequirePermission("connections.manage")
  @Endpoint.post("llm-keys/:id/test", {
    operationId: "testLlmKey",
    summary: "Call the provider with the stored secret and record the result",
    response: LlmKey,
    status: HttpStatus.OK,
    params: { id: { format: "uuid" } },
  })
  test(@Param("id") id: string): Promise<LlmKeyView> {
    return this.keys.test(id);
  }

  @RequirePermission("connections.manage")
  @RequireStepUp()
  @Endpoint.delete("llm-keys/:id", {
    operationId: "deleteLlmKey",
    summary: "Remove a key from the pool; its call history stays (step-up)",
    status: HttpStatus.NO_CONTENT,
    params: { id: { format: "uuid" } },
  })
  remove(@Param("id") id: string, @Audit() audit: AuditRecorder): Promise<void> {
    return this.keys.remove(id, audit);
  }
}
