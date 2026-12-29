import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { DangerAction, DangerZone } from "../access/DangerZone";
import { errorCodeOf } from "../access/errors";
import { TextField } from "../access/fields";
import { sameSet, toggleInSet } from "../access/permissions";
import { useAccessActions, useUserLookup } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { useRunAction } from "../access/StepUp";

import { PeoplePicker } from "./PeoplePicker";

import type { Schemas } from "../../../api/client";

type Team = Schemas["Team"];

interface TeamEditorProps {
  team: Team | null;
  teams: readonly Team[];
  onSaved: () => void;
  onDeleted: () => void;
}

const idsOf = (people: readonly Schemas["TeamPerson"][] | undefined): Set<string> =>
  new Set((people ?? []).map((person) => person.id));

function TeamForm({ team, teams, users, onSaved, onDeleted }: TeamEditorProps & { users: readonly Schemas["User"][] }) {
  const { t } = useTranslation("settingsAccess");
  const actions = useAccessActions();
  const run = useRunAction();
  const [name, setName] = useState(team?.name ?? "");
  const [leaders, setLeaders] = useState<ReadonlySet<string>>(idsOf(team?.leaders));
  const [members, setMembers] = useState<ReadonlySet<string>>(idsOf(team?.members));
  const [submitted, setSubmitted] = useState(false);
  const [nameTaken, setNameTaken] = useState(false);
  const [busy, setBusy] = useState(false);

  const missing = name.trim() === "" ? t("teams.nameError") : undefined;
  const nameError = submitted && missing !== undefined ? missing : nameTaken ? t("errors.TEAM_NAME_TAKEN") : undefined;
  const dirty =
    team === null ||
    name.trim() !== team.name ||
    !sameSet(leaders, idsOf(team.leaders)) ||
    !sameSet(members, idsOf(team.members));
  const teamOfMember = new Map(
    teams
      .filter((other) => other.id !== team?.id)
      .flatMap((other) => other.members.map((person) => [person.id, other.name] as const)),
  );

  const save = async (): Promise<void> => {
    setSubmitted(true);
    if (missing !== undefined) return;
    setBusy(true);
    const body = { name: name.trim(), leader_ids: [...leaders], member_ids: [...members] };
    const result = await run(
      () => (team === null ? actions.createTeam(body) : actions.updateTeam(team.id, body)),
      team === null ? t("teams.created") : t("teams.updated"),
    );
    setBusy(false);
    if (result.ok) onSaved();
    else setNameTaken(errorCodeOf(result.error) === "TEAM_NAME_TAKEN");
  };

  return (
    <div className="flex flex-col gap-6">
      <TextField
        label={t("teams.name")}
        value={name}
        onChange={(next) => {
          setName(next);
          setNameTaken(false);
        }}
        error={nameError}
        autoFocus={team === null}
        disabled={busy}
      />
      <PeoplePicker
        list={t("teams.col.leaders")}
        legend={t("teams.leaders", { count: leaders.size })}
        hint={t("teams.leadersHint")}
        empty={t("teams.leadersEmpty")}
        people={users.filter((user) => user.role_level === "leader")}
        selected={leaders}
        onToggle={(id) => {
          setLeaders(toggleInSet(id, leaders));
        }}
        disabled={busy}
      />
      <PeoplePicker
        list={t("teams.col.members")}
        legend={t("teams.members", { count: members.size })}
        hint={t("teams.membersHint")}
        empty={t("teams.membersEmpty")}
        people={users.filter((user) => user.role_level === "member")}
        selected={members}
        onToggle={(id) => {
          setMembers(toggleInSet(id, members));
        }}
        lockedNote={(id) => {
          const other = teamOfMember.get(id);
          return other === undefined ? undefined : t("teams.inOther", { name: other });
        }}
        disabled={busy}
      />
      <div className="flex justify-end">
        <Button
          loading={busy}
          disabled={!dirty}
          onClick={() => {
            void save();
          }}
        >
          {team === null ? t("action.create") : t("action.save")}
        </Button>
      </div>
      {team === null ? null : (
        <DangerZone title={t("teams.danger")}>
          <DangerAction
            label={t("teams.delete")}
            hint={t("teams.deleteHint")}
            confirmTitle={t("teams.deleteTitle", { name: team.name })}
            confirmBody={t("teams.deleteHint")}
            destructive
            onConfirm={async () => {
              const result = await run(() => actions.deleteTeam(team.id), t("teams.deleted"));
              if (result.ok) onDeleted();
            }}
          />
        </DangerZone>
      )}
    </div>
  );
}

export function TeamEditor(props: TeamEditorProps) {
  const users = useUserLookup();
  return (
    <QueryBoundary query={users} rows={6}>
      {(loaded) => <TeamForm {...props} users={loaded} />}
    </QueryBoundary>
  );
}
