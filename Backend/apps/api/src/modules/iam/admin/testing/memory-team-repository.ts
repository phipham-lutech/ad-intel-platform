import { randomUUID } from "node:crypto";

import type { MemoryAdminRepository } from "./memory-admin-repository";
import type { Conflict } from "../admin.types";
import type { TeamInputRecord, TeamPersonRecord, TeamRecord, TeamRejection, TeamRepository } from "../teams.types";

type WriteOutcome = { team: TeamRecord } | TeamRejection | Conflict;

// Shares the Teams of the MemoryAdminRepository, which limits a Leader by them.
export class MemoryTeamRepository implements TeamRepository {
  constructor(private readonly admin: MemoryAdminRepository) {}

  listTeams(filter: { ledBy?: string }): Promise<TeamRecord[]> {
    const { ledBy } = filter;
    const teams = [...this.admin.teams.entries()]
      .filter(([, team]) => ledBy === undefined || team.leaderIds.includes(ledBy))
      .map(([id, team]) => this.record(id, team))
      .sort((a, b) => a.name.localeCompare(b.name));
    return Promise.resolve(teams);
  }

  findTeam(teamId: string): Promise<TeamRecord | null> {
    const team = this.admin.teams.get(teamId);
    return Promise.resolve(team === undefined ? null : this.record(teamId, team));
  }

  createTeam(team: TeamInputRecord): Promise<WriteOutcome> {
    return this.write(randomUUID(), team);
  }

  updateTeam(teamId: string, team: TeamInputRecord): Promise<WriteOutcome | null> {
    return this.admin.teams.has(teamId) ? this.write(teamId, team) : Promise.resolve(null);
  }

  deleteTeam(teamId: string): Promise<boolean> {
    return Promise.resolve(this.admin.teams.delete(teamId));
  }

  private async write(teamId: string, team: TeamInputRecord): Promise<WriteOutcome> {
    const levelOf = async (id: string) => (await this.admin.findUser(id))?.level;
    for (const id of team.leaderIds) if ((await levelOf(id)) !== "leader") return { unfit: "leader_ids" };
    for (const id of team.memberIds) if ((await levelOf(id)) !== "member") return { unfit: "member_ids" };
    const others = [...this.admin.teams.entries()].filter(([id]) => id !== teamId).map(([, other]) => other);
    const takenIds = team.memberIds.filter((id) => others.some((other) => other.memberIds.includes(id)));
    if (takenIds.length > 0) return { takenIds };
    if (others.some((other) => other.name.toLowerCase() === team.name.toLowerCase())) return "conflict";
    this.admin.teams.set(teamId, { ...team });
    return { team: this.record(teamId, team) };
  }

  private record(id: string, team: TeamInputRecord): TeamRecord {
    const people = (ids: string[]): TeamPersonRecord[] =>
      ids.map((userId) => {
        const user = this.admin.users.get(userId);
        return { id: userId, email: user?.email ?? "", displayName: user?.displayName ?? "" };
      });
    return { id, name: team.name, leaders: people(team.leaderIds), members: people(team.memberIds) };
  }
}
