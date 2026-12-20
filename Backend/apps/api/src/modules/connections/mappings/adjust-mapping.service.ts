import { HttpStatus, Inject, Injectable } from "@nestjs/common";

import { MAPPING_EVENT_PUBLISHER } from "./mapping-event.publisher";
import { MAPPING_REPOSITORY } from "./mapping.repository";
import { parseBody } from "../../iam/auth/auth.schemas";
import { CONNECTION_CODES, ConnectionError, connectionErrors } from "../connections.errors";
import { adjustMappingSchema, parseId } from "../connections.schemas";

import type { MappingEventPublisher } from "./mapping-event.publisher";
import type { AdjustMappingRecord, MappingRepository } from "./mapping.repository";
import type { AppScope } from "../../iam/rbac/app-scope";

export interface AdjustMappingView {
  app_id: string;
  app_name: string;
  os: "android" | "ios";
  adjust_app_token: string | null;
  adjust_token_source: AdjustMappingRecord["adjustTokenSource"];
}

function toView(record: AdjustMappingRecord): AdjustMappingView {
  return {
    app_id: record.appId,
    app_name: record.appName,
    os: record.os,
    adjust_app_token: record.adjustAppToken,
    adjust_token_source: record.adjustTokenSource,
  };
}

@Injectable()
export class AdjustMappingService {
  constructor(
    @Inject(MAPPING_REPOSITORY) private readonly mappings: MappingRepository,
    @Inject(MAPPING_EVENT_PUBLISHER) private readonly events: MappingEventPublisher,
  ) {}

  async list(scope: AppScope): Promise<{ items: AdjustMappingView[] }> {
    return { items: (await this.mappings.listAdjustMappings(scope)).map(toView) };
  }

  // App + OS is one App row (apps is unique on store_id + os), so the token belongs to the App.
  async set(appId: string, body: unknown, scope: AppScope): Promise<AdjustMappingView> {
    const id = parseId(appId, "app_id");
    const input = parseBody(adjustMappingSchema, body);
    if (!scope.allows(id)) throw connectionErrors.appNotFound();
    const result = await this.mappings.setAdjustToken(id, input.adjust_app_token);
    if (result.status === "app_missing") throw connectionErrors.appNotFound();
    if (result.status === "token_in_use") {
      throw new ConnectionError(CONNECTION_CODES.adjustTokenInUse, HttpStatus.CONFLICT);
    }
    // The token is saved either way: a signal that is lost only leaves the older cohorts to the 02:00 batch.
    await this.events.publishAdjustTokenSet(id).catch(() => undefined);
    return toView(result.mapping);
  }
}
