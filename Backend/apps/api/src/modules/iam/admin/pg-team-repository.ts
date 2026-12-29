import type { Conflict } from "./admin.types";
import type { TeamInputRecord, TeamPersonRecord, TeamRecord, TeamRejection, TeamRepository } from "./teams.types";
import type { RoleLevel } from "@adintel/shared";
import type { Pool, PoolClient, QueryResultRow } from "pg";

const people = (table: "team_leaders" | "team_members"): string => `ARRAY(
    SELECT json_build_object('id', u.id, 'email', u.email, 'displayName', u.display_name)
    FROM ${table} x JOIN users u ON u.id = x.user_id WHERE x.team_id = t.id ORDER BY lower(u.display_name), u.email
  )`;

const TEAM_SELECT = `
  SELECT t.id::text AS id, t.name, ${people("team_leaders")} AS leaders, ${people("team_members")} AS members
  FROM teams t`;

interface TeamRow extends QueryResultRow {
  id: string;
  name: string;
  leaders: TeamPersonRecord[];
  members: TeamPersonRecord[];
}

type WriteOutcome = { team: TeamRecord } | TeamRejection | Conflict;

export class PgTeamRepository implements TeamRepository {
  constructor(private readonly pool: Pool) {}

  async listTeams(filter: { ledBy?: string }): Promise<TeamRecord[]> {
    const result = await this.pool.query<TeamRow>(
      `${TEAM_SELECT}
       WHERE $1::uuid IS NULL
          OR EXISTS (SELECT 1 FROM team_leaders l WHERE l.team_id = t.id AND l.user_id = $1::uuid)
       ORDER BY lower(t.name)`,
      [filter.ledBy ?? null],
    );
    return result.rows;
  }

  findTeam(teamId: string): Promise<TeamRecord | null> {
    return this.selectTeam(this.pool, teamId);
  }

  createTeam(team: TeamInputRecord, actorId: string): Promise<WriteOutcome> {
    return this.inTransaction(async (client) => {
      const rejection = await this.rejectionOf(client, team, null);
      if (rejection !== null) return rejection;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO teams (name, created_by) VALUES ($1, $2::uuid)
         ON CONFLICT (lower(name)) DO NOTHING RETURNING id::text AS id`,
        [team.name, actorId],
      );
      const id = inserted.rows[0]?.id;
      return id === undefined ? "conflict" : this.writePeople(client, id, team);
    });
  }

  updateTeam(teamId: string, team: TeamInputRecord): Promise<WriteOutcome | null> {
    return this.inTransaction(async (client) => {
      const existing = await client.query("SELECT 1 FROM teams WHERE id = $1::uuid FOR UPDATE", [teamId]);
      if (existing.rows.length === 0) return null;
      const rejection = await this.rejectionOf(client, team, teamId);
      if (rejection !== null) return rejection;
      await client.query("UPDATE teams SET name = $2, updated_at = now() WHERE id = $1::uuid", [teamId, team.name]);
      return this.writePeople(client, teamId, team);
    });
  }

  async deleteTeam(teamId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM teams WHERE id = $1::uuid RETURNING id", [teamId]);
    return result.rows.length > 0;
  }

  // The row locks hold back a Role change, a deletion or another Team taking the same Users until this commits. The
  // checks are separate statements because they must read what was committed while waiting for those locks.
  private async rejectionOf(
    client: PoolClient,
    team: TeamInputRecord,
    teamId: string | null,
  ): Promise<TeamRejection | null> {
    const ids = [...team.leaderIds, ...team.memberIds];
    await client.query("SELECT 1 FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
    const found = await client.query<{ id: string; level: RoleLevel }>(
      `SELECT u.id::text AS id, r.level FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = ANY($1::uuid[]) AND u.deleted_at IS NULL`,
      [ids],
    );
    const levels = new Map(found.rows.map((row) => [row.id, row.level]));
    if (team.leaderIds.some((id) => levels.get(id) !== "leader")) return { unfit: "leader_ids" };
    if (team.memberIds.some((id) => levels.get(id) !== "member")) return { unfit: "member_ids" };
    const taken = await client.query<{ id: string }>(
      `SELECT user_id::text AS id FROM team_members
       WHERE user_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR team_id <> $2::uuid) ORDER BY user_id`,
      [team.memberIds, teamId],
    );
    return taken.rows.length === 0 ? null : { takenIds: taken.rows.map((row) => row.id) };
  }

  private async writePeople(client: PoolClient, teamId: string, team: TeamInputRecord): Promise<{ team: TeamRecord }> {
    for (const [table, ids] of [
      ["team_leaders", team.leaderIds],
      ["team_members", team.memberIds],
    ] as const) {
      await client.query(`DELETE FROM ${table} WHERE team_id = $1::uuid`, [teamId]);
      await client.query(
        `INSERT INTO ${table} (team_id, user_id) SELECT $1::uuid, x.id FROM unnest($2::uuid[]) AS x (id)`,
        [teamId, ids],
      );
    }
    const written = await this.selectTeam(client, teamId);
    if (written === null) throw new Error("written team is not readable");
    return { team: written };
  }

  private async selectTeam(db: Pool | PoolClient, teamId: string): Promise<TeamRecord | null> {
    const result = await db.query<TeamRow>(`${TEAM_SELECT} WHERE t.id = $1::uuid`, [teamId]);
    return result.rows[0] ?? null;
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T | Conflict> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (isNameTaken(error)) return "conflict";
      throw error;
    } finally {
      client.release();
    }
  }
}

function isNameTaken(error: unknown): boolean {
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === "23505" && constraint === "teams_name_key";
}
