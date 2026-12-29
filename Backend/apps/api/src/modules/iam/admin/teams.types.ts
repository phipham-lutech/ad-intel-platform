import type { Conflict } from "./admin.types";

export const TEAM_REPOSITORY = Symbol("TEAM_REPOSITORY");

export interface TeamPersonRecord {
  id: string;
  email: string;
  displayName: string;
}

export interface TeamRecord {
  id: string;
  name: string;
  leaders: TeamPersonRecord[];
  members: TeamPersonRecord[];
}

export interface TeamInputRecord {
  name: string;
  leaderIds: string[];
  memberIds: string[];
}

// Nothing was written: a User does not exist or their Role has the wrong level, or a member is in another Team.
export interface TeamRejection {
  unfit?: "leader_ids" | "member_ids";
  takenIds?: string[];
}

export interface TeamRepository {
  // ledBy limits the list to the Teams that User leads.
  listTeams(filter: { ledBy?: string }): Promise<TeamRecord[]>;
  findTeam(teamId: string): Promise<TeamRecord | null>;
  createTeam(team: TeamInputRecord, actorId: string): Promise<{ team: TeamRecord } | TeamRejection | Conflict>;
  updateTeam(teamId: string, team: TeamInputRecord): Promise<{ team: TeamRecord } | TeamRejection | Conflict | null>;
  deleteTeam(teamId: string): Promise<boolean>;
}
