import { Inject, Injectable } from "@nestjs/common";

import { assertAdminLevel, reachOf } from "./access-rules";
import { toTeamBody } from "./admin.bodies";
import { adminErrors } from "./admin.errors";
import { idParamSchema, parseWith, teamInputSchema } from "./admin.schemas";
import { TEAM_REPOSITORY } from "./teams.types";
import { authErrors } from "../auth/auth.errors";

import type { TeamBody } from "./admin.bodies";
import type { Conflict } from "./admin.types";
import type { TeamInputRecord, TeamRecord, TeamRejection, TeamRepository } from "./teams.types";
import type { ItemList } from "../../../openapi/contract/common.dto";
import type { AuditRecorder } from "../audit/audit.context";
import type { AccessContext } from "../rbac/access-context";

function auditShape(team: TeamRecord): Record<string, unknown> {
  return {
    name: team.name,
    leader_ids: team.leaders.map((user) => user.id),
    member_ids: team.members.map((user) => user.id),
  };
}

function written(outcome: { team: TeamRecord } | TeamRejection | Conflict | null): TeamRecord {
  if (outcome === null) throw adminErrors.teamNotFound();
  if (outcome === "conflict") throw adminErrors.teamNameTaken();
  if ("team" in outcome) return outcome.team;
  if (outcome.unfit !== undefined) throw authErrors.validation(outcome.unfit);
  throw adminErrors.teamMemberTaken(outcome.takenIds ?? []);
}

@Injectable()
export class TeamsService {
  constructor(@Inject(TEAM_REPOSITORY) private readonly repository: TeamRepository) {}

  async list(actor: AccessContext): Promise<ItemList<TeamBody>> {
    const reach = reachOf(actor);
    return { items: reach === null ? [] : (await this.repository.listTeams(reach)).map(toTeamBody) };
  }

  async create(rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<TeamBody> {
    const input = this.parse(rawBody);
    assertAdminLevel(actor);
    const team = written(await this.repository.createTeam(input, actor.userId));
    audit({ permission: "teams.manage", entityId: team.id, before: null, after: auditShape(team) });
    return toTeamBody(team);
  }

  async update(rawId: string, rawBody: unknown, actor: AccessContext, audit: AuditRecorder): Promise<TeamBody> {
    const id = parseWith(idParamSchema, rawId, "id");
    const input = this.parse(rawBody);
    assertAdminLevel(actor);
    const before = await this.repository.findTeam(id);
    if (before === null) throw adminErrors.teamNotFound();
    const team = written(await this.repository.updateTeam(id, input));
    audit({ permission: "teams.manage", entityId: id, before: auditShape(before), after: auditShape(team) });
    return toTeamBody(team);
  }

  async remove(rawId: string, actor: AccessContext, audit: AuditRecorder): Promise<void> {
    const id = parseWith(idParamSchema, rawId, "id");
    assertAdminLevel(actor);
    const before = await this.repository.findTeam(id);
    if (before === null || !(await this.repository.deleteTeam(id))) throw adminErrors.teamNotFound();
    audit({ permission: "teams.manage", entityId: id, before: auditShape(before), after: null });
  }

  private parse(rawBody: unknown): TeamInputRecord {
    const body = parseWith(teamInputSchema, rawBody, "body");
    return { name: body.name, leaderIds: body.leader_ids, memberIds: body.member_ids };
  }
}
