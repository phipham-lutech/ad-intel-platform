import { Body, Controller, Param } from "@nestjs/common";

import { TeamsService } from "./teams.service";
import { Team, TeamInput, TeamList } from "../../../openapi/contract/access.contract";
import { ContractTag, Endpoint } from "../../../openapi/contract/endpoint";
import { Audit } from "../audit/audit.context";
import { RequirePermission } from "../rbac/access.decorators";
import { CurrentAccess } from "../rbac/current-access";
import { RequireStepUp } from "../step-up/require-step-up";

import type { TeamBody } from "./admin.bodies";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("access")
@Controller()
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @RequirePermission("teams.view")
  @Endpoint.get("teams", {
    operationId: "listTeams",
    summary: "Teams; a Leader gets only the ones they lead",
    response: TeamList,
  })
  list(@CurrentAccess() access: AccessContext): Promise<ItemList<TeamBody>> {
    return this.teams.list(access);
  }

  @RequirePermission("teams.manage")
  @RequireStepUp()
  @Endpoint.post("teams", { operationId: "createTeam", summary: "Create a Team (step-up)", response: Team })
  create(
    @Body() body: TeamInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<TeamBody> {
    return this.teams.create(body, access, audit);
  }

  @RequirePermission("teams.manage")
  @RequireStepUp()
  @Endpoint.put("teams/:id", {
    operationId: "updateTeam",
    summary: "Replace the name, Leaders and members of a Team (step-up)",
    response: Team,
    params: ID_PARAM,
  })
  update(
    @Param("id") id: string,
    @Body() body: TeamInput,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<TeamBody> {
    return this.teams.update(id, body, access, audit);
  }

  @RequirePermission("teams.manage")
  @RequireStepUp()
  @Endpoint.delete("teams/:id", {
    operationId: "deleteTeam",
    summary: "Delete a Team and keep its Users (step-up)",
    params: ID_PARAM,
  })
  remove(
    @Param("id") id: string,
    @CurrentAccess() access: AccessContext,
    @Audit() audit: AuditRecorder,
  ): Promise<void> {
    return this.teams.remove(id, access, audit);
  }
}
